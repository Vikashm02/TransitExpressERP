/**
 * Pure helpers for the Tax Invoice print (BillPrint.tsx). Only groups and
 * formats values already stored on the bill lines — no new calculation.
 */

/** Printed before the stored bill number (print only; the saved number is unchanged). */
export const BILL_NUMBER_PRINT_PREFIX = "TEL/";

export function printedBillNumber(billNumber: string): string {
  const value = (billNumber ?? "").trim();
  if (!value) return "";
  return value.toUpperCase().startsWith(BILL_NUMBER_PRINT_PREFIX) ? value : `${BILL_NUMBER_PRINT_PREFIX}${value}`;
}

/** "65770/-" for whole rupees, "65770.50/-" otherwise. */
export function rupees(value: number): string {
  const n = Number(value) || 0;
  return `${Number.isInteger(n) ? String(n) : n.toFixed(2)}/-`;
}

/** Rate as printed: "1000" for whole numbers, "1250.50" otherwise. */
export function plainNumber(value: number): string {
  const n = Number(value) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

export interface SummaryLineInput {
  from: string;
  to: string;
  consignor: string;
  weight: number;
  rate: number;
  freight: number;
}

export interface SummaryRow {
  from: string;
  to: string;
  consignor: string;
  rate: number;
  weight: number;
  freight: number;
  lrCount: number;
}

const key = (value: string) => (value ?? "").trim().toUpperCase();

/** One row per same From + Destination + Consignor + Rate, in first-seen order. */
export function groupBillLines(lines: SummaryLineInput[]): SummaryRow[] {
  const rows = new Map<string, SummaryRow>();
  for (const line of lines) {
    const id = [key(line.from), key(line.to), key(line.consignor), Number(line.rate) || 0].join("|");
    const row = rows.get(id);
    if (row) {
      row.weight += Number(line.weight) || 0;
      row.freight += Number(line.freight) || 0;
      row.lrCount += 1;
    } else {
      rows.set(id, {
        from: line.from ?? "",
        to: line.to ?? "",
        consignor: line.consignor ?? "",
        rate: Number(line.rate) || 0,
        weight: Number(line.weight) || 0,
        freight: Number(line.freight) || 0,
        lrCount: 1,
      });
    }
  }
  // Sums of 2-decimal values: round away float noise (e.g. 65.77000000001).
  return [...rows.values()].map((row) => ({
    ...row,
    weight: Math.round(row.weight * 1000) / 1000,
    freight: Math.round(row.freight * 100) / 100,
  }));
}

/* ==========================================================
   BILL FORMATS (print layout only; the saved bill never changes).
   Taken from the bills issued by hand: one letterhead, four tables.
========================================================== */

export type BillFormat = "summary" | "list-consignor" | "list-consignee" | "list-both";

export const BILL_FORMATS: { value: BillFormat; label: string; hint: string }[] = [
  { value: "summary", label: "Summary + LR details page", hint: "ACC Chanda, Ambuja Maratha" },
  { value: "list-consignor", label: "LR list with Consignor", hint: "ACC Wadi / Jamul, Ambuja Bhatapara, Shree, J K, Orient" },
  { value: "list-consignee", label: "LR list with Consignee", hint: "Zigma, Enviro Enablers" },
  { value: "list-both", label: "LR list with Consignor + Consignee", hint: "RE Sustainability (Ramky, RESISPL)" },
];

/** The print always writes "M/S : " itself; master names often start with it too. */
export function partyPrintName(name: string): string {
  return (name ?? "").trim().replace(/^M\s*\/\s*S\b[\s.:-]*/i, "");
}

const firstTwoWords = (name: string) =>
  partyPrintName(name).toUpperCase().replace(/[^A-Z0-9 ]/g, " ").trim().split(/\s+/).slice(0, 2).join(" ");

/**
 * The format this party normally gets. Apart from the named parties, the
 * single name column shows the other side: the sender when the party being
 * billed is the receiver (cement plants), otherwise the receiver.
 */
export function defaultBillFormat(partyName: string, lines: { consignee: string }[]): BillFormat {
  const name = (partyName ?? "").toUpperCase();
  if (/\bACC\b.*CHANDA\b|AMBUJA.*MARATHA/.test(name)) return "summary";
  if (/RE SUSTAINABILITY|RAMKY|SUSBDE|RESISPL/.test(name)) return "list-both";
  const party = firstTwoWords(partyName);
  const received = lines.filter((line) => party !== "" && firstTwoWords(line.consignee) === party).length;
  return received * 2 > lines.length ? "list-consignor" : "list-consignee";
}

/** Parties whose bills carry our bank details. */
export function defaultShowBank(partyName: string): boolean {
  return /ZIGMA|SHREE CEMENT/i.test(partyName ?? "");
}

/**
 * Rate column heading, read from the billed amounts themselves: freight =
 * weight x rate is per MT, freight = rate is per trip, a mix is just "RATE".
 */
export function rateHeading(lines: { weight: number; rate: number; freight: number }[]): string {
  const kinds = new Set<string>();
  for (const { weight, rate, freight } of lines) {
    if (!rate) continue;
    if (Math.abs(weight * rate - freight) < 1) kinds.add("RATE PER MT");
    else if (Math.abs(rate - freight) < 1) kinds.add("RATE PER TRIP");
    else kinds.add("RATE");
  }
  if (kinds.size === 0) return "RATE PER MT";
  return kinds.size === 1 ? [...kinds][0] : "RATE";
}

/** Weight column heading: says which weight was billed, when the bill recorded it. */
export function weightHeading(basis: "loading" | "unloading" | null | undefined): string {
  if (basis === "loading") return "LOADING WEIGHT";
  if (basis === "unloading") return "UNLOADING WEIGHT";
  return "WEIGHT";
}

/** One printed row per extra charge: "LR 01234: Detention at Kodla, 3 days". */
export function chargeRowText(description: string, lrNumber: string | undefined): string {
  const lr = (lrNumber ?? "").replace(/^LR[\s-]*(?=\d)/i, "").trim();
  return lr ? `LR ${lr}: ${description}` : description;
}

/** "30.03", or "33.515" when the third decimal is needed. */
export function weightText(value: number): string {
  const n = Math.round((Number(value) || 0) * 1000) / 1000;
  return Math.round(n * 1000) % 10 === 0 ? n.toFixed(2) : n.toFixed(3);
}

/**
 * Where to cut a tall bill image into PDF pages: [start, end] pairs. Cuts
 * fall on the top of the first block (row, totals, signature...) that would
 * be sliced. Pages after the first leave `margin` free at the top. A tail
 * with no block in it (the sheet's empty bottom padding) gets no page.
 */
export function pageBreaks(
  height: number,
  pageHeight: number,
  margin: number,
  blocks: { top: number; bottom: number }[]
): [number, number][] {
  const contentEnd = Math.min(height, blocks.length ? Math.max(...blocks.map((b) => b.bottom)) + 2 : height);
  const pages: [number, number][] = [];
  let start = 0;
  while (start < height - 1) {
    const room = start === 0 ? pageHeight : pageHeight - margin * 2;
    let end = Math.min(start + room, height);
    if (end < height) {
      if (contentEnd > end) {
        const cut = blocks.filter((b) => b.top < end && b.bottom > end && b.top > start + 1).map((b) => b.top);
        if (cut.length) end = Math.floor(Math.min(...cut));
      }
    }
    pages.push([start, end]);
    if (end >= contentEnd) break;
    start = end;
  }
  return pages;
}
