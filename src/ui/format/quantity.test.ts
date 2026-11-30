// E6-H1 · formatQuantity (formato es-PE): cantidades como string decimal, sin perder precisión.
import { describe, expect, it } from 'vitest';

import { formatQuantity, isNegativeQuantity } from './quantity';

describe('formatQuantity (formato es-PE)', () => {
  it('quita los ceros sobrantes y separa miles con coma', () => {
    expect(formatQuantity('14.000')).toBe('14');
    expect(formatQuantity('1234.500')).toBe('1,234.5');
    expect(formatQuantity('0.125')).toBe('0.125');
    expect(formatQuantity('0.000')).toBe('0');
  });

  it('muestra los negativos con el signo delante', () => {
    expect(formatQuantity('-2.500')).toBe('-2.5');
  });

  it('conserva la precisión de cantidades grandes', () => {
    expect(formatQuantity('99999999999.999')).toBe('99,999,999,999.999');
  });

  it('lanza si no es un decimal', () => {
    expect(() => formatQuantity('abc')).toThrow();
    expect(() => formatQuantity('1e3')).toThrow();
  });
});

describe('isNegativeQuantity', () => {
  it('solo los menores que cero', () => {
    expect(isNegativeQuantity('-0.001')).toBe(true);
    expect(isNegativeQuantity('-2.500')).toBe(true);
    expect(isNegativeQuantity('0.000')).toBe(false);
    expect(isNegativeQuantity('-0.000')).toBe(false);
    expect(isNegativeQuantity('5')).toBe(false);
  });
});
