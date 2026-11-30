// Formato de cantidades de stock en es-PE. Recibe la cantidad como string decimal (ADR-005: las
// cantidades viajan como string) y la formatea con Intl sin pasar por `number`, así no pierde
// precisión. Muestra hasta 3 decimales y quita los ceros sobrantes («14.000» da «14»).
const DECIMAL = /^-?\d+(\.\d+)?$/;

const formatter = new Intl.NumberFormat('es-PE', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 3,
});

export function formatQuantity(quantity: string): string {
  if (!DECIMAL.test(quantity)) {
    // Error de programación: el servidor siempre manda un decimal válido.
    throw new Error('formatQuantity expects a decimal string');
  }
  // Intl.NumberFormat v3 (ES2023) formatea strings decimales con precisión exacta.
  return formatter.format(quantity as `${number}`);
}

/** ¿La cantidad es negativa? Sin pasar por number. */
export function isNegativeQuantity(quantity: string): boolean {
  return quantity.startsWith('-') && /[1-9]/.test(quantity);
}
