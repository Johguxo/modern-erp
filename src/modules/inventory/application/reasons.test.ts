// Todo `reason` que lanza inventory debe tener su mensaje en es-PE (messages.errors.reasons), si no
// el usuario vería el mensaje genérico del código.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { STOCK_ROW_REASONS } from '../domain/initial-stock';

import { STOCK_IMPORT_FAILURES } from './process-stock-import-job';

import { messages } from '@/ui/messages/es-PE';

const ROOT = join(process.cwd(), 'src', 'modules', 'inventory');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('reasons de inventory', () => {
  it('cada reason lanzado tiene su mensaje en errors.reasons', () => {
    const reasons = new Set<string>();
    for (const file of sourceFiles(ROOT)) {
      for (const match of readFileSync(file, 'utf8').matchAll(
        /new \w+Error\(\{[\s\S]*?reason:\s*'([a-z_]+)'/g,
      )) {
        const reason = match[1];
        if (reason) reasons.add(reason);
      }
    }

    expect(reasons.size).toBeGreaterThan(0);
    // Sanidad: el patrón capta los reasons conocidos.
    expect(reasons).toContain('no_valid_rows');
    expect(reasons).toContain('file_too_large');
    for (const reason of reasons) {
      expect(Object.hasOwn(messages.errors.reasons, reason), reason).toBe(true);
    }
  });
});

describe('mensajes de la importación de stock', () => {
  it('todo motivo de fila existe en importer.rowReasons', () => {
    for (const reason of Object.values(STOCK_ROW_REASONS)) {
      expect(Object.hasOwn(messages.stock.importer.rowReasons, reason), reason).toBe(true);
    }
  });

  it('todo motivo de fallo del trabajo existe en importer.job.failureReasons', () => {
    expect(STOCK_IMPORT_FAILURES).toContain('unexpected');
    for (const reason of STOCK_IMPORT_FAILURES) {
      expect(Object.hasOwn(messages.stock.importer.job.failureReasons, reason), reason).toBe(true);
    }
  });
});
