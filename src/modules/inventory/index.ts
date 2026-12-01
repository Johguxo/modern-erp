// API pública del módulo inventory: stock y movimientos.
// Otros módulos y src/app solo importan desde aquí (ADR-001, regla 10).
export { createInventoryDeps, type InventoryExtras } from './infrastructure/deps';
export type {
  CatalogProduct,
  InventoryCatalog,
  InventoryDeps,
  NewMovement,
  StockLevel,
  StockRepository,
  StoredMovement,
} from './application/ports';
export { createStockReader } from './infrastructure/stock-reader';
export { recordMovement } from './application/record-movement';
export { listStock } from './application/list-stock';
export { getStockLevels } from './application/get-stock-levels';
export type { NegativeStockPolicy } from './domain/balance';
export { MOVEMENT_TYPES, type MovementType } from './domain/movement';
