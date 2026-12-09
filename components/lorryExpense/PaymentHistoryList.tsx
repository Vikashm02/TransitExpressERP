"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Paperclip, Share2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  BANK_SLIP_ACCEPT,
  getPaymentHistory,
  uploadPaymentBankSlip,
  type PaymentReceipt,
} from "@/components/services/lorryExpense.service";
import { getReceiptMailStatus, receiptMailVersion, subscribeReceiptMail } from "@/components/services/receiptMailQueue";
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
  /** autoEmail: mail it again (e.g. a bank slip was just attached). */
  onShare: (receipt: PaymentReceipt, autoEmail?: boolean) => void;
}) {
  const [receipts, setReceipts] = useState<PaymentReceipt[] | null>(null);
  // Live status of receipt mails still being sent in the background.
  useSyncExternalStore(subscribeReceiptMail, receiptMailVersion, receiptMailVersion);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState(initialSearch);
  // Bank slip upload for a payment whose slip came later (one file input, reused).
  const fileRef = useRef<HTMLInputElement>(null);
  const [slipFor, setSlipFor] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);

  function pickSlip(receiptNo: string) {
    setSlipFor(receiptNo);
    if (fileRef.current) {
      fileRef.current.value = "";
      fileRef.current.click();
    }
  }

  async function uploadSlip(file: File | undefined) {
    const receiptNo = slipFor;
    if (!file || !receiptNo) return;
    try {
      setUploading(receiptNo);
      const path = await uploadPaymentBankSlip(receiptNo, file);
      const updated = (receipts ?? []).find((r) => r.receiptNo === receiptNo);
      setReceipts((list) => (list ?? []).map((r) => (r.receiptNo === receiptNo ? { ...r, bankSlipPath: path } : r)));
      toast.success(`Bank slip attached to ${receiptNo}. The receipt with the slip is being mailed again.`);
      // Open the receipt so the picture (now with the slip) is mailed automatically.
      if (updated) onShare({ ...updated, bankSlipPath: path }, true);
    } catch (error) {
      console.error(error);
      toast.error(getUserFacingError(error, "Could not upload the bank slip."));
    } finally {
      setUploading(null);
    }
  }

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
  const mailStatus = (r: PaymentReceipt) => {
    // Live status of a mail still going out in the background wins.
    const live = getReceiptMailStatus(r.receiptNo);
    if (live?.state === "sent") return <span className="text-emerald-700 dark:text-emerald-400" title={live.to}>Sent ✓ {dmy(live.emailedAt.slice(0, 10))}</span>;
    if (live?.state === "sending" || live?.state === "waiting") return <span className="text-muted-foreground" title={live.state === "waiting" ? live.detail : undefined}>Sending...</span>;
    return r.emailedAt
      ? <span className="text-emerald-700 dark:text-emerald-400" title={r.emailedTo}>Sent ✓ {dmy(r.emailedAt.slice(0, 10))}</span>
      : <span className="text-amber-700 dark:text-amber-400" title="Opening the receipt (Share) sends it">Not sent</span>;
  };
  const actions = (r: PaymentReceipt) => (
    <>
      <Button size="sm" variant="outline" onClick={() => onShare(r)} aria-label={`Share ${r.receiptNo}`}>
        <Share2 className="mr-1.5 h-3.5 w-3.5" />Share
      </Button>
      <Button size="sm" variant="ghost" disabled={uploading !== null} onClick={() => pickSlip(r.receiptNo)}
        aria-label={`${r.bankSlipPath ? "Replace" : "Upload"} bank slip for ${r.receiptNo}`}>
        <Paperclip className="mr-1.5 h-3.5 w-3.5" />
        {uploading === r.receiptNo ? "Uploading..." : r.bankSlipPath ? "Replace slip" : "Upload slip"}
      </Button>
      {r.bankSlipPath ? <span className="text-xs text-emerald-700 dark:text-emerald-400">Bank slip attached</span> : null}
    </>
  );
  return (
    <div className="space-y-3 text-sm">
      <input ref={fileRef} type="file" accept={BANK_SLIP_ACCEPT} className="hidden" aria-hidden="true" tabIndex={-1}
        onChange={(e) => void uploadSlip(e.target.files?.[0])} />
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
        <>
        {/* Phones: one card per receipt, no sideways scrolling. */}
        <ul className="max-h-[55vh] space-y-2 overflow-y-auto sm:hidden">
          {shown.map((r) => (
            <li key={r.receiptNo} className="rounded-lg border px-3 py-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium">{r.receiptNo}</span>
                <span className="tabular-nums font-semibold">{money(r.amountPaid)}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                {dmy(r.paymentDate)} · {r.beneficiary || "—"}
                {r.creditUsed ? ` · + credit ${money(r.creditUsed)}` : ""}
              </p>
              <p className="mt-1 text-xs break-words">
                {r.lines.map((l) => `${l.lrNumber}${r.kind === "advance" ? ` (${l.kind.replace("Driver Advance ", "Adv ")})` : ""}`).join(", ")}
              </p>
              <div className="mt-1 text-xs">Mail: {mailStatus(r)}</div>
              <div className="mt-2 flex flex-wrap items-center gap-2">{actions(r)}</div>
            </li>
          ))}
        </ul>
        <div className="hidden max-h-[50vh] overflow-auto rounded-lg border sm:block">
          <table className="w-full min-w-[720px]">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Receipt</th>
                <th className="px-3 py-2">Paid on</th>
                <th className="px-3 py-2">Beneficiary</th>
                <th className="px-3 py-2">LRs</th>
                <th className="px-3 py-2 text-right">Amount paid</th>
                <th className="px-3 py-2">Mail</th>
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
                  <td className="px-3 py-2 whitespace-nowrap">
                    {mailStatus(r)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex flex-col items-end gap-1.5">{actions(r)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
}
