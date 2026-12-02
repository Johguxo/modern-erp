// Política de saldos negativos (flujo §5): en el MVP siempre se permite y se avisa. La regla ya es
// parametrizable; todavía no se lee de tenant_settings.inventory.
import type Decimal from 'decimal.js';

export type NegativeStockPolicy = 'allow' | 'reject';

export const DEFAULT_NEGATIVE_STOCK_POLICY: NegativeStockPolicy = 'allow';

export interface ProductBalance {
  readonly productId: string;
  readonly quantity: Decimal;
}

/** Productos cuyo saldo resultante quedó por debajo de cero. */
export function negativeProductIds(balances: readonly ProductBalance[]): string[] {
  return balances.filter((balance) => balance.quantity.isNegative()).map((b) => b.productId);
}
