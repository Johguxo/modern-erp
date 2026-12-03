// /auth/continuar redirige con APP_URL: detrás del proxy de Railway, request.url trae el host
// interno del contenedor (localhost:8080) y el navegador terminaba en una dirección inalcanzable.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSession = vi.fn<() => Promise<{ authUserId: string } | null>>();
const signOut = vi.fn<() => Promise<void>>();
const resolveEntry = vi.fn();
const cookieStore = { set: vi.fn(), delete: vi.fn() };

vi.mock('next/headers', () => ({ cookies: () => Promise.resolve(cookieStore) }));
vi.mock('../../_lib/auth', () => ({
  getAuthProvider: () => Promise.resolve({ getSession, signOut }),
}));
vi.mock('@/modules/identity', () => ({
  createSessionServices: () => ({}),
  resolveEntry: (...args: unknown[]) => resolveEntry(...args) as unknown,
}));
vi.mock('@/env', () => ({
  getEnv: () => ({
    APP_URL: 'https://app.example.com',
    SESSION_SECRET: 'x'.repeat(32),
  }),
}));

const { GET } = await import('./route');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /auth/continuar', () => {
  it('sin sesión vuelve a /login en el host público', async () => {
    getSession.mockResolvedValue(null);

    const response = await GET();

    expect(response.headers.get('location')).toBe('https://app.example.com/login');
  });

  it.each([
    [{ kind: 'platform' }, '/admin'],
    [{ kind: 'choose' }, '/elegir-empresa'],
    [{ kind: 'tenant', tenantId: 't-1' }, '/bandeja'],
    [{ kind: 'no_access' }, '/login?error=sin-acceso'],
  ])('decisión %o lleva a %s en el host público', async (decision, path) => {
    getSession.mockResolvedValue({ authUserId: 'u-1' });
    resolveEntry.mockResolvedValue({ decision });

    const response = await GET();

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`https://app.example.com${path}`);
  });
});
