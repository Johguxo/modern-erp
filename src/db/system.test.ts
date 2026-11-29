// E5-H3 · withSystemTenant (ADR-011): fija solo `app.tenant_id` con parámetro, nunca interpolado.
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { systemSettingsQuery } from './system';

const dialect = new PgDialect();
const TENANT = '11111111-1111-4111-8111-111111111111';
const INJECTION = "x' or 1=1 --";

describe('withSystemTenant fija solo app.tenant_id', () => {
  it('systemSettingsQuery usa set_config local con parámetro $1 y sin app.user_id', () => {
    const query = dialect.sqlToQuery(systemSettingsQuery({ tenantId: TENANT }));

    expect(query.sql).toBe("select set_config('app.tenant_id', $1, true)");
    expect(query.params).toEqual([TENANT]);
  });

  it('rechaza un tenantId que no es UUID', () => {
    expect(() => systemSettingsQuery({ tenantId: INJECTION })).toThrow(/tenantId/);
  });
});
