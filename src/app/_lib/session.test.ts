// requirePageAccess: sesión + permiso de ROUTE_ACCESS; sin ninguno → notFound().
import { makeCtx } from '@tests/support/ctx';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Ctx } from '@/shared/context';
import type { Permission } from '@/shared/permissions';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  resolveTenantSession: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  }),
}));

vi.mock('react', () => ({ cache: <T>(fn: T): T => fn }));
vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve({ get: () => ({ value: 'cookie' }) }),
  headers: () => Promise.resolve({ get: () => null }),
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound, redirect: mocks.redirect }));
vi.mock('@/env', () => ({ getEnv: () => ({ SESSION_SECRET: 'secret' }) }));
vi.mock('@/modules/identity', () => ({
  createSessionServices: () => ({}),
  resolveEntry: vi.fn(),
  resolveTenantSession: mocks.resolveTenantSession,
}));
vi.mock('./auth', () => ({
  getAuthProvider: () => Promise.resolve({ getSession: mocks.getSession }),
}));
vi.mock('./active-tenant', () => ({
  ACTIVE_TENANT_COOKIE: 'active_tenant',
  verifyActiveTenant: () => 'tenant-1',
}));

import { requirePageAccess } from './session';

function signIn(permissions: Permission[]): Ctx {
  const ctx = makeCtx({ permissions });
  mocks.getSession.mockResolvedValue({ authUserId: 'auth-1', email: 'a@b.pe' });
  mocks.resolveTenantSession.mockResolvedValue(ctx);
  return ctx;
}

describe('requirePageAccess', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('con el permiso de la ruta devuelve ctx y email', async () => {
    const ctx = signIn(['catalog.manage']);
    await expect(requirePageAccess('/configuracion/productos')).resolves.toEqual({
      ctx,
      email: 'a@b.pe',
    });
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it('basta con uno de los permisos de la lista', async () => {
    signIn(['requests.read_all']);
    await expect(requirePageAccess('/solicitudes/[id]')).resolves.toBeDefined();
  });

  it('sin ninguno de los permisos llama a notFound()', async () => {
    signIn(['requests.create']);
    await expect(requirePageAccess('/configuracion/productos')).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.notFound).toHaveBeenCalledOnce();
  });

  it('sin sesión redirige a /login antes de revisar permisos', async () => {
    mocks.getSession.mockResolvedValue(null);
    await expect(requirePageAccess('/configuracion/productos')).rejects.toThrow(
      'NEXT_REDIRECT:/login',
    );
    expect(mocks.notFound).not.toHaveBeenCalled();
  });
});
