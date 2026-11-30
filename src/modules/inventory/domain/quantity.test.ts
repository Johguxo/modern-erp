import { describe, expect, it } from 'vitest';

import {
  formatQuantity,
  isValidQuantity,
  isValidSignedQuantity,
  normalizeQuantity,
  parseQuantity,
} from './quantity';

describe('quantity', () => {
  it('acepta hasta 11 enteros y 3 decimales', () => {
    expect(isValidQuantity('0')).toBe(true);
    expect(isValidQuantity('14.5')).toBe(true);
    expect(isValidQuantity('99999999999.999')).toBe(true);
  });

  it('rechaza decimales de más, enteros de más, signo y notación científica', () => {
    for (const raw of ['1.0001', '100000000000', '-1', '1e3', '', '.5', '1,5', ' 1']) {
      expect(isValidQuantity(raw)).toBe(false);
    }
  });

  it('con signo acepta el menos', () => {
    expect(isValidSignedQuantity('-2.5')).toBe(true);
    expect(isValidSignedQuantity('--2')).toBe(false);
  });

  it('normaliza a 3 decimales sin pasar por number', () => {
    expect(normalizeQuantity('14')).toBe('14.000');
    expect(normalizeQuantity('0.1')).toBe('0.100');
    expect(normalizeQuantity('99999999999.999')).toBe('99999999999.999');
    expect(formatQuantity(parseQuantity('-2.5'))).toBe('-2.500');
  });

  it('parse lanza con texto inválido', () => {
    expect(() => parseQuantity('abc')).toThrow(RangeError);
  });

  it('suma decimales sin error de coma flotante', () => {
    expect(formatQuantity(parseQuantity('0.1').plus(parseQuantity('0.2')))).toBe('0.300');
  });
});
