// SOF de la demo (E7-H1), los del prototipo (Main y DetalleSOF), creados con los casos de uso reales:
// createDraft → submitRequest → decideRequest → deliverRequest, cada uno en su withTenant con el ctx
// del usuario que lo haría en la app. Así cada SOF tiene número, instancia de aprobación, eventos y
// movimientos coherentes. Sin PDF ni correos (no hay worker): la descarga del PDF se genera al vuelo.
// Todo con la fecha del seed (no se retroceden fechas).
import { readOnlyRequestsExtras } from '@/composition/requests';
import { withTenant } from '@/db';
import {
  createDraft,
  createRequestsDeps,
  decideRequest,
  deliverRequest,
  submitRequest,
  type CreateDraftInput,
  type PdfScheduler,
  type RequestNotifier,
  type RequestsDeps,
} from '@/modules/requests';
import type { Ctx } from '@/shared/context';
import type { Clock } from '@/shared/ports/clock';
import type { Logger } from '@/shared/ports/logger';

import type { SeededTenant, SeededUser } from './seed-demo';
import { seedCtx } from './seed-demo';

export interface SeededRequest {
  readonly id: string;
  readonly number: string;
  readonly status: string;
  readonly version: number;
}

export interface SeedRequestsDeps {
  readonly clock: Clock;
  readonly logger: Logger;
}

const noopPdf: PdfScheduler = { schedule: () => undefined };
const noopNotifier: RequestNotifier = { notify: () => undefined };

/** Corre `fn` en un withTenant con los casos de uso reales (motor de aprobaciones e inventario). */
function inTenant<T>(
  deps: SeedRequestsDeps,
  ctx: Ctx,
  fn: (d: RequestsDeps) => Promise<T>,
): Promise<T> {
  return withTenant(ctx, (tx) =>
    fn(
      createRequestsDeps(tx, {
        ...readOnlyRequestsExtras(tx, { clock: deps.clock, logger: deps.logger }),
        pdf: noopPdf,
        notifier: noopNotifier,
      }),
    ),
  );
}

function person(tenant: SeededTenant, key: string): { user: SeededUser; ctx: Ctx } {
  const user = tenant.users[key];
  if (!user) throw new Error(`Falta el usuario ${key} en ${tenant.slug}`);
  return { user, ctx: seedCtx(tenant, user) };
}

function idOf(map: Readonly<Record<string, string>>, code: string): string {
  const id = map[code];
  if (!id) throw new Error(`Falta el código ${code}`);
  return id;
}

interface Step {
  readonly by: string;
  readonly decision: 'approve';
}

interface SofSpec {
  readonly requester: string;
  readonly costCenter: string;
  readonly equipment: string | null;
  readonly reason: string;
  readonly lines: readonly {
    readonly product: string;
    readonly quantity: string;
    readonly equipment: string | null;
  }[];
  /** Aprobaciones en orden (Almacén, luego Gerencia local); las que falten quedan pendientes. */
  readonly approvals: readonly Step[];
  readonly deliveredBy?: string;
}

const APPROVE_BY_JHONY: Step = { by: 'jhony', decision: 'approve' };
const APPROVE_BY_RUBY: Step = { by: 'ruby', decision: 'approve' };

/** SOF de Genrent demo, en orden de numeración: 0139 a 0142 (la secuencia termina en 143). */
export const GENRENT_SOFS: readonly SofSpec[] = [
  {
    // S/ 410 = 1 × 320 + 6 × 15. FUS-0063 tiene 4 en stock: la vista previa advierte negativos.
    requester: 'carlos',
    costCenter: 'MANT-CORR',
    equipment: 'GEN-031',
    reason: 'Cambio de contactor y fusibles del tablero de control',
    lines: [
      { product: 'CON-0220', quantity: '1', equipment: 'GEN-031' },
      { product: 'FUS-0063', quantity: '6', equipment: 'GEN-031' },
    ],
    approvals: [APPROVE_BY_JHONY, APPROVE_BY_RUBY],
  },
  {
    // Entregado: muestra el stock descontado (FLT-2020 de 6 a 4).
    requester: 'luis',
    costCenter: 'OPER',
    equipment: null,
    reason: 'Reposición de filtros de combustible',
    lines: [{ product: 'FLT-2020', quantity: '2', equipment: null }],
    approvals: [APPROVE_BY_JHONY, APPROVE_BY_RUBY],
    deliveredBy: 'jhony',
  },
  {
    // S/ 640 = 460 + 180. Pendiente en «Almacén».
    requester: 'luis',
    costCenter: 'MANT-CORR',
    equipment: 'GEN-112',
    reason: 'Reemplazo del regulador y del rodamiento del alternador',
    lines: [
      { product: 'REG-0450', quantity: '1', equipment: 'GEN-112' },
      { product: 'ROD-6205', quantity: '1', equipment: 'GEN-112' },
    ],
    approvals: [],
  },
  {
    // S/ 1,860.00 = 2 × 85 + 8 × 62 + 540 + 654. La línea 3 va con GEN-046 (para «Corregir línea»
    // → GEN-045 en vivo). Pendiente en «Gerencia local».
    requester: 'carlos',
    costCenter: 'MANT-PREV',
    equipment: 'GEN-045',
    reason: 'Mantenimiento preventivo del motor principal',
    lines: [
      { product: 'FLT-9009', quantity: '2', equipment: 'GEN-045' },
      { product: 'ACE-1540', quantity: '8', equipment: 'GEN-045' },
      { product: 'COR-3310', quantity: '1', equipment: 'GEN-046' },
      { product: 'EMP-0712', quantity: '1', equipment: 'GEN-045' },
    ],
    approvals: [APPROVE_BY_JHONY],
  },
];

/** SOF-0001 de Empresa prueba: pendiente en «Almacén». */
export const PRUEBA_SOFS: readonly SofSpec[] = [
  {
    requester: 'solicitante',
    costCenter: 'PRB-CC',
    equipment: 'PRB-EQ1',
    reason: 'Solicitud de prueba',
    lines: [{ product: 'PRB-001', quantity: '2', equipment: 'PRB-EQ1' }],
    approvals: [],
  },
];

async function seedSof(
  deps: SeedRequestsDeps,
  tenant: SeededTenant,
  spec: SofSpec,
): Promise<SeededRequest> {
  const requester = person(tenant, spec.requester);
  const input: CreateDraftInput = {
    costCenterId: idOf(tenant.costCenterIds, spec.costCenter),
    equipmentId: spec.equipment === null ? null : idOf(tenant.equipmentIds, spec.equipment),
    reason: spec.reason,
    lines: spec.lines.map((line) => ({
      productId: idOf(tenant.productIds, line.product),
      quantity: line.quantity,
      equipmentId: line.equipment === null ? null : idOf(tenant.equipmentIds, line.equipment),
      notes: null,
    })),
  };

  const draft = await inTenant(deps, requester.ctx, (d) => createDraft(requester.ctx, input, d));
  let view = await inTenant(deps, requester.ctx, (d) =>
    submitRequest(requester.ctx, { id: draft.id, version: draft.version }, d),
  );

  for (const step of spec.approvals) {
    const approver = person(tenant, step.by);
    const current = view;
    view = await inTenant(deps, approver.ctx, async (d) => {
      const stepId = await d.assignments.pendingStepId(approver.ctx, current.id);
      if (stepId === null) throw new Error(`${step.by} no tiene paso pendiente en ${current.id}`);
      return decideRequest(
        approver.ctx,
        { id: current.id, version: current.version, stepId, decision: step.decision },
        d,
      );
    });
  }

  if (spec.deliveredBy) {
    const deliverer = person(tenant, spec.deliveredBy);
    const current = view;
    view = await inTenant(deps, deliverer.ctx, (d) =>
      deliverRequest(deliverer.ctx, { id: current.id, version: current.version }, d),
    );
  }

  return {
    id: view.id,
    number: view.number ?? '',
    status: view.status,
    version: view.version,
  };
}

export interface SeededRequests {
  readonly genrent: readonly SeededRequest[];
  readonly prueba: readonly SeededRequest[];
}

/** Crea los SOF de la demo en orden: la numeración depende de él. */
export async function seedRequests(
  deps: SeedRequestsDeps,
  tenants: { readonly genrent: SeededTenant; readonly prueba: SeededTenant },
): Promise<SeededRequests> {
  const genrent: SeededRequest[] = [];
  for (const spec of GENRENT_SOFS) genrent.push(await seedSof(deps, tenants.genrent, spec));
  const prueba: SeededRequest[] = [];
  for (const spec of PRUEBA_SOFS) prueba.push(await seedSof(deps, tenants.prueba, spec));
  deps.logger.info(
    { genrent: genrent.map((r) => r.number), prueba: prueba.map((r) => r.number) },
    'seed: solicitudes listas',
  );
  return { genrent, prueba };
}
