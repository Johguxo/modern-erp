// Módulo documents (docs/dominio/modelo-datos.md): registro de los archivos de cada entidad (PDF del
// SOF, E5-H1; adjuntos, fase 2). RLS según ADR-004; grants en 0022 (app_user solo inserta y lee: la
// fila describe un archivo ya subido y no se edita).
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenants, users } from './identity';
import { tenantIsolation } from './rls';

export const files = pgTable(
  'files',
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid()
      .notNull()
      .references(() => tenants.id),
    entityType: text().notNull(),
    entityId: uuid().notNull(),
    kind: text().notNull(),
    /** Clave dentro del tenant: `{entity_type}/{entity_id}/{archivo}` (el adaptador antepone el tenant). */
    storagePath: text().notNull(),
    mimeType: text().notNull(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    /** Versión del documento de la que sale el archivo (PDF del SOF); null en los adjuntos. */
    sourceVersion: integer(),
    createdBy: uuid().references(() => users.id),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('files_tenant_path_unique').on(t.tenantId, t.storagePath),
    index('files_tenant_entity_idx').on(t.tenantId, t.entityType, t.entityId, t.createdAt),
    check('files_entity_type_check', sql`${t.entityType} in ('request')`),
    check('files_kind_check', sql`${t.kind} in ('pdf','attachment','import')`),
    check(
      'files_storage_path_check',
      sql`${t.storagePath} ~ '^[a-z0-9][a-z0-9/._-]*$' and position('..' in ${t.storagePath}) = 0 and position('//' in ${t.storagePath}) = 0 and position('/.' in ${t.storagePath}) = 0 and right(${t.storagePath}, 1) <> '/'`,
    ),
    check('files_size_bytes_check', sql`${t.sizeBytes} > 0`),
    check('files_source_version_check', sql`${t.sourceVersion} is null or ${t.sourceVersion} >= 1`),
    tenantIsolation(t.tenantId),
  ],
);
