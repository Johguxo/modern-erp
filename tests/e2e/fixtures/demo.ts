// E7-H2 · Fixture de la demo sembrada (`pnpm db:seed`): las cuentas de src/composition/seed/demo-data.ts
// con la contraseña SEED_DEFAULT_PASSWORD, y una lectura (solo SELECT, conexión dueño local) de lo
// que el seed dejó en la base. Ningún E2E escribe en los tenants del seed: si lo hiciera, el seed
// vería una demo a medias. Si falta la demo, falla con un mensaje claro.
import postgres from 'postgres';

import {
  EMPRESA_PRUEBA,
  EMPRESA_PRUEBA_SLUG,
  GENRENT_DEMO,
  GENRENT_SLUG,
} from '../../../src/composition/seed/demo-data';

import { assertLocal } from './auth';

const MISSING_DEMO = 'Falta la demo: corre `pnpm db:seed` (docs/setup/arranque.md).';

export interface DemoAccount {
  readonly email: string;
  readonly password: string;
}

export interface DemoRequest {
  readonly id: string;
  readonly number: string;
}

export interface Demo {
  readonly genrentTenantId: string;
  readonly pruebaTenantId: string;
  /** Los SOF de la demo de Genrent (SOF-0139…): sin los CARGA-* de `--load`. */
  readonly genrentRequests: readonly DemoRequest[];
  /** El SOF-0001 de Empresa prueba. */
  readonly pruebaRequest: DemoRequest;
  readonly genrentProductCodes: readonly string[];
  readonly genrentUserEmails: readonly string[];
}

function password(): string {
  const value = process.env.SEED_DEFAULT_PASSWORD;
  if (!value) throw new Error(MISSING_DEMO);
  return value;
}

function account(email: string): DemoAccount {
  return { email, password: password() };
}

/** Cuenta de Genrent (demo) por la clave de `demo-data.ts` (`ana`, `carlos`, …). */
export function genrentAccount(key: string): DemoAccount {
  const user = GENRENT_DEMO.users.find((candidate) => candidate.key === key);
  if (!user) throw new Error(`No hay usuario ${key} en la demo de Genrent.`);
  return account(user.email);
}

/** Cuenta de Empresa prueba por la clave de `demo-data.ts` (`admin`, `solicitante`). */
export function pruebaAccount(key: string): DemoAccount {
  const user = EMPRESA_PRUEBA.users.find((candidate) => candidate.key === key);
  if (!user) throw new Error(`No hay usuario ${key} en Empresa prueba.`);
  return account(user.email);
}

/** Lee lo sembrado. Falla con «Falta la demo…» si no hay seed o falta SEED_DEFAULT_PASSWORD. */
export async function loadDemo(): Promise<Demo> {
  password();
  const sql = postgres(assertLocal('DATABASE_URL_ADMIN'), { max: 1, onnotice: () => undefined });
  try {
    const tenants = await sql<{ id: string; slug: string }[]>`
      select id, slug from tenants where slug in ${sql([GENRENT_SLUG, EMPRESA_PRUEBA_SLUG])}`;
    const genrent = tenants.find((row) => row.slug === GENRENT_SLUG);
    const prueba = tenants.find((row) => row.slug === EMPRESA_PRUEBA_SLUG);
    if (!genrent || !prueba) throw new Error(MISSING_DEMO);

    // Solo SOF numerados: el seed no crea borradores (sin número) en Genrent.
    const genrentRequests = await sql<DemoRequest[]>`
      select id, number from requests
      where tenant_id = ${genrent.id} and number like 'SOF-%' order by number`;
    const [pruebaRequest] = await sql<DemoRequest[]>`
      select id, number from requests
      where tenant_id = ${prueba.id} and number = 'SOF-0001'`;
    if (genrentRequests.length === 0 || !pruebaRequest) throw new Error(MISSING_DEMO);

    const products = await sql<{ code: string }[]>`
      select code from products where tenant_id = ${genrent.id} order by code`;
    const users = await sql<{ email: string }[]>`
      select u.email from users u
      join memberships m on m.user_id = u.id
      where m.tenant_id = ${genrent.id} order by u.email`;

    return {
      genrentTenantId: genrent.id,
      pruebaTenantId: prueba.id,
      genrentRequests,
      pruebaRequest,
      genrentProductCodes: products.map((row) => row.code),
      genrentUserEmails: users.map((row) => row.email),
    };
  } finally {
    await sql.end();
  }
}

/** El SOF de Genrent con ese número (por ejemplo `SOF-0142`). */
export function genrentRequest(demo: Demo, number: string): DemoRequest {
  const found = demo.genrentRequests.find((row) => row.number === number);
  if (!found) throw new Error(MISSING_DEMO);
  return found;
}
