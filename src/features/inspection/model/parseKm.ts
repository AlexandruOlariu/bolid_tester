/** The dashboard km the user typed (plan 37), as a whole number of km. Spaces, dots and commas are
 *  read as thousands separators (`224.680`, `224 680`, `224,680` → 224680); anything else that is
 *  not digits, an empty field or 0 counts as not entered (null) — never NaN. */
export function parseKm(text: string): number | null {
  const digits = text.replace(/[\s.,]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  const km = Number(digits);
  return Number.isSafeInteger(km) && km > 0 ? km : null;
}
