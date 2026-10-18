// «39 / 105 МБ» (ВЗ.1): done and total in the unit of the total. Pure (test/logic-ui.mjs); text.ts
// bytesPair formats the numbers for the language.

export const BYTE_UNITS = { ru: ["Б", "КБ", "МБ", "ГБ"], other: ["B", "KB", "MB", "GB"] } as const;

/** Done and total scaled to the unit of the total (index into BYTE_UNITS), with the digits to show. */
export function bytesScale(done: number, total: number): { done: number; total: number; unit: number; digits: number } {
  let unit = 0;
  let t = Math.max(0, total);
  while (t >= 1024 && unit < BYTE_UNITS.other.length - 1) {
    t /= 1024;
    unit++;
  }
  const k = Math.pow(1024, unit);
  return { done: Math.min(Math.max(0, done), Math.max(0, total)) / k, total: Math.max(0, total) / k, unit, digits: t < 10 && unit > 0 ? 1 : 0 };
}
