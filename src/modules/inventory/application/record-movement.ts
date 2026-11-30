// Registra un lote de movimientos de stock (E6-H1). NO abre su propia transacción: corre en la de
// quien lo llama (stock inicial, entrega), así movimiento, saldo y el cambio del llamador se
// confirman o se revierten juntos.
//
// Concurrencia: los ítems se procesan ordenados por productId, así dos lotes que tocan los mismos
// productos toman los locks de saldo en el mismo orden y no se bloquean en cruz. Por eso se pasa el
// lote completo y no una llamada por línea. El saldo se actualiza con un upsert atómico
// (`quantity = quantity + delta`), sin leer antes: nunca se pierde una suma.
//
// Idempotencia: con `idempotencyKey`, repetir el mismo movimiento devuelve lo ya registrado
// (`replayed`) sin tocar el saldo; repetir la llave con otros datos es un conflicto.
import type Decimal from 'decimal.js';
import type { z } from 'zod';

import { requirePermission } from '@/shared/authorization';
import type { Ctx } from '@/shared/context';
import { ConflictError, NotFoundError, ValidationError } from '@/shared/errors';

import type { recordMovementContract } from '../contracts';
import { negativeProductIds } from '../domain/balance';
import {
  isQuantityAllowed,
  permissionFor,
  requiresRequestRefs,
  signedDelta,
} from '../domain/movement';
import { formatQuantity, parseQuantity } from '../domain/quantity';

import type { InventoryDeps, NewMovement, StoredMovement } from './ports';

type Input = z.output<typeof recordMovementContract.inputSchema>;
type Output = z.output<typeof recordMovementContract.outputSchema>;
type Item = Input['items'][number];

interface Prepared {
  readonly index: number;
  readonly item: Item;
  readonly delta: Decimal;
}

function prepare(item: Item, index: number): Prepared {
  let quantity: Decimal;
  try {
    quantity = parseQuantity(item.quantity);
  } catch {
    throw new ValidationError({
      message: 'Invalid quantity',
      fieldErrors: { quantity: ['invalid'] },
    });
  }
  if (!isQuantityAllowed(item.type, quantity)) {
    throw new ValidationError({
      message: `Invalid quantity for ${item.type}`,
      fieldErrors: { quantity: ['invalid'] },
    });
  }
  if (requiresRequestRefs(item.type) && (!item.requestId || !item.requestLineId)) {
    throw new ValidationError({
      message: `${item.type} requires requestId and requestLineId`,
      fieldErrors: { requestId: ['required'] },
    });
  }
  return { index, item, delta: signedDelta(item.type, quantity) };
}

const sameMovement = (stored: StoredMovement, wanted: NewMovement): boolean =>
  stored.warehouseId === wanted.warehouseId &&
  stored.productId === wanted.productId &&
  stored.type === wanted.type &&
  parseQuantity(stored.quantity).equals(parseQuantity(wanted.quantity)) &&
  stored.requestId === wanted.requestId &&
  stored.requestLineId === wanted.requestLineId;

export async function recordMovement(ctx: Ctx, input: Input, deps: InventoryDeps): Promise<Output> {
  const prepared = input.items.map(prepare);
  for (const type of new Set(prepared.map((p) => p.item.type))) {
    requirePermission(ctx, permissionFor(type));
  }

  const warehouseId = await deps.catalog.defaultWarehouseId(ctx);
  const productIds = [...new Set(prepared.map((p) => p.item.productId))];
  const existing = await deps.catalog.existingProductIds(ctx, productIds);
  if (productIds.some((id) => !existing.has(id))) {
    throw new NotFoundError({ message: 'Product not found in tenant' });
  }

  // Orden fijo de locks: por producto y, dentro de un mismo producto, el de la entrada.
  const ordered = [...prepared].sort(
    (a, b) => a.item.productId.localeCompare(b.item.productId) || a.index - b.index,
  );

  const results = new Map<number, Output['movements'][number]>();
  const finalBalances = new Map<string, Decimal>();
  for (const { index, item, delta } of ordered) {
    const movement: NewMovement = {
      warehouseId,
      productId: item.productId,
      type: item.type,
      quantity: formatQuantity(delta),
      requestId: item.requestId,
      requestLineId: item.requestLineId,
      actorUserId: ctx.userId,
      note: item.note,
      idempotencyKey: item.idempotencyKey,
    };

    const inserted = await deps.stock.insertMovement(ctx.tenantId, movement);
    if (inserted) {
      const balance = await deps.stock.applyDelta(
        ctx.tenantId,
        warehouseId,
        item.productId,
        movement.quantity,
      );
      const balanceValue = parseQuantity(balance);
      if (balanceValue.isNegative() && deps.negativePolicy === 'reject') {
        throw new ConflictError({
          reason: 'insufficient_stock',
          message: `Negative balance rejected for product ${item.productId}`,
        });
      }
      finalBalances.set(item.productId, balanceValue);
      results.set(index, {
        id: inserted.id,
        productId: item.productId,
        type: item.type,
        quantity: movement.quantity,
        balance: formatQuantity(balanceValue),
        replayed: false,
      });
      continue;
    }

    // No hubo inserción: la llave ya existía. Misma operación → repetición; otra → conflicto.
    const stored = item.idempotencyKey
      ? await deps.stock.findMovementByKey(ctx.tenantId, item.idempotencyKey)
      : null;
    if (!stored || !sameMovement(stored, movement)) {
      throw new ConflictError({
        reason: 'movement_key_reused',
        message: 'Idempotency key already used with different data',
      });
    }
    const [level] = await deps.stock.levels(ctx.tenantId, warehouseId, [item.productId]);
    results.set(index, {
      id: stored.id,
      productId: item.productId,
      type: item.type,
      quantity: stored.quantity,
      balance: formatQuantity(parseQuantity(level?.quantity ?? '0')),
      replayed: true,
    });
  }

  return {
    warehouseId,
    movements: prepared.map((p) => {
      const result = results.get(p.index);
      if (!result) throw new Error('Movement result missing');
      return result;
    }),
    negativeProductIds: negativeProductIds(
      [...finalBalances].map(([productId, quantity]) => ({ productId, quantity })),
    ),
  };
}
