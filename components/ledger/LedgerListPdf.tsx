import type { CSSProperties } from "react";

import { balanceStatus, receivedPercent, type BalanceStatus, type PaymentLevel } from "@/lib/ledgerBalances";
import { partyHexColor, partyInitials } from "@/lib/partyAvatar";
import { fullMoney, shortMoney } from "@/lib/shortMoney";
import { STATUS_LABEL, dayText, lastPaymentLine, paginate, type LedgerListView } from "./ledgerListExport";

/**
 * The Ledger's party list as A4 pages for the PDF: the look of
 * LedgerPartyList.tsx (light colours), plus the exact balance in small text.
 *
 * Plain inline styles with hex colours on purpose: html2canvas cannot read
 * Tailwind's oklch() colours. Cards have a fixed height, so a page never cuts
 * one in half.
 */
const STATUS_HEX: Record<BalanceStatus, { amount: string; badge: CSSProperties }> = {
  due: { amount: "#be123c", badge: { background: "#ffe4e6", color: "#9f1239" } },
  settled: { amount: "#64748b", badge: { background: "#f1f5f9", color: "#475569" } },
  extra: { amount: "#047857", badge: { background: "#d1fae5", color: "#065f46" } },
};

const PAGE: CSSProperties = {
  position: "relative",
  width: 794,
  height: 1123,
  boxSizing: "border-box",
  padding: "32px 36px",
  background: "#f4f7fb",
  color: "#1e293b",
  fontSize: 12,
  lineHeight: "16px",
};
const FIRST_PAGE_CARDS = 9;
const OTHER_PAGE_CARDS = 11;

const LEVEL_HEX: Record<PaymentLevel, CSSProperties> = {
  late: { background: "#ffe4e6", color: "#9f1239" },
  slow: { background: "#fef3c7", color: "#92400e" },
  recent: { background: "#d1fae5", color: "#065f46" },
  none: { background: "#f1f5f9", color: "#475569" },
};

function Card({ row, rank, today }: LedgerListView["rows"][number] & { today: string }) {
  const payment = lastPaymentLine(row, today);
  const status = balanceStatus(row.balance);
  const percent = receivedPercent(row);
  const short = shortMoney(Math.abs(row.balance));
  const exact = fullMoney(Math.abs(row.balance));
  const name = row.party.name.length > 110 ? `${row.party.name.slice(0, 109)}…` : row.party.name;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 14,
        height: 86,
        marginBottom: 9,
        padding: "0 16px",
        boxSizing: "border-box",
        background: "#ffffff",
        border: "1px solid #dbe4ee",
        borderRadius: 12,
      }}
    >
      <div style={{ width: 20, textAlign: "right", color: "#64748b", fontWeight: 600 }}>{rank}</div>
      <div
        style={{
          ...partyHexColor(row.party.id),
          width: 42,
          height: 42,
          flexShrink: 0,
          borderRadius: 11,
          textAlign: "center",
          lineHeight: "42px",
          fontSize: 14,
          fontWeight: 700,
        }}
      >
        {partyInitials(row.party.name)}
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: name.length > 52 ? 12 : 14, lineHeight: "17px", fontWeight: 600 }}>{name}</div>
            {payment ? (
              <div style={{ display: "flex", alignItems: "center", gap: 7, marginTop: 2, fontSize: 10.5, lineHeight: "16px", color: "#475569" }}>
                <span style={{ ...LEVEL_HEX[payment.level], borderRadius: 8, padding: "0 7px", fontWeight: 600 }}>{payment.title}</span>
                <span>{payment.detail}</span>
              </div>
            ) : (
              <div style={{ fontSize: 11, color: "#64748b" }}>No bills yet</div>
            )}
          </div>
          <div style={{ flexShrink: 0, textAlign: "right" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
              <span style={{ ...STATUS_HEX[status].badge, borderRadius: 9, padding: "0 8px", fontSize: 10, lineHeight: "18px", fontWeight: 600 }}>
                {STATUS_LABEL[status]}
              </span>
              <span style={{ fontSize: 17, lineHeight: "20px", fontWeight: 700, color: STATUS_HEX[status].amount }}>
                {short}
              </span>
            </div>
            {short !== exact && <div style={{ fontSize: 10.5, lineHeight: "14px", color: "#64748b" }}>{exact}</div>}
          </div>
        </div>

        {row.billed > 0 && (
          <>
            <div style={{ height: 5, marginTop: 4, borderRadius: 3, background: "#e6ecf3", overflow: "hidden" }}>
              <div style={{ width: `${percent}%`, height: 5, borderRadius: 3, background: "#10b981" }} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 2, fontSize: 10.5, lineHeight: "14px", color: "#64748b" }}>
              <span>Billed {shortMoney(row.billed)} · Last entry {dayText(row.lastDate)}</span>
              <span>Received {shortMoney(row.received)} ({percent}%)</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

interface LedgerListPdfProps {
  view: LedgerListView;
  companyName: string;
  /** "yyyy-MM-dd" */
  today: string;
}

/** Every direct child is one A4 page. */
export default function LedgerListPdf({ view, companyName, today }: LedgerListPdfProps) {
  const asOn = dayText(today);
  const pages = paginate(view.rows, FIRST_PAGE_CARDS, OTHER_PAGE_CARDS);
  const { summary } = view;

  return pages.map((cards, index) => (
    <div key={index} data-pdf-page style={PAGE}>
      {index === 0 && (
        <div
          style={{
            height: 170,
            boxSizing: "border-box",
            marginBottom: 14,
            padding: "18px 24px",
            borderRadius: 16,
            color: "#ffffff",
            backgroundImage: "linear-gradient(120deg, #14406b 0%, #1b578f 55%, #2583c4 100%)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
            <div style={{ fontSize: 17, lineHeight: "22px", fontWeight: 700 }}>{companyName ? `${companyName} · Ledger` : "Ledger"}</div>
            <div style={{ flexShrink: 0, color: "#e0f2fe", lineHeight: "22px" }}>As on {asOn}</div>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginTop: 16 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: "#e0f2fe" }}>TOTAL TO RECEIVE</div>
              <div style={{ fontSize: 30, lineHeight: "38px", fontWeight: 700 }}>{shortMoney(summary.toReceive)}</div>
              <div style={{ color: "#e0f2fe" }}>
                {fullMoney(summary.toReceive)} from {summary.counts.due} of {view.partyCount} parties
              </div>
            </div>
            <div style={{ display: "flex", gap: 32 }}>
              {([["Total billed", summary.billed], ["Total received", summary.received]] as const).map(([label, value]) => (
                <div key={label} style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 11, color: "#e0f2fe" }}>{label}</div>
                  <div style={{ fontSize: 17, lineHeight: "24px", fontWeight: 600 }}>{shortMoney(value)}</div>
                </div>
              ))}
            </div>
          </div>
          <div style={{ marginTop: 10, color: "#e0f2fe" }}>
            Showing: {view.filterLabel} ({view.rows.length} {view.rows.length === 1 ? "party" : "parties"}), highest balance first
          </div>
        </div>
      )}

      {cards.map((card) => <Card key={card.row.party.id} {...card} today={today} />)}

      <div style={{ position: "absolute", left: 36, right: 36, bottom: 16, display: "flex", justifyContent: "space-between", fontSize: 10.5, color: "#64748b" }}>
        <span>{companyName ? `${companyName} · ` : ""}Ledger as on {asOn}</span>
        <span>Page {index + 1} of {pages.length}</span>
      </div>
    </div>
  ));
}
