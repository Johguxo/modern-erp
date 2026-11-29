// Payload del job `approvals.reminders` (E5-H3): lo programa el cron horario, sin tenant. El job
// mismo busca los tenants con pasos vencidos, así la cola no guarda datos de nadie.
import { z } from 'zod';

export const remindersJobPayloadSchema = z.object({ tenantId: z.null() });
export type RemindersJobPayload = z.infer<typeof remindersJobPayloadSchema>;
