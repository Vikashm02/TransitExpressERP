"use client";

import { useEffect, useMemo, useState } from "react";
import { Share2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getPaymentHistory, type PaymentReceipt } from "@/components/services/lorryExpense.service";
import { getUserFacingError } from "@/lib/errors/getUserFacingError";

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const dmy = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
};

/**
 * Saved Pay advances / Pay balance receipts (newest first), read-only.
 * "Share" opens the same receipt JPG again, for a receipt that could not be
 * shared when it was paid.
 */
export default function PaymentHistoryList({ kind, initialSearch = "", onShare }: {
  kind: "advance" | "balance";
  initialSearch?: string;
  onShare: (receipt: PaymentReceipt) => void;
}) {
  const [receipts, setReceipts] = useState<PaymentReceipt[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState(initialSearch);

  useEffect(() => {
    let cancelled = false;
    getPaymentHistory(kind)
      .then((data) => { if (!cancelled) setReceipts(data); })
      .catch((error) => {
        console.error(error);
        if (!cancelled) setLoadError(getUserFacingError(error, "Could not load the payment history.").replace(" Nothing was saved.", ""));
      });
    return () => { cancelled = true; };
  }, [kind]);

  const shown = useMemo(() => {
    const q = search.trim().toUpperCase();
    if (!receipts || !q) return receipts ?? [];
    return receipts.filter((r) =>
      r.beneficiary.toUpperCase().includes(q) ||
      r.receiptNo.toUpperCase().includes(q) ||
      r.lines.some((l) => l.lrNumber.toUpperCase().includes(q) || l.vehicleNumber.toUpperCase().includes(q)));
  }, [receipts, search]);

  if (loadError) return <p className="text-sm text-destructive">{loadError}</p>;
  if (!receipts) return <p className="text-sm text-muted-foreground">Loading payment history...</p>;

  const noun = kind === "balance" ? "balance" : "advance";
  return (
    <div className="space-y-3 text-sm">
      <Input
        aria-label="Search payment history"
        placeholder="Search beneficiary, receipt no., LR no. or vehicle"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {shown.length === 0 ? (
        <p className="text-muted-foreground">
          {receipts.length === 0
            ? `No ${noun} payments recorded yet. Payments made with the Pay ${noun === "balance" ? "balance" : "advances"} button show here with their receipt.`
            : "No payment matches this search."}
        </p>
      ) : (
        <div className="max-h-[50vh] overflow-auto rounded-lg border">
          <table className="w-full min-w-[720px]">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Receipt</th>
                <th className="px-3 py-2">Paid on</th>
                <th className="px-3 py-2">Beneficiary</th>
                <th className="px-3 py-2">LRs</th>
                <th className="px-3 py-2 text-right">Amount paid</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.receiptNo} className="border-t align-top">
                  <td className="px-3 py-2 font-medium whitespace-nowrap">{r.receiptNo}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{dmy(r.paymentDate)}</td>
                  <td className="px-3 py-2">{r.beneficiary || "—"}</td>
                  <td className="px-3 py-2">
                    {r.lines.map((l) => `${l.lrNumber}${r.kind === "advance" ? ` (${l.kind.replace("Driver Advance ", "Adv ")})` : ""}`).join(", ")}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                    {money(r.amountPaid)}
                    {r.creditUsed ? <span className="block text-xs text-muted-foreground">+ credit {money(r.creditUsed)}</span> : null}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button size="sm" variant="outline" onClick={() => onShare(r)} aria-label={`Share ${r.receiptNo}`}>
                      <Share2 className="mr-1.5 h-3.5 w-3.5" />Share
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
