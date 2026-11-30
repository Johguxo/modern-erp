// Todo `reason` que lanza inventory debe tener su mensaje en es-PE (messages.errors.reasons), si no
// el usuario vería el mensaje genérico del código.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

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
      for (const match of readFileSync(file, 'utf8').matchAll(/reason:\s*'([a-z_]+)'/g)) {
        const reason = match[1];
        if (reason) reasons.add(reason);
      }
    }

    expect(reasons.size).toBeGreaterThan(0);
    for (const reason of reasons) {
      expect(Object.hasOwn(messages.errors.reasons, reason), reason).toBe(true);
    }
  });
});
