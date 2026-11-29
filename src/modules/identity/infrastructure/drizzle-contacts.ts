// Contactos para avisos (E5-H2): a quién escribirle y por qué canales. Solo membresía y usuario
// activos del tenant (un usuario desactivado o de otra empresa nunca recibe correo). Usa la
// transacción de withTenant (RLS) y filtra siempre por tenantId.
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';

import type { DbExecutor } from '@/db';
import { memberships, tenantSettings, users } from '@/db/schema';
import type { Permission } from '@/shared/permissions';
import type { Logger } from '@/shared/ports/logger';

import { permissionsFor } from '../domain/permissions';

import { toRoles } from './roles';

export interface Contact {
  readonly userId: string;
  readonly email: string;
  readonly fullName: string;
}

export interface ContactDirectory {
  /** Los usuarios dados que son miembros activos del tenant; ignora los demás. */
  contactsOf(tenantId: string, userIds: readonly string[]): Promise<readonly Contact[]>;
  /** Miembros activos cuyos roles dan el permiso (se calcula con `permissionsFor`, nunca por rol). */
  contactsWithPermission(tenantId: string, permission: Permission): Promise<readonly Contact[]>;
}

export function createDrizzleContactDirectory(db: DbExecutor): ContactDirectory {
  const activeMembers = (tenantId: string) =>
    db
      .select({
        userId: users.id,
        email: users.email,
        fullName: users.fullName,
        roles: memberships.roles,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.tenantId, tenantId),
          eq(memberships.status, 'active'),
          eq(users.status, 'active'),
        ),
      )
      .orderBy(asc(users.fullName), asc(users.email));

  return {
    async contactsOf(tenantId, userIds) {
      if (userIds.length === 0) return [];
      const rows = await db
        .select({ userId: users.id, email: users.email, fullName: users.fullName })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            eq(memberships.tenantId, tenantId),
            eq(memberships.status, 'active'),
            eq(users.status, 'active'),
            inArray(users.id, [...userIds]),
          ),
        )
        .orderBy(asc(users.fullName), asc(users.email));
      return rows;
    },
    async contactsWithPermission(tenantId, permission) {
      const rows = await activeMembers(tenantId);
      return rows
        .filter((row) => permissionsFor(toRoles(row.roles)).has(permission))
        .map(({ userId, email, fullName }) => ({ userId, email, fullName }));
    },
  };
}

/** Canales de aviso conocidos; solo `email` envía hoy (`whatsapp` y `teams` están reservados). */
export const NOTIFICATION_CHANNELS = ['email', 'whatsapp', 'teams'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

const channelsSchema = z.array(z.string());

/** `tenant_settings.notification_channels`: un valor desconocido se ignora; vacío = no se avisa. */
export function createDrizzleNotificationChannels(
  db: DbExecutor,
  logger?: Logger,
): (tenantId: string) => Promise<readonly NotificationChannel[]> {
  return async (tenantId) => {
    const [row] = await db
      .select({ channels: tenantSettings.notificationChannels })
      .from(tenantSettings)
      .where(eq(tenantSettings.tenantId, tenantId))
      .limit(1);
    const parsed = channelsSchema.safeParse(row?.channels);
    if (!parsed.success) {
      // Sin el contenido: solo que la configuración está mal formada y por eso no se avisa.
      logger?.warn({ tenantId }, 'notification_channels is malformed: no notices will be sent');
      return [];
    }
    return NOTIFICATION_CHANNELS.filter((channel) => parsed.data.includes(channel));
  };
}
