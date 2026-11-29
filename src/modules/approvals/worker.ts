// Entrada solo para el worker (E5-H3, ADR-011): el job de recordatorios lista tenants con la
// conexión dueño y escribe con withSystemTenant. Ni src/app ni otros módulos la importan
// (regla `WORKER_ONLY` de import-boundaries); el resto del módulo se usa por su index.ts.
export { createRecordRemindersDeps } from './infrastructure/deps';
export {
  createRemindersJobHandler,
  type RemindersJobOptions,
} from './infrastructure/reminders-job-handler';
export {
  createReminderTenantLister,
  type ReminderTenantLister,
} from './infrastructure/drizzle-reminder-tenants';
