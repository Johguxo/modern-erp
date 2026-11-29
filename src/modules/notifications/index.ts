// API pública del módulo notifications: correo (luego WhatsApp/Teams).
// Otros módulos y src/app solo importan desde aquí (ADR-001, regla 10).
export {
  sendRequestNotifications,
  type SendRequestNotificationsInput,
  type SendRequestNotificationsOutput,
} from './application/send-request-notifications';
export type {
  NotificationBrand,
  NotificationContact,
  RequestSummary,
  SendRequestNotificationsDeps,
} from './application/ports';
export type { NotificationEvent } from './domain/plan-notifications';
export { createSendNotificationsJobHandler } from './infrastructure/send-notifications-job-handler';
export {
  sendRequestNotificationsPayloadSchema,
  type SendRequestNotificationsPayload,
} from './contracts/send-request-notifications';
