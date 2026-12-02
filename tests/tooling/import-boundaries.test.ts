// E0-H1/E0-H2 · Regla de imports prohibidos (ADR-001 / ADR-003) y prueba de que falla al violarla.
import path from 'node:path';

import { ESLint, type Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { beforeAll, describe, expect, it } from 'vitest';

import { importBoundaries } from '../../tooling/eslint-import-boundaries.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const RULE = 'no-restricted-imports';

// Config mínima: solo el parser (sin información de tipos) y los bloques de la regla.
const eslint = new ESLint({
  cwd: ROOT,
  overrideConfigFile: true,
  overrideConfig: [
    {
      files: ['**/*.{ts,tsx,mts}'],
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { ecmaFeatures: { jsx: true } },
      },
    },
    ...importBoundaries,
  ],
});

async function lintImport(file: string, specifier: string) {
  const [result] = await eslint.lintText(`import '${specifier}';\n`, {
    filePath: path.join(ROOT, file),
  });
  if (!result) throw new Error(`ESLint no devolvió resultado para ${file}`);
  // Un error fatal (de parseo) no debe pasar como "import permitido".
  expect(result.messages.filter((m) => m.fatal)).toEqual([]);
  return result.messages;
}

type Case = [file: string, specifier: string];

const FORBIDDEN: Case[] = [
  // domain: sin framework, sin SDK, sin carpetas internas de otros módulos, sin su propio index
  ['src/modules/requests/domain/x.ts', 'next/headers'],
  ['src/modules/requests/domain/x.ts', 'react'],
  ['src/modules/requests/domain/x.ts', '@supabase/supabase-js'],
  ['src/modules/requests/domain/x.ts', 'resend'],
  ['src/modules/requests/domain/x.ts', 'pg-boss'],
  ['src/modules/requests/domain/x.ts', '@/modules/catalog/infrastructure/repo'],
  ['src/modules/requests/domain/x.ts', '../../catalog/domain/x'],
  ['src/modules/requests/domain/x.ts', '@/modules/requests'],
  // application y contracts tampoco dependen de Next.js
  ['src/modules/requests/application/x.ts', 'next'],
  ['src/modules/requests/contracts/x.ts', 'next'],
  // infrastructure puede usar SDK, pero no Next.js ni carpetas internas de otros módulos
  ['src/modules/requests/infrastructure/x.ts', 'next/cache'],
  ['src/modules/requests/infrastructure/x.ts', '@/modules/catalog/infrastructure/x'],
  // fuera de los módulos, los SDK solo en src/shared/adapters
  ['src/shared/context.ts', 'resend'],
  ['src/app/page.tsx', '@supabase/ssr'],
  // ADR-013: el SDK de GCS es un SDK más (solo en src/shared/adapters)
  ['src/composition/file-storage.ts', '@google-cloud/storage'],
  ['src/modules/requests/domain/x.ts', '@google-cloud/storage'],
  ['src/modules/requests/application/x.ts', '@google-cloud/storage'],
  ['src/app/page.tsx', '@/modules/requests/application/x'],
  ['src/worker.ts', 'pg-boss'],
  // E0-H2: domain, application, contracts y ui no acceden a la base (ADR-004)
  ['src/modules/requests/domain/x.ts', 'drizzle-orm'],
  ['src/modules/requests/domain/x.ts', '@/db'],
  ['src/modules/requests/domain/x.ts', 'postgres'],
  ['src/modules/requests/domain/x.ts', '../../../db/client'],
  ['src/modules/requests/application/x.ts', '@/db/with-tenant'],
  ['src/modules/requests/contracts/x.ts', 'drizzle-orm/pg-core'],
  ['src/ui/x.tsx', '@/db'],
  // el driver solo en src/db; la conexión dueño nunca desde src/app
  ['src/modules/requests/infrastructure/x.ts', 'postgres'],
  ['src/app/page.tsx', '@/db/admin'],
  ['src/app/page.tsx', 'drizzle-orm'],
  ['src/app/page.tsx', 'postgres'],
  ['src/shared/x.ts', 'postgres'],
  // src/db es una capa inferior
  ['src/db/client.ts', '@/modules/identity'],
  ['src/db/client.ts', 'next/headers'],
  // src/app solo usa @/db: ni la conexión directa, ni el esquema, ni rutas relativas
  ['src/app/page.tsx', '@/db/client'],
  ['src/app/page.tsx', '@/db/schema'],
  ['src/app/page.tsx', '@/db/schema/identity'],
  ['src/app/page.tsx', '../db/admin'],
  ['src/app/page.tsx', '../../db/client'],
  // src/shared es puro
  ['src/shared/context.ts', 'drizzle-orm'],
  ['src/shared/context.ts', '@/db'],
  ['src/shared/context.ts', '../db/client'],
  // E0-H3: pino es un SDK más (solo en src/shared/adapters)
  ['src/shared/context.ts', 'pino'],
  ['src/modules/requests/domain/x.ts', 'pino'],
  ['src/app/page.tsx', 'pino'],
  // E7-H3b: Sentry es un SDK más (solo en src/shared/adapters; ADR-014)
  ['src/shared/context.ts', '@sentry/node'],
  ['src/modules/requests/domain/x.ts', '@sentry/node'],
  ['src/modules/requests/application/x.ts', '@sentry/node'],
  ['src/app/page.tsx', '@sentry/node'],
  ['src/app/_lib/action.ts', '@sentry/node'],
  ['src/composition/file-storage.ts', '@sentry/node'],
  ['src/instrumentation.ts', '@sentry/node'],
  ['src/ui/x.tsx', '@sentry/node'],
  // E1-H2: contracts/ es entrada pública solo como carpeta, nunca sus archivos ni otras carpetas
  ['src/app/page.tsx', '@/modules/identity/contracts/sign-in'],
  ['src/app/page.tsx', '@/modules/identity/application/x'],
  ['src/app/page.tsx', '@/modules/identity/contractsx'],
  ['src/ui/x.tsx', '@/modules/identity/contracts/sign-in'],
  ['src/ui/x.tsx', '@/modules/identity/domain/x'],
  ['src/modules/requests/application/x.ts', '@/modules/identity/contracts/sign-in'],
  ['src/shared/context.ts', '@/modules/identity/infrastructure/deps'],
  // E2-H3: las librerías de Excel/CSV solo en src/shared/adapters
  ['src/modules/catalog/domain/x.ts', 'papaparse'],
  ['src/modules/catalog/infrastructure/x.ts', 'read-excel-file/node'],
  ['src/modules/catalog/infrastructure/x.ts', 'write-excel-file/node'],
  ['src/modules/catalog/application/x.ts', 'fflate'],
  ['src/app/page.tsx', 'papaparse'],
  ['src/shared/ports/x.ts', 'read-excel-file/node'],
  ['src/worker.ts', 'fflate'],
  // E5-H1: la composición compartida y el worker no importan de src/app
  ['src/composition/documents.ts', '@/app/_lib/requests'],
  ['src/composition/documents.ts', '@/app'],
  ['src/worker.ts', '@/app/_lib/job-queue'],
  ['src/worker-runtime.ts', '@/app/_lib/job-queue'],
  // E5-H2: @react-email/* y react-email solo en src/ui/emails
  ['src/modules/notifications/application/x.ts', 'react-email'],
  ['src/modules/notifications/infrastructure/x.ts', '@react-email/render'],
  ['src/app/page.tsx', 'react-email'],
  ['src/composition/mailer.ts', '@react-email/render'],
  ['src/shared/ports/mailer.ts', 'react-email'],
  ['src/ui/pdf/x.tsx', 'react-email'],
  ['src/ui/emails/x.tsx', '@react-pdf/renderer'],
  ['src/ui/x.tsx', 'react-email'],
  ['src/modules/notifications/application/x.ts', 'react-email/components'],
  ['src/app/page.tsx', 'react-email/render'],
  // E5-H3: lo del worker (jobs de sistema) no se usa desde src/app, src/ui ni otros módulos
  ['src/app/page.tsx', '@/db/system'],
  ['src/app/page.tsx', '@/composition/reminders'],
  ['src/app/page.tsx', '@/modules/approvals/worker'],
  ['src/ui/x.tsx', '@/db/system'],
  ['src/ui/x.tsx', '@/composition/reminders'],
  ['src/ui/x.tsx', '@/modules/approvals/worker'],
  ['src/modules/requests/infrastructure/x.ts', '@/modules/approvals/worker'],
  ['src/modules/requests/application/x.ts', '@/modules/approvals/worker'],
  ['src/shared/x.ts', '@/db/system'],
];

const ALLOWED: Case[] = [
  ['src/modules/requests/domain/x.ts', 'zod'],
  ['src/modules/requests/domain/x.ts', 'decimal.js'],
  ['src/modules/requests/domain/x.ts', '@/modules/catalog'],
  ['src/modules/requests/domain/x.ts', '../domain/y'],
  ['src/modules/requests/infrastructure/x.ts', '@supabase/ssr'],
  ['src/modules/requests/infrastructure/x.ts', 'pg-boss'],
  ['src/shared/adapters/mailer.ts', 'resend'],
  ['src/app/page.tsx', 'next/link'],
  ['src/app/page.tsx', '@/modules/requests'],
  ['src/proxy.ts', '@supabase/ssr'],
  ['src/middleware.ts', '@supabase/ssr'],
  ['src/modules/requests/infrastructure/x.ts', 'drizzle-orm'],
  ['src/modules/requests/infrastructure/x.ts', '@/db'],
  ['src/modules/requests/infrastructure/x.ts', '@/db/admin'],
  ['src/db/client.ts', 'postgres'],
  ['src/db/client.ts', 'drizzle-orm/postgres-js'],
  ['src/app/page.tsx', '@/db'],
  ['src/modules/requests/infrastructure/x.ts', '@/db/schema'],
  ['src/shared/adapters/mailer.ts', '@/db'],
  ['src/worker.ts', '@/db/admin'],
  // E0-H3: el adaptador pino y los helpers de entrega
  ['src/shared/adapters/x.ts', 'pino'],
  ['src/shared/adapters/sentry-error-reporter.ts', '@sentry/node'],
  ['src/app/_lib/action.ts', '@/db'],
  ['src/app/_lib/action.ts', '@/shared/adapters/pino-logger'],
  // E1-H2: segunda entrada pública de un módulo, segura para el cliente (ADR-001 §10)
  ['src/app/page.tsx', '@/modules/identity/contracts'],
  ['src/app/(auth)/login/login-form.tsx', '@/modules/identity/contracts'],
  ['src/ui/x.tsx', '@/modules/identity/contracts'],
  ['src/modules/requests/application/x.ts', '@/modules/identity/contracts'],
  ['src/proxy.ts', '@/shared/adapters/supabase-auth-provider'],
  ['src/shared/adapters/spreadsheet-reader.ts', 'read-excel-file/node'],
  ['src/shared/adapters/spreadsheet-reader.ts', 'papaparse'],
  ['src/shared/adapters/spreadsheet-writer.ts', 'write-excel-file/node'],
  ['src/shared/adapters/gcs-file-storage.ts', '@google-cloud/storage'],
  ['src/ui/emails/layout.tsx', 'react-email'],
  ['src/ui/emails/render-email.ts', '@react-email/render'],
  // E5-H3: el worker y su composición sí usan los jobs de sistema
  ['src/composition/reminders.ts', '@/modules/approvals/worker'],
  ['src/composition/reminders.ts', '@/db/admin'],
  ['src/worker-runtime.ts', '@/composition/reminders'],
  ['src/modules/approvals/infrastructure/x.ts', '@/db/system'],
];

describe('regla de imports prohibidos (no-restricted-imports por carpeta)', () => {
  it.each(FORBIDDEN)('falla al violarla: %s no puede importar %s', async (file, specifier) => {
    const messages = await lintImport(file, specifier);
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) {
      expect(message.ruleId).toBe(RULE);
      expect(message.severity).toBe(2);
    }
  });

  it.each(ALLOWED)('permite el import válido: %s puede importar %s', async (file, specifier) => {
    const messages = await lintImport(file, specifier);
    expect(messages).toEqual([]);
  });
});

describe('la configuración real de ESLint aplica la regla de imports prohibidos', () => {
  let realEslint: ESLint;

  beforeAll(() => {
    realEslint = new ESLint({ cwd: ROOT });
  });

  const expectedFor = (file: string) => {
    // Último bloque de importBoundaries que aplica al archivo (mismo criterio que flat config).
    const matching = importBoundaries.filter((block) => {
      const files = (block.files ?? []) as string[];
      const ignores = block.ignores ?? [];
      return (
        files.some((glob) => path.matchesGlob(file, glob)) &&
        !ignores.some((glob) => path.matchesGlob(file, glob))
      );
    });
    const last = matching.at(-1);
    if (!last?.rules) throw new Error(`Ningún bloque de importBoundaries aplica a ${file}`);
    return last.rules[RULE];
  };

  it.each([
    'src/modules/requests/domain/x.ts',
    'src/modules/requests/infrastructure/x.ts',
    'src/app/page.tsx',
    'src/db/client.ts',
    'src/ui/x.tsx',
    'src/shared/context.ts',
  ])(
    'en %s la regla es la generada por importBoundaries (nada posterior la pisa)',
    async (file) => {
      const config = (await realEslint.calculateConfigForFile(path.join(ROOT, file))) as
        Linter.Config | undefined;
      const actual = config?.rules?.[RULE];

      const expected = expectedFor(file) as [string, unknown];
      expect(actual).toBeDefined();
      // ESLint normaliza la severidad 'error' a 2.
      expect(actual).toEqual([2, expected[1]]);
    },
  );
});
