// E5-H2 · Primera defensa: contactos, canales de aviso y marca de identity filtran por tenantId por
// sí solos. Se crean con getDbAdmin() (rol dueño, sin RLS): si se quita un eq(tenantId), estas
// pruebas fallan porque ya no hay RLS que tape el error.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDatabases, getDbAdmin } from '@/db/admin';
import { tenantSettings } from '@/db/schema';
import {
  createDrizzleContactDirectory,
  createDrizzleNotificationChannels,
} from '@/modules/identity/infrastructure/drizzle-contacts';
import { createDrizzleTenantDirectory } from '@/modules/identity/infrastructure/drizzle-tenant-store';
import { CapturingLogger } from '@tests/support/fakes/capturing-logger';

import { createIdentityFixtures } from '../helpers/identity-fixtures';

const fx = createIdentityFixtures();
const LOGO_KEY = 'brand/logo-6f8d0a52-0000-4000-8000-000000000001.png';
const logoUrlOf = (tenantId: string, key: string) => `https://public.test/${tenantId}/${key}`;

let A = '';
let B = '';
let adminA = '';
let adminB = '';
let requesterB = '';
let inactiveA = '';

const contacts = () => createDrizzleContactDirectory(getDbAdmin());

beforeAll(async () => {
  A = (await fx.tenant({ name: 'Empresa A' })).id;
  B = (await fx.tenant({ name: 'Empresa B' })).id;
  await fx.settings(A);
  await fx.settings(B);

  adminA = (await fx.user()).id;
  await fx.membership(A, adminA, { roles: ['admin'] });
  adminB = (await fx.user()).id;
  await fx.membership(B, adminB, { roles: ['admin'] });
  requesterB = (await fx.user()).id;
  await fx.membership(B, requesterB, { roles: ['requester'] });
  // Admin de A con el usuario desactivado: no recibe avisos aunque su membresía siga activa.
  inactiveA = (await fx.user({ status: 'disabled' })).id;
  await fx.membership(A, inactiveA, { roles: ['admin'] });

  const db = getDbAdmin();
  await db
    .update(tenantSettings)
    .set({ notificationChannels: ['email'] })
    .where(eq(tenantSettings.tenantId, A));
  await db
    .update(tenantSettings)
    .set({
      notificationChannels: ['whatsapp'],
      brand: { displayName: 'Marca B', primaryColor: '#0F766E', logoPath: LOGO_KEY },
    })
    .where(eq(tenantSettings.tenantId, B));
});

afterAll(async () => {
  await fx.cleanup();
  await closeDatabases();
});

describe('contactos de aviso: filtran por tenantId sin RLS', () => {
  it('contactsOf con el tenant de A no devuelve a un usuario de B', async () => {
    expect(await contacts().contactsOf(A, [adminB, requesterB])).toEqual([]);
    expect((await contacts().contactsOf(B, [adminB])).map((c) => c.userId)).toEqual([adminB]);
  });

  it('contactsWithPermission con el tenant de A no incluye a los admins de B', async () => {
    const holders = await contacts().contactsWithPermission(A, 'approval_policies.manage');
    expect(holders.map((c) => c.userId)).toEqual([adminA]);
  });

  it('un usuario inactivo no es contacto, ni por id ni por permiso', async () => {
    expect(await contacts().contactsOf(A, [inactiveA])).toEqual([]);
    const holders = await contacts().contactsWithPermission(A, 'approval_policies.manage');
    expect(holders.map((c) => c.userId)).not.toContain(inactiveA);
  });
});

describe('canales de aviso: filtran por tenantId sin RLS', () => {
  it('cada tenant lee solo sus canales', async () => {
    const channels = createDrizzleNotificationChannels(getDbAdmin(), new CapturingLogger());
    expect(await channels(A)).toEqual(['email']);
    expect(await channels(B)).toEqual(['whatsapp']);
  });
});

describe('marca del correo (tenantBrand): filtra por tenantId sin RLS', () => {
  it('con el tenant de A no sale la marca ni el logo de B', async () => {
    const tenants = createDrizzleTenantDirectory(getDbAdmin(), logoUrlOf);
    expect(await tenants.tenantBrand(A)).toEqual({
      displayName: 'Empresa A',
      primaryColor: null,
      logoUrl: null,
    });
  });

  it('con un logo guardado devuelve nombre visible, color y una URL absoluta', async () => {
    const tenants = createDrizzleTenantDirectory(getDbAdmin(), logoUrlOf);
    const brand = await tenants.tenantBrand(B);
    expect(brand).toEqual({
      displayName: 'Marca B',
      primaryColor: '#0F766E',
      logoUrl: `https://public.test/${B}/${LOGO_KEY}`,
    });
    expect(new URL(brand.logoUrl ?? '').protocol).toBe('https:');
  });
});
