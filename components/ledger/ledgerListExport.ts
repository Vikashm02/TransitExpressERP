import type { Fill } from "exceljs";
import {
  balanceStatus,
  lastPaymentInfo,
  receivedPercent,
  summarizeBalances,
  type BalanceStatus,
  type PartyBalance,
  type PaymentLevel,
} from "@/lib/ledgerBalances";
import { shortMoney } from "@/lib/shortMoney";

/** What the Ledger's party list shows right now: the file holds the same. */
export interface LedgerListView {
  /** The listed parties with their place in the full list. */
  rows: { row: PartyBalance<{ id: number; name: string }>; rank: number }[];
  /** "All", "To receive"... */
  filterLabel: string;
  /** Totals at the top of the page: always of every party. */
  summary: ReturnType<typeof summarizeBalances>;
  partyCount: number;
}

export const STATUS_LABEL: Record<BalanceStatus, string> = {
  due: "To receive",
  settled: "No balance",
  extra: "Extra paid",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-05" -> "05 Dec 2026" */
export function dayText(date: string): string {
  const [year, month, day] = date.split("-");
  return `${day} ${MONTHS[Number(month) - 1]} ${year}`;
}

/** The follow-up line of a party: when it last paid, how long ago, how much. */
export function lastPaymentLine(
  row: PartyBalance<unknown>,
  today: string
): { title: string; detail: string; level: PaymentLevel } | null {
  const info = lastPaymentInfo(row, today);
  if (!info) return null;
  if (info.days === null) {
    return { title: "No payment yet", detail: info.ago ? `First bill ${info.ago}` : "", level: info.level };
  }
  return {
    title: `Last payment ${info.ago || dayText(row.lastPaymentDate)}`,
    detail: [info.ago && dayText(row.lastPaymentDate), shortMoney(row.lastPaymentAmount)].filter(Boolean).join(" · "),
    level: info.level,
  };
}

export function ledgerListFileName(filterLabel: string, today: string, extension: "pdf" | "xlsx"): string {
  const name = filterLabel === "All" ? "All-Parties" : filterLabel.replace(/\s+/g, "-");
  return `Ledger-${name}-${today}.${extension}`;
}

/** Splits cards over A4 pages: the first also holds the title and totals. */
export function paginate<T>(items: T[], firstPage: number, otherPages: number): T[][] {
  const pages = [items.slice(0, firstPage)];
  for (let start = firstPage; start < items.length; start += otherPages) pages.push(items.slice(start, start + otherPages));
  return pages;
}

/** Indian comma grouping (12,34,567.00) whatever the computer's own setting. */
export function rupeeFormat(value: number): string {
  const size = Math.abs(value);
  return size >= 1_00_00_000 ? '"₹"##\\,##\\,##\\,##0.00' : size >= 1_00_000 ? '"₹"##\\,##\\,##0.00' : '"₹"##,##0.00';
}

const COLUMNS = 11;
const solid = (argb: string): Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const STATUS_COLOR: Record<BalanceStatus, { text: string; fill: string }> = {
  due: { text: "FF9F1239", fill: "FFFFE4E6" },
  settled: { text: "FF475569", fill: "FFF1F5F9" },
  extra: { text: "FF065F46", fill: "FFD1FAE5" },
};

const LEVEL_COLOR: Record<PaymentLevel, { text: string; fill: string } | null> = {
  late: { text: "FF9F1239", fill: "FFFFE4E6" },
  slow: { text: "FF92400E", fill: "FFFEF3C7" },
  recent: { text: "FF065F46", fill: "FFD1FAE5" },
  none: null,
};

/** The list as a real spreadsheet: exact amounts that can be sorted and added. */
export async function buildLedgerListWorkbook(view: LedgerListView, companyName: string, today: string): Promise<ArrayBuffer> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = companyName || "Ledger";
  const sheet = workbook.addWorksheet("Ledger", {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  sheet.columns = [7, 52, 20, 20, 20, 14, 13, 18, 20, 15, 15].map((width) => ({ width }));

  const money = (cell: import("exceljs").Cell, value: number) => {
    cell.value = value;
    cell.numFmt = rupeeFormat(value);
    cell.alignment = { horizontal: "right", vertical: "middle" };
  };

  const date = (cell: import("exceljs").Cell, value: string) => {
    // exceljs writes dates in UTC: this keeps the same day everywhere.
    cell.value = new Date(`${value}T00:00:00Z`);
    cell.numFmt = "dd mmm yyyy";
  };

  sheet.mergeCells("A1:K1");
  sheet.mergeCells("A2:K2");
  sheet.getCell("A1").value = companyName ? `${companyName} - Ledger` : "Ledger";
  sheet.getCell("A1").font = { bold: true, size: 16, color: { argb: "FFFFFFFF" } };
  sheet.getCell("A2").value = `As on ${dayText(today)}  |  Showing: ${view.filterLabel} (${view.rows.length} of ${view.partyCount} parties)`;
  sheet.getCell("A2").font = { color: { argb: "FFE0F2FE" } };
  for (const address of ["A1", "A2"]) {
    sheet.getCell(address).fill = solid("FF14406B");
    sheet.getCell(address).alignment = { vertical: "middle", indent: 1 };
  }
  sheet.getRow(1).height = 28;
  sheet.getRow(2).height = 20;

  const totals: [string, number][] = [
    [`Total to receive (from ${view.summary.counts.due} parties)`, view.summary.toReceive],
    ["Total billed (all parties)", view.summary.billed],
    ["Total received (all parties)", view.summary.received],
  ];
  totals.forEach(([label, value], index) => {
    const row = sheet.getRow(4 + index);
    row.getCell(2).value = label;
    money(row.getCell(3), value);
    row.getCell(2).font = row.getCell(3).font = { bold: index === 0 };
  });

  const headerRow = 8;
  const header = sheet.getRow(headerRow);
  ["No.", "Billing Party", "Total Billed", "Total Received", "Balance (minus = extra paid)", "Status", "Received %", "Last Payment On", "Last Payment Amount", "Days Since Payment", "Last Entry"].forEach((label, index) => {
    const cell = header.getCell(index + 1);
    cell.value = label;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = solid("FF1B578F");
    cell.alignment = { horizontal: index === 1 ? "left" : "center", vertical: "middle", wrapText: true };
  });
  header.height = 32;

  view.rows.forEach(({ row, rank }, index) => {
    const line = sheet.getRow(headerRow + 1 + index);
    const status = balanceStatus(row.balance);
    line.getCell(1).value = rank;
    line.getCell(2).value = row.party.name;
    money(line.getCell(3), row.billed);
    money(line.getCell(4), row.received);
    money(line.getCell(5), row.balance);
    line.getCell(5).font = { bold: true, color: { argb: STATUS_COLOR[status].text } };
    line.getCell(6).value = STATUS_LABEL[status];
    line.getCell(6).fill = solid(STATUS_COLOR[status].fill);
    line.getCell(6).font = { bold: true, color: { argb: STATUS_COLOR[status].text } };
    line.getCell(7).value = row.billed > 0 ? receivedPercent(row) / 100 : null;
    line.getCell(7).numFmt = "0%";
    const payment = lastPaymentInfo(row, today);
    const paymentColor = payment && LEVEL_COLOR[payment.level];
    if (row.lastPaymentDate) {
      date(line.getCell(8), row.lastPaymentDate);
      money(line.getCell(9), row.lastPaymentAmount);
      line.getCell(10).value = payment?.days ?? null;
    } else if (payment) {
      line.getCell(8).value = "No payment yet";
    }
    if (paymentColor) {
      const cell = line.getCell(row.lastPaymentDate ? 10 : 8);
      cell.fill = solid(paymentColor.fill);
      cell.font = { bold: true, color: { argb: paymentColor.text } };
    }
    if (row.lastDate) date(line.getCell(11), row.lastDate);
    for (const column of [1, 6, 7, 8, 10, 11]) line.getCell(column).alignment = { horizontal: "center", vertical: "middle" };
    line.getCell(2).alignment = { vertical: "middle", wrapText: true };
    for (let column = 1; column <= COLUMNS; column += 1) {
      if (index % 2 === 1 && !line.getCell(column).fill) line.getCell(column).fill = solid("FFF6F9FC");
      line.getCell(column).border = { bottom: { style: "thin", color: { argb: "FFD9E2EC" } } };
    }
  });

  const lastRow = headerRow + view.rows.length;
  const total = sheet.getRow(lastRow + 1);
  total.getCell(2).value = view.filterLabel === "All" ? "Total of all parties" : `Total of these ${view.rows.length} parties`;
  (["billed", "received", "balance"] as const).forEach((key, index) => {
    const column = "CDE"[index];
    const result = Math.round(view.rows.reduce((sum, { row }) => sum + row[key], 0) * 100) / 100;
    money(total.getCell(3 + index), result);
    if (view.rows.length > 0) {
      total.getCell(3 + index).value = { formula: `SUM(${column}${headerRow + 1}:${column}${lastRow})`, result };
    }
  });
  for (let column = 1; column <= COLUMNS; column += 1) {
    total.getCell(column).font = { bold: true };
    total.getCell(column).fill = solid("FFE0ECF7");
    total.getCell(column).border = { top: { style: "medium", color: { argb: "FF1B578F" } } };
  }

  // Without a font name, some apps fall back to a serif font.
  sheet.eachRow((row) => row.eachCell((cell) => { cell.font = { size: 11, ...cell.font, name: "Arial" }; }));

  sheet.views = [{ state: "frozen", ySplit: headerRow, showGridLines: false }];
  sheet.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: Math.max(lastRow, headerRow), column: COLUMNS } };
  sheet.pageSetup.printTitlesRow = `${headerRow}:${headerRow}`;

  return (await workbook.xlsx.writeBuffer()) as ArrayBuffer;
}
