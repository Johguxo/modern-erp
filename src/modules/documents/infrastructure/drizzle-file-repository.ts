// Archivos del tenant activo con la transacción de withTenant: RLS y filtro explícito por tenantId.
// app_user solo inserta y lee `files` (grants de 0022): una versión nueva es otra fila.
import { and, desc, eq } from 'drizzle-orm';

import type { DbExecutor } from '@/db';
import { files } from '@/db/schema';

import type { FileRepository } from '../application/ports';
import type { FileKind, StoredFile } from '../domain/file';

type Row = typeof files.$inferSelect;

function toStoredFile(row: Row): StoredFile {
  return {
    id: row.id,
    tenantId: row.tenantId,
    // Los check constraints de la base garantizan estos valores; aquí solo se estrechan los tipos.
    entityType: 'request',
    entityId: row.entityId,
    kind: row.kind as FileKind,
    storagePath: row.storagePath,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    sourceVersion: row.sourceVersion,
    createdAt: row.createdAt,
  };
}

export function createDrizzleFileRepository(db: DbExecutor): FileRepository {
  return {
    async listByEntity(tenantId, entityType, entityId) {
      const rows = await db
        .select()
        .from(files)
        .where(
          and(
            eq(files.tenantId, tenantId),
            eq(files.entityType, entityType),
            eq(files.entityId, entityId),
          ),
        )
        .orderBy(desc(files.createdAt), desc(files.id));
      return rows.map(toStoredFile);
    },

    async insert(tenantId, file) {
      const [row] = await db
        .insert(files)
        .values({ tenantId, ...file })
        .onConflictDoNothing({ target: [files.tenantId, files.storagePath] })
        .returning();
      return row ? toStoredFile(row) : null;
    },
  };
}
