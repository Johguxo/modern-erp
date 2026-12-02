// E6-H2 · Casos de uso de la importación del stock inicial con fakes: lectura del archivo, vista
// previa, creación del trabajo, proceso del worker (estados, permisos, lotes, resumen y
// auditoría) y lectura del estado.
import { makeCtx } from '@tests/support/ctx';
import { FixedClock } from '@tests/support/fakes/fixed-clock';
import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';

import type { ImportJobRecord, ImportJobRepository } from '@/modules/catalog';
import type { AuditLog } from '@/modules/identity';
import { ForbiddenError, NotFoundError } from '@/shared/errors';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';
import type { JobPayload, JobQueue } from '@/shared/ports/job-queue';
import type { SpreadsheetCell, SpreadsheetReader } from '@/shared/ports/spreadsheet';

import { STOCK_IMPORT_LIMITS } from '../domain/initial-stock';

import { createStockImportJob } from './create-stock-import-job';
import { getStockImportJob } from './get-stock-import-job';
import type {
  StockImportCreateDeps,
  StockImportProcessDeps,
  StockImportValidationDeps,
} from './import-ports';
import type { InventoryDeps, NewMovement, StockLevel, StoredMovement } from './ports';
import { previewStockImport } from './preview-stock-import';
import { failStockImportJob, processStockImportJob } from './process-stock-import-job';
import { readStockImportRows } from './read-stock-import-rows';

const WAREHOUSE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MANAGER = makeCtx({ roles: ['admin'], permissions: ['inventory.manage'] });
const REQUESTER = makeCtx({ permissions: ['requests.create'] });
const FILE = { name: 'stock.csv', bytes: new Uint8Array([1]) };

const productId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CATALOG = new Map([
  ['A', productId(1)],
  ['B', productId(2)],
  ['C', productId(3)],
]);

const row = (n: number, code: string, quantity: string) => ({
  row: n,
  values: { code, quantity } as Record<string, string | null>,
});

class MemoryJobs implements ImportJobRepository {
  readonly jobs = new Map<string, ImportJobRecord>();
  counter = 0;

  create(
    _tenantId: string,
    input: { kind: ImportJobRecord['kind']; createdBy: string; payload: unknown },
  ): Promise<{ id: string }> {
    this.counter += 1;
    const id = `00000000-0000-4000-9000-${String(this.counter).padStart(12, '0')}`;
    this.jobs.set(id, {
      id,
      kind: input.kind,
      status: 'pending',
      createdBy: input.createdBy,
      payload: input.payload,
      summary: {},
      errors: [],
      createdAt: new Date('2026-11-24T10:00:00Z'),
      finishedAt: null,
    });
    return Promise.resolve({ id });
  }

  lockById(_tenantId: string, id: string) {
    return Promise.resolve(this.jobs.get(id) ?? null);
  }

  findById(tenantId: string, id: string) {
    return this.lockById(tenantId, id);
  }

  complete(_tenantId: string, id: string, result: { summary: unknown; errors: unknown }) {
    const job = this.jobs.get(id);
    if (job) this.jobs.set(id, { ...job, status: 'completed', payload: null, ...result });
    return Promise.resolve();
  }

  fail(_tenantId: string, id: string, reason: string) {
    const job = this.jobs.get(id);
    if (job) {
      this.jobs.set(id, {
        ...job,
        status: 'failed',
        payload: null,
        summary: { failureReason: reason },
      });
    }
    return Promise.resolve();
  }
}

function auditSpy() {
  const events: Parameters<AuditLog['record']>[0][] = [];
  const audit: AuditLog = {
    record: (event) => {
      events.push(event);
      return Promise.resolve();
    },
  };
  return { audit, events };
}

function validationDeps(withMovements: string[] = []): StockImportValidationDeps {
  return {
    catalog: {
      defaultWarehouseId: () => Promise.resolve(WAREHOUSE),
      findProductsByCodes: (_ctx, codes) =>
        Promise.resolve(
          codes.flatMap((code) => {
            const id = CATALOG.get(code);
            return id ? [{ id, code }] : [];
          }),
        ),
    },
    history: {
      productsWithMovements: (_t, _w, ids) =>
        Promise.resolve(new Set(ids.filter((id) => withMovements.includes(id)))),
    },
  };
}

function createDeps(options: { withMovements?: string[]; jobs?: MemoryJobs } = {}) {
  const jobs = options.jobs ?? new MemoryJobs();
  const queued: { payload: JobPayload; queue: string; options: unknown }[] = [];
  const afterCommit: (() => Promise<unknown>)[] = [];
  const queue: JobQueue = {
    enqueue: (name, payload, opts) => {
      queued.push({ queue: name, payload, options: opts });
      return Promise.resolve('queue-1');
    },
  };
  const { audit, events } = auditSpy();
  const deps: StockImportCreateDeps = {
    ...validationDeps(options.withMovements),
    importJobs: jobs,
    queue,
    afterCommit: (task) => {
      afterCommit.push(task);
    },
    audit,
    client: UNKNOWN_CLIENT,
  };
  return { deps, jobs, queued, afterCommit, events };
}

class MemoryStock {
  readonly movements: StoredMovement[] = [];
  readonly balances = new Map<string, Decimal>();
  readonly calls: number[] = [];

  readonly inventory: InventoryDeps = {
    stock: {
      insertMovement: (_t: string, movement: NewMovement) => {
        const stored = { ...movement, id: `m-${this.movements.length + 1}` };
        this.movements.push(stored);
        return Promise.resolve(stored);
      },
      findMovementByKey: () => Promise.resolve(null),
      applyDelta: (_t: string, _w: string, id: string, delta: string) => {
        const next = (this.balances.get(id) ?? new Decimal(0)).plus(delta);
        this.balances.set(id, next);
        return Promise.resolve(next.toFixed(3));
      },
      levels: (): Promise<StockLevel[]> => Promise.resolve([]),
    },
    catalog: {
      listProducts: () => Promise.resolve({ items: [], total: 0 }),
      defaultWarehouseId: () => Promise.resolve(WAREHOUSE),
      warehouseExists: () => Promise.resolve(true),
      existingProductIds: (_ctx, ids) => {
        this.calls.push(ids.length);
        return Promise.resolve(new Set(ids));
      },
    },
    negativePolicy: 'allow',
  };
}

function processDeps(options: { withMovements?: string[]; jobs?: MemoryJobs } = {}) {
  const jobs = options.jobs ?? new MemoryJobs();
  const stock = new MemoryStock();
  const { audit, events } = auditSpy();
  const locks: string[] = [];
  const deps: StockImportProcessDeps = {
    ...validationDeps(options.withMovements),
    importJobs: jobs,
    lock: {
      lockTenant: (tenantId) => {
        locks.push(tenantId);
        return Promise.resolve();
      },
    },
    inventory: stock.inventory,
    audit,
    client: UNKNOWN_CLIENT,
  };
  return { deps, jobs, stock, events, locks };
}

const pendingJob = (
  jobs: MemoryJobs,
  rows: ReturnType<typeof row>[],
  createdBy = MANAGER.userId,
) => {
  jobs.counter += 1;
  const id = `00000000-0000-4000-9000-${String(jobs.counter).padStart(12, '0')}`;
  jobs.jobs.set(id, {
    id,
    kind: 'stock',
    status: 'pending',
    createdBy,
    payload: { rows },
    summary: {},
    errors: [],
    createdAt: new Date('2026-11-24T10:00:00Z'),
    finishedAt: null,
  });
  return id;
};

describe('readStockImportRows', () => {
  const sheetReader = (rows: SpreadsheetCell[][]): SpreadsheetReader => ({
    readFirstSheet: () => Promise.resolve(rows),
  });

  it('extrae las filas con Código y Cantidad (cualquier orden de columnas)', async () => {
    const rows = await readStockImportRows(MANAGER, FILE, {
      reader: sheetReader([
        ['Cantidad *', 'Código *'],
        ['5', 'a'],
      ]),
    });
    expect(rows).toEqual([{ row: 2, values: { code: 'a', quantity: '5' } }]);
  });

  it('falta una columna → missing_columns', async () => {
    await expect(
      readStockImportRows(MANAGER, FILE, { reader: sheetReader([['Código'], ['A']]) }),
    ).rejects.toMatchObject({ reason: 'missing_columns' });
  });

  it('sin permiso no lee el archivo', async () => {
    let read = false;
    const reader: SpreadsheetReader = {
      readFirstSheet: () => {
        read = true;
        return Promise.resolve([]);
      },
    };
    await expect(readStockImportRows(REQUESTER, FILE, { reader })).rejects.toThrow(ForbiddenError);
    expect(read).toBe(false);
  });
});

describe('previewStockImport', () => {
  it('cuenta válidas y con error (no existe, ya tiene stock, cantidad mala) y no guarda nada', async () => {
    const { deps, jobs } = createDeps({ withMovements: [productId(2)] });
    const rows = [row(2, 'A', '10'), row(3, 'GHOST', '1'), row(4, 'B', '5'), row(5, 'C', '1,5')];

    const preview = await previewStockImport(MANAGER, { rows }, deps);

    expect(preview).toMatchObject({ total: 4, valid: 1, failed: 3, errorsTotal: 3 });
    expect(preview.errors.map((e) => [e.row, e.reason])).toEqual([
      [3, 'product_not_found'],
      [4, 'already_has_stock'],
      [5, 'quantity_comma'],
    ]);
    expect(jobs.jobs.size).toBe(0);
  });

  it('los códigos repetidos marcan todas sus filas', async () => {
    const { deps } = createDeps();
    const preview = await previewStockImport(
      MANAGER,
      { rows: [row(2, 'A', '1'), row(3, 'a', '2'), row(4, 'B', '3')] },
      deps,
    );
    expect(preview).toMatchObject({ total: 3, valid: 1, failed: 2 });
    expect(preview.errors.map((e) => [e.row, e.reason])).toEqual([
      [2, 'duplicate_in_file'],
      [3, 'duplicate_in_file'],
    ]);
  });

  it('muestra solo las primeras filas', async () => {
    const { deps } = createDeps();
    const rows = Array.from({ length: 30 }, (_, i) => row(i + 2, 'A', '1'));
    const preview = await previewStockImport(MANAGER, { rows: rows.slice(0, 1) }, deps);
    expect(preview.rows).toHaveLength(1);
    const many = await previewStockImport(MANAGER, { rows }, deps);
    expect(many.rows).toHaveLength(STOCK_IMPORT_LIMITS.previewRows);
  });

  it('sin permiso → ForbiddenError', async () => {
    const { deps } = createDeps();
    await expect(previewStockImport(REQUESTER, { rows: [] }, deps)).rejects.toThrow(ForbiddenError);
  });

  it('sin almacén por defecto → NotFoundError', async () => {
    const { deps } = createDeps();
    const broken: StockImportValidationDeps = {
      ...deps,
      catalog: {
        ...deps.catalog,
        defaultWarehouseId: () => Promise.reject(new NotFoundError({ message: 'none' })),
      },
    };
    await expect(previewStockImport(MANAGER, { rows: [row(2, 'A', '1')] }, broken)).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe('createStockImportJob', () => {
  it('guarda las filas sin validar y encola después del commit con singletonKey', async () => {
    const { deps, jobs, queued, afterCommit } = createDeps();
    const rows = [row(2, 'a', '10'), row(3, 'GHOST', '1')];

    const result = await createStockImportJob(MANAGER, { rows }, deps);

    expect(result.queued).toBe(false);
    const job = jobs.jobs.get(result.jobId);
    expect(job).toMatchObject({ kind: 'stock', status: 'pending', createdBy: MANAGER.userId });
    expect(job?.payload).toEqual({ rows });
    expect(queued).toHaveLength(0);

    for (const task of afterCommit) await task();
    expect(queued).toEqual([
      {
        queue: 'inventory.import-stock',
        payload: {
          tenantId: MANAGER.tenantId,
          userId: MANAGER.userId,
          jobId: result.jobId,
          requestId: MANAGER.requestId,
        },
        options: { singletonKey: result.jobId, singletonSeconds: 3600 },
      },
    ]);
  });

  it('sin filas válidas → no_valid_rows y no crea el trabajo', async () => {
    const { deps, jobs } = createDeps({ withMovements: [productId(1)] });
    await expect(
      createStockImportJob(MANAGER, { rows: [row(2, 'A', '1'), row(3, 'GHOST', '1')] }, deps),
    ).rejects.toMatchObject({ reason: 'no_valid_rows' });
    expect(jobs.jobs.size).toBe(0);
  });

  it('un payload de más de 5 MB → file_too_large', async () => {
    const { deps, jobs } = createDeps();
    // Las filas llevan celdas extra: el tope mide el JSON, no solo las columnas conocidas.
    const filler = 'x'.repeat(1000);
    const rows = Array.from({ length: 5200 }, (_, i) => ({
      row: i + 2,
      values: { code: i === 0 ? 'A' : `Z${i}`, quantity: '1', n1: filler },
    }));
    await expect(createStockImportJob(MANAGER, { rows }, deps)).rejects.toMatchObject({
      reason: 'file_too_large',
    });
    expect(jobs.jobs.size).toBe(0);
  });

  it('sin permiso → ForbiddenError', async () => {
    const { deps } = createDeps();
    await expect(
      createStockImportJob(REQUESTER, { rows: [row(2, 'A', '1')] }, deps),
    ).rejects.toThrow(ForbiddenError);
  });
});

describe('processStockImportJob', () => {
  it('registra un movimiento initial por fila válida, con su llave, y resume, audita y borra el payload', async () => {
    const { deps, jobs, stock, events, locks } = processDeps();
    const id = pendingJob(jobs, [row(2, 'a', '10'), row(3, 'GHOST', '1'), row(4, 'B', '2.5')]);

    const outcome = await processStockImportJob(
      MANAGER,
      { tenantId: MANAGER.tenantId, jobId: id },
      deps,
    );

    expect(outcome).toEqual({
      status: 'completed',
      summary: { total: 3, recorded: 2, failed: 1 },
    });
    expect(locks).toEqual([MANAGER.tenantId]);
    expect(stock.movements.map((m) => [m.type, m.quantity, m.idempotencyKey, m.note])).toEqual([
      ['initial', '10.000', `import:${id}:2`, null],
      ['initial', '2.500', `import:${id}:4`, null],
    ]);
    expect(stock.movements.every((m) => m.warehouseId === WAREHOUSE)).toBe(true);
    const job = jobs.jobs.get(id);
    expect(job).toMatchObject({
      status: 'completed',
      payload: null,
      summary: { total: 3, recorded: 2, failed: 1 },
    });
    expect(job?.errors).toEqual([
      { row: 3, code: 'GHOST', field: 'code', reason: 'product_not_found', params: {} },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: 'import_job.completed',
      entityType: 'import_job',
      entityId: id,
      data: { kind: 'stock', summary: { total: 3, recorded: 2, failed: 1 } },
    });
  });

  it('revalida: un producto que ya tiene movimientos se marca already_has_stock', async () => {
    const { deps, jobs, stock } = processDeps({ withMovements: [productId(1)] });
    const id = pendingJob(jobs, [row(2, 'A', '10'), row(3, 'B', '1')]);

    await processStockImportJob(MANAGER, { tenantId: MANAGER.tenantId, jobId: id }, deps);

    expect(stock.movements.map((m) => m.productId)).toEqual([productId(2)]);
    expect(jobs.jobs.get(id)?.errors).toEqual([
      { row: 2, code: 'A', field: 'code', reason: 'already_has_stock', params: {} },
    ]);
  });

  it('manda los movimientos en lotes de 500', async () => {
    const { deps, jobs, stock } = processDeps();
    const many: Record<string, string> = {};
    for (let i = 1; i <= 1200; i += 1) many[`P${i}`] = productId(1000 + i);
    const withMany: StockImportProcessDeps = {
      ...deps,
      catalog: {
        ...deps.catalog,
        findProductsByCodes: (_ctx, wanted) =>
          Promise.resolve(wanted.map((code) => ({ id: many[code] ?? '', code }))),
      },
    };
    const id = pendingJob(
      jobs,
      Array.from({ length: 1200 }, (_, i) => row(i + 2, `P${i + 1}`, '1')),
    );

    const outcome = await processStockImportJob(
      MANAGER,
      { tenantId: MANAGER.tenantId, jobId: id },
      withMany,
    );

    expect(outcome).toMatchObject({ summary: { total: 1200, recorded: 1200, failed: 0 } });
    expect(stock.calls).toEqual([500, 500, 200]);
  });

  it('ordena las filas por producto antes de partir en lotes, sin cambiar la llave por fila', async () => {
    const { deps, jobs, stock } = processDeps();
    const count = 700;
    // El id baja a medida que sube la fila: el orden del archivo es el inverso del de los ids.
    const idOf = (i: number) => productId(5000 - i);
    const many = new Map(Array.from({ length: count }, (_, i) => [`Q${i + 1}`, idOf(i)]));
    const withMany: StockImportProcessDeps = {
      ...deps,
      catalog: {
        ...deps.catalog,
        findProductsByCodes: (_ctx, wanted) =>
          Promise.resolve(wanted.map((code) => ({ id: many.get(code) ?? '', code }))),
      },
    };
    const id = pendingJob(
      jobs,
      Array.from({ length: count }, (_, i) => row(i + 2, `Q${i + 1}`, '1')),
    );

    await processStockImportJob(MANAGER, { tenantId: MANAGER.tenantId, jobId: id }, withMany);

    const ids = stock.movements.map((m) => m.productId);
    expect(ids).toHaveLength(count);
    expect(ids).toEqual([...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    // La primera fila del archivo (id más alto) se registra al final y conserva su llave.
    expect(stock.movements.at(-1)).toMatchObject({
      productId: idOf(0),
      idempotencyKey: `import:${id}:2`,
    });
  });

  it('un job que no está pendiente (segunda entrega) se omite sin tocar nada', async () => {
    const { deps, jobs, stock, events } = processDeps();
    const id = pendingJob(jobs, [row(2, 'A', '1')]);
    const input = { tenantId: MANAGER.tenantId, jobId: id };
    await processStockImportJob(MANAGER, input, deps);

    expect(await processStockImportJob(MANAGER, input, deps)).toEqual({ status: 'skipped' });
    expect(stock.movements).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(
      await processStockImportJob(
        MANAGER,
        { tenantId: MANAGER.tenantId, jobId: '00000000-0000-4000-9000-ffffffffffff' },
        deps,
      ),
    ).toEqual({ status: 'skipped' });
  });

  it.each([
    ['sin ctx (usuario desactivado)', null, 'not_allowed'],
    ['sin permiso', REQUESTER, 'not_allowed'],
    [
      'otro usuario',
      makeCtx({
        userId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
        permissions: ['inventory.manage'],
      }),
      'not_allowed',
    ],
    [
      'solo lectura',
      makeCtx({ permissions: ['inventory.manage'], readOnly: true }),
      'tenant_read_only',
    ],
  ])('%s → failed/%s sin registrar movimientos', async (_name, ctx, reason) => {
    const { deps, jobs, stock } = processDeps();
    const id = pendingJob(jobs, [row(2, 'A', '1')]);

    const outcome = await processStockImportJob(
      ctx,
      { tenantId: MANAGER.tenantId, jobId: id },
      deps,
    );

    expect(outcome).toEqual({ status: 'failed', reason });
    expect(jobs.jobs.get(id)).toMatchObject({
      status: 'failed',
      payload: null,
      summary: { failureReason: reason },
    });
    expect(stock.movements).toEqual([]);
  });

  it('un payload dañado → failed/invalid_payload', async () => {
    const { deps, jobs } = processDeps();
    const id = pendingJob(jobs, []);
    const job = jobs.jobs.get(id);
    if (job) jobs.jobs.set(id, { ...job, payload: { rows: 'mal' } });

    const outcome = await processStockImportJob(
      MANAGER,
      { tenantId: MANAGER.tenantId, jobId: id },
      deps,
    );

    expect(outcome).toEqual({ status: 'failed', reason: 'invalid_payload' });
  });

  it('failStockImportJob marca fallido solo un trabajo pendiente', async () => {
    const { deps, jobs } = processDeps();
    const id = pendingJob(jobs, [row(2, 'A', '1')]);
    await failStockImportJob({ tenantId: MANAGER.tenantId, jobId: id, reason: 'unexpected' }, deps);
    expect(jobs.jobs.get(id)).toMatchObject({
      status: 'failed',
      summary: { failureReason: 'unexpected' },
    });

    // Ya terminado: no se vuelve a tocar.
    await failStockImportJob(
      { tenantId: MANAGER.tenantId, jobId: id, reason: 'not_allowed' },
      deps,
    );
    expect(jobs.jobs.get(id)?.summary).toEqual({ failureReason: 'unexpected' });
  });
});

describe('getStockImportJob', () => {
  const clock = new FixedClock(new Date('2026-11-24T10:10:00Z'));

  it('devuelve el resumen de un trabajo completado', async () => {
    const jobs = new MemoryJobs();
    const id = pendingJob(jobs, []);
    const job = jobs.jobs.get(id);
    if (job) {
      jobs.jobs.set(id, {
        ...job,
        status: 'completed',
        summary: { total: 3, recorded: 2, failed: 1 },
        errors: [{ row: 3, code: 'X', field: 'code', reason: 'product_not_found', params: {} }],
        finishedAt: new Date('2026-11-24T10:01:00Z'),
      });
    }

    const view = await getStockImportJob(MANAGER, { id }, { importJobs: jobs, clock });

    expect(view).toMatchObject({
      id,
      status: 'completed',
      stalled: false,
      summary: { total: 3, recorded: 2, failed: 1 },
      failureReason: null,
    });
    expect(view.errors).toHaveLength(1);
  });

  it('un pendiente de más de 5 minutos está estancado', async () => {
    const jobs = new MemoryJobs();
    const id = pendingJob(jobs, []);
    const view = await getStockImportJob(MANAGER, { id }, { importJobs: jobs, clock });
    expect(view).toMatchObject({ status: 'pending', stalled: true });
  });

  it('un trabajo de otro tipo, uno inexistente o sin permiso no se ve', async () => {
    const jobs = new MemoryJobs();
    const id = pendingJob(jobs, []);
    const job = jobs.jobs.get(id);
    if (job) jobs.jobs.set(id, { ...job, kind: 'products' });

    await expect(getStockImportJob(MANAGER, { id }, { importJobs: jobs, clock })).rejects.toThrow(
      NotFoundError,
    );
    await expect(
      getStockImportJob(MANAGER, { id: 'nope' }, { importJobs: jobs, clock }),
    ).rejects.toThrow(NotFoundError);
    await expect(getStockImportJob(REQUESTER, { id }, { importJobs: jobs, clock })).rejects.toThrow(
      ForbiddenError,
    );
  });
});
