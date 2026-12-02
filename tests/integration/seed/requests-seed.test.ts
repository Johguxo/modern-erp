// E7-H1 · SOF de la demo creados con los casos de uso reales (seedRequests), sobre un seed con `tag`
// único y un AuthAdmin falso. Además comprueba el aislamiento entre Genrent y Empresa prueba.
import { randomUUID } from 'node:crypto';

import { CapturingLogger } from '@tests/support/fakes/capturing-logger';
import { FixedClock } from '@tests/support/fakes/fixed-clock';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { readOnlyRequestsExtras } from '@/composition/requests';
import { EMPRESA_PRUEBA, GENRENT_DEMO, taggedEmail } from '@/composition/seed/demo-data';
import { seedCtx, seedDemo, type SeededTenant } from '@/composition/seed/seed-demo';
import { seedRequests, type SeededRequests } from '@/composition/seed/seed-requests';
import { closeDatabases, getDbAdmin } from '@/db/admin';
import {
  approvalEvents,
  approvalInstances,
  approvalSteps,
  auditEvents,
  documentSequences,
  requestLines,
  requests,
  stockLevels,
  stockMovements,
} from '@/db/schema';
import { withTenant } from '@/db/with-tenant';
import {
  createListRequestsDeps,
  getRequest,
  listRequests,
  createGetRequestDeps,
} from '@/modules/requests';
import { NotFoundError } from '@/shared/errors';
import type { AuthAdmin } from '@/shared/ports/auth-admin';
import { UNKNOWN_CLIENT } from '@/shared/ports/client-info';

import { createIdentityFixtures } from '../helpers/identity-fixtures';

const fx = createIdentityFixtures();
const clock = new FixedClock(new Date('2026-11-25T15:00:00.000Z'));
const logger = new CapturingLogger();

let genrent: SeededTenant;
let prueba: SeededTenant;
let sofs: SeededRequests;

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('valor ausente');
  return value;
}

function sof(number: string) {
  return required(sofs.genrent.find((r) => r.number === number));
}

beforeAll(async () => {
  const tag = `s${randomUUID().replaceAll('-', '').slice(0, 10)}`;
  const superAdminEmail = `root.${tag}@demo.linkus.pe`;
  fx.trackUserEmail(superAdminEmail);
  for (const tenant of [GENRENT_DEMO, EMPRESA_PRUEBA]) {
    for (const user of tenant.users) fx.trackUserEmail(taggedEmail(user.email, tag));
  }
  const authAdmin: AuthAdmin = {
    createUser: vi.fn(() => Promise.resolve({ ok: true as const, authUserId: randomUUID() })),
    deleteUser: vi.fn(() => Promise.resolve()),
  };
  const result = await seedDemo({
    db: getDbAdmin(),
    authAdmin,
    logger,
    clock,
    password: 'contrasena-de-demo-123',
    superAdminEmail,
    tag,
  });
  if (result.status !== 'seeded') throw new Error('se esperaba status seeded');
  genrent = result.genrent;
  prueba = result.pruebaTenant;
  fx.trackTenant(genrent.tenantId);
  fx.trackTenant(prueba.tenantId);
  sofs = await seedRequests({ clock, logger }, { genrent, prueba });
});

afterAll(async () => {
  await getDbAdmin().delete(auditEvents).where(eq(auditEvents.action, 'platform_admin.granted'));
  await fx.cleanup();
  await closeDatabases();
});

function inbox(tenant: SeededTenant, key: string) {
  const ctx = seedCtx(tenant, required(tenant.users[key]));
  return withTenant(ctx, async (tx) => {
    const extras = readOnlyRequestsExtras(tx, { clock, logger });
    return listRequests(
      ctx,
      { tab: 'all', q: null, page: 1, pageSize: 25 },
      createListRequestsDeps(tx, {
        client: UNKNOWN_CLIENT,
        clock,
        assignments: required(extras.assignments),
      }),
    );
  });
}

describe('seedRequests: Genrent demo', () => {
  it('crea SOF-0139 a SOF-0142 con sus estados y totales', async () => {
    expect(sofs.genrent.map((r) => [r.number, r.status])).toEqual([
      ['SOF-0139', 'approved'],
      ['SOF-0140', 'delivered'],
      ['SOF-0141', 'in_approval'],
      ['SOF-0142', 'in_approval'],
    ]);
    const rows = await getDbAdmin()
      .select({
        number: requests.number,
        total: requests.totalAmount,
        requester: requests.requesterId,
      })
      .from(requests)
      .where(eq(requests.tenantId, genrent.tenantId));
    const total = new Map(rows.map((r) => [r.number, r.total]));
    expect(total.get('SOF-0139')).toBe('410.00');
    expect(total.get('SOF-0141')).toBe('640.00');
    expect(total.get('SOF-0142')).toBe('1860.00');
    const requesterOf = new Map(rows.map((r) => [r.number, r.requester]));
    expect(requesterOf.get('SOF-0139')).toBe(required(genrent.users['carlos']).id);
    expect(requesterOf.get('SOF-0140')).toBe(required(genrent.users['luis']).id);
  });

  it('cada SOF tiene su instancia de aprobación y el paso pendiente correcto', async () => {
    const admin = getDbAdmin();
    const pendingStep = async (number: string) => {
      const [row] = await admin
        .select({ name: approvalSteps.name })
        .from(approvalSteps)
        .where(
          and(eq(approvalSteps.requestId, sof(number).id), eq(approvalSteps.status, 'pending')),
        );
      return row?.name ?? null;
    };
    const instanceStatus = async (number: string) => {
      const rows = await admin
        .select({ status: approvalInstances.status })
        .from(approvalInstances)
        .where(eq(approvalInstances.requestId, sof(number).id));
      return rows.map((r) => r.status);
    };

    expect(await instanceStatus('SOF-0139')).toEqual(['approved']);
    expect(await instanceStatus('SOF-0140')).toEqual(['approved']);
    expect(await instanceStatus('SOF-0141')).toEqual(['in_progress']);
    expect(await instanceStatus('SOF-0142')).toEqual(['in_progress']);
    expect(await pendingStep('SOF-0141')).toBe('Almacén');
    expect(await pendingStep('SOF-0142')).toBe('Gerencia local');
    expect(await pendingStep('SOF-0139')).toBeNull();
  });

  it('SOF-0142 tiene 4 líneas y la línea 3 va con GEN-046', async () => {
    const lines = await getDbAdmin()
      .select({
        lineNo: requestLines.lineNo,
        code: requestLines.productCodeSnapshot,
        equipmentId: requestLines.equipmentId,
        quantity: requestLines.quantity,
      })
      .from(requestLines)
      .where(eq(requestLines.requestId, sof('SOF-0142').id))
      .orderBy(asc(requestLines.lineNo));
    expect(lines.map((l) => l.code)).toEqual(['FLT-9009', 'ACE-1540', 'COR-3310', 'EMP-0712']);
    expect(lines.map((l) => l.quantity)).toEqual(['2.000', '8.000', '1.000', '1.000']);
    expect(lines[2]?.equipmentId).toBe(genrent.equipmentIds['GEN-046']);
    expect(lines[0]?.equipmentId).toBe(genrent.equipmentIds['GEN-045']);
  });

  it('SOF-0140 entregado: movimiento de salida y evento delivered con instance_id', async () => {
    const admin = getDbAdmin();
    const request = sof('SOF-0140');
    const movements = await admin
      .select()
      .from(stockMovements)
      .where(
        and(eq(stockMovements.requestId, request.id), eq(stockMovements.type, 'delivery_out')),
      );
    expect(movements).toHaveLength(1);
    expect(movements[0]?.quantity).toBe('-2.000');
    expect(movements[0]?.actorUserId).toBe(required(genrent.users['jhony']).id);

    const [level] = await admin
      .select({ quantity: stockLevels.quantity })
      .from(stockLevels)
      .where(
        and(
          eq(stockLevels.tenantId, genrent.tenantId),
          eq(stockLevels.productId, required(genrent.productIds['FLT-2020'])),
        ),
      );
    expect(level?.quantity).toBe('4.000');

    const [delivered] = await admin
      .select()
      .from(approvalEvents)
      .where(and(eq(approvalEvents.requestId, request.id), eq(approvalEvents.type, 'delivered')));
    expect(delivered?.instanceId).not.toBeNull();
    expect(delivered?.actorUserId).toBe(required(genrent.users['jhony']).id);
  });

  it('la secuencia SOF queda en 143', async () => {
    const [seq] = await getDbAdmin()
      .select()
      .from(documentSequences)
      .where(eq(documentSequences.tenantId, genrent.tenantId));
    expect(seq?.nextNumber).toBe(143);
  });
});

describe('seedRequests: aislamiento', () => {
  it('Empresa prueba solo ve su SOF-0001', async () => {
    expect(sofs.prueba.map((r) => [r.number, r.status])).toEqual([['SOF-0001', 'in_approval']]);
    const asAdmin = await inbox(prueba, 'admin');
    expect(asAdmin.items.map((i) => i.number)).toEqual(['SOF-0001']);
    const asRequester = await inbox(prueba, 'solicitante');
    expect(asRequester.items.map((i) => i.number)).toEqual(['SOF-0001']);
  });

  it('el detalle de un SOF de Genrent da 404 desde Empresa prueba', async () => {
    const ctx = seedCtx(prueba, required(prueba.users['admin']));
    const attempt = withTenant(ctx, async (tx) => {
      const extras = readOnlyRequestsExtras(tx, { clock, logger });
      return getRequest(
        ctx,
        { id: sof('SOF-0139').id },
        createGetRequestDeps(tx, { assignments: required(extras.assignments) }),
      );
    });
    await expect(attempt).rejects.toBeInstanceOf(NotFoundError);
  });

  it('Carlos no ve los SOF de Luis', async () => {
    const carlos = await inbox(genrent, 'carlos');
    expect(carlos.items.map((i) => i.number).sort()).toEqual(['SOF-0139', 'SOF-0142']);
    const luis = await inbox(genrent, 'luis');
    expect(luis.items.map((i) => i.number).sort()).toEqual(['SOF-0140', 'SOF-0141']);
  });
});
