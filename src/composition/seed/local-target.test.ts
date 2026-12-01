import { describe, expect, it } from 'vitest';

import { isLocalTarget, type LocalTargetEnv } from './local-target';

const LOCAL: LocalTargetEnv = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://app_user:app@127.0.0.1:54322/postgres',
  DATABASE_URL_ADMIN: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
};

describe('isLocalTarget', () => {
  it('acepta base y Auth locales', () => {
    expect(isLocalTarget(LOCAL)).toBe(true);
    expect(
      isLocalTarget({
        ...LOCAL,
        DATABASE_URL: 'postgresql://app_user:app@localhost:54322/postgres',
        DATABASE_URL_ADMIN: 'postgresql://postgres:postgres@localhost:54322/postgres',
        NEXT_PUBLIC_SUPABASE_URL: 'http://[::1]:54321',
      }),
    ).toBe(true);
  });

  it('rechaza una base remota', () => {
    expect(
      isLocalTarget({
        ...LOCAL,
        DATABASE_URL_ADMIN: 'postgresql://u:p@db.example.com:5432/postgres',
      }),
    ).toBe(false);
  });

  it('rechaza DATABASE_URL remota aunque la de admin sea local', () => {
    expect(
      isLocalTarget({ ...LOCAL, DATABASE_URL: 'postgresql://u:p@db.example.com:6543/postgres' }),
    ).toBe(false);
  });

  it('rechaza un Auth remoto', () => {
    expect(isLocalTarget({ ...LOCAL, NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co' })).toBe(
      false,
    );
  });

  it('rechaza NODE_ENV=production aunque el host sea local', () => {
    expect(isLocalTarget({ ...LOCAL, NODE_ENV: 'production' })).toBe(false);
  });

  it('rechaza una URL inválida', () => {
    expect(isLocalTarget({ ...LOCAL, DATABASE_URL_ADMIN: 'no-es-url' })).toBe(false);
  });
});
