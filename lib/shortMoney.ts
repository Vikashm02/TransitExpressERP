const LAKH = 1_00_000;
const CRORE = 1_00_00_000;

/** 1,23,456.00 — every rupee and paisa, Indian grouping. */
export function fullMoney(value: number): string {
  return `₹ ${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Big totals in words people say: 2,71,00,161.63 → "₹ 2.71 Cr",
 * 95,00,000 → "₹ 95 Lakhs". Below one lakh the full amount is shown.
 * Display only: never use it for calculations, exports, prints or bills.
 */
export function shortMoney(value: number): string {
  const size = Math.abs(value);
  if (size < LAKH) return fullMoney(value);
  // 99,99,900 rounds to 100 lakh, which people call 1 crore.
  const inCrore = Math.round((size / LAKH) * 100) / 100 >= 100;
  const short = (size / (inCrore ? CRORE : LAKH)).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  return `₹ ${value < 0 ? "-" : ""}${short} ${inCrore ? "Cr" : short === "1" ? "Lakh" : "Lakhs"}`;
}
