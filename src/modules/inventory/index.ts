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
export { recordMovementContract } from './contracts';
export { getStockLevels } from './application/get-stock-levels';
export type { NegativeStockPolicy } from './domain/balance';
export { MOVEMENT_TYPES, type MovementType } from './domain/movement';
export {
  createStockImportCreateDeps,
  createStockImportProcessDeps,
  createStockImportQueryDeps,
  createStockImportReadDeps,
  type StockImportExtras,
} from './infrastructure/import-deps';
export {
  readStockImportRows,
  type StockImportFileInput,
} from './application/read-stock-import-rows';
export { previewStockImport } from './application/preview-stock-import';
export { createStockImportJob } from './application/create-stock-import-job';
export { getStockImportJob } from './application/get-stock-import-job';
export {
  processStockImportJob,
  type StockImportOutcome,
} from './application/process-stock-import-job';
export type {
  StockImportCreateDeps,
  StockImportProcessDeps,
  StockImportQueryDeps,
  StockImportValidationDeps,
} from './application/import-ports';
export { STOCK_COLUMNS } from './domain/initial-stock';
export { createStockImportJobHandler } from './infrastructure/import-stock-job-handler';
