// Payload del job `notifications.send-email` (E5-H2). Solo ids: el worker resuelve destinatarios,
// marca, datos del SOF y textos al enviar, así la cola no guarda datos personales ni montos.
import { z } from 'zod';

/**
 * `userId` es quien actuó: el worker arma su contexto con él para leer el SOF con las mismas
 * reglas de visibilidad que la web. `eventIds` son los eventos del motor, en orden.
 */
export const sendRequestNotificationsPayloadSchema = z.object({
  tenantId: z.uuid(),
  userId: z.uuid(),
  requestId: z.uuid(),
  eventIds: z.array(z.uuid()).min(1).max(20),
});
export type SendRequestNotificationsPayload = z.infer<typeof sendRequestNotificationsPayloadSchema>;
