"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Download, Share2 } from "lucide-react";
import { toast } from "sonner";

import FormDialog from "@/components/ui/FormDialog";
import { Button } from "@/components/ui/button";
import { getCompany, type CompanyRecord } from "@/components/services/company.service";
import { shareImageNatively } from "@/components/services/nativePdfShare.service";
import type { PaymentReceipt } from "@/components/services/lorryExpense.service";
import { amountInWords } from "@/lib/numberToWords";

interface PaymentReceiptShareDialogProps {
  receipt: PaymentReceipt | null;
  onOpenChange: (open: boolean) => void;
}

const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

function displayDate(value: string): string {
  const [y, m, d] = value.split("-");
  return y && m && d ? `${d}-${m}-${y}` : value;
}

/** Plain hex colours only: html2canvas cannot read the app's oklch() theme. */
const C = { ink: "#14213d", muted: "#5b6476", line: "#dfe3ea", brand: "#14406b", soft: "#eef3f9", accent: "#e8a33a", ok: "#1f7a4d" };

/** The designed receipt (rendered off-screen and captured as JPG). */
function ReceiptCard({ receipt, company }: { receipt: PaymentReceipt; company: CompanyRecord | null }) {
  const isBalance = receipt.kind === "balance";
  return (
    <div style={{ width: 720, background: "#ffffff", color: C.ink, fontFamily: "Inter, Arial, Helvetica, sans-serif", borderRadius: 16, overflow: "hidden", border: `1px solid ${C.line}` }}>
      <div style={{ background: C.brand, color: "#ffffff", padding: "22px 28px", display: "flex", alignItems: "center", gap: 16 }}>
        {company?.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={company.logoUrl} alt="" crossOrigin="anonymous" style={{ width: 52, height: 52, borderRadius: 10, background: "#ffffff", objectFit: "contain", padding: 4 }} />
        ) : null}
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: 0.5 }}>{company?.companyName || "Transjit Express"}</div>
          <div style={{ fontSize: 12, opacity: 0.85 }}>{[company?.mobile, company?.email].filter(Boolean).join("  ·  ")}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: 12, opacity: 0.85, textTransform: "uppercase", letterSpacing: 1.5 }}>{isBalance ? "Balance payment" : "Advance payment"}</div>
          <div style={{ fontSize: 20, fontWeight: 800 }}>{receipt.receiptNo}</div>
        </div>
      </div>
      <div style={{ height: 5, background: C.accent }} />

      <div style={{ padding: "22px 28px", display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 16 }}>
        {[
          ["Paid to (beneficiary)", receipt.beneficiary || "—"],
          ["Payment date", displayDate(receipt.paymentDate)],
          ["LRs in this payment", String(receipt.lines.length)],
        ].map(([label, value]) => (
          <div key={label} style={{ background: C.soft, borderRadius: 10, padding: "10px 14px" }}>
            <div style={{ fontSize: 11, color: C.muted, textTransform: "uppercase", letterSpacing: 1 }}>{label}</div>
            <div style={{ fontSize: 16, fontWeight: 700, marginTop: 2 }}>{value}</div>
          </div>
        ))}
      </div>

      <div style={{ padding: "0 28px" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ background: C.brand, color: "#ffffff" }}>
              {["#", "LR No.", "LR Date", "Vehicle", "Route", isBalance ? "For" : "Advance", "Amount"].map((h, i) => (
                <th key={h} style={{ padding: "9px 10px", textAlign: i === 6 ? "right" : "left", fontWeight: 600 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {receipt.lines.map((l, i) => (
              <tr key={`${l.lrNumber}-${i}`} style={{ background: i % 2 ? C.soft : "#ffffff", borderBottom: `1px solid ${C.line}` }}>
                <td style={{ padding: "8px 10px", color: C.muted }}>{i + 1}</td>
                <td style={{ padding: "8px 10px", fontWeight: 700 }}>{l.lrNumber}</td>
                <td style={{ padding: "8px 10px" }}>{displayDate(l.lrDate)}</td>
                <td style={{ padding: "8px 10px" }}>{l.vehicleNumber || "—"}</td>
                <td style={{ padding: "8px 10px" }}>{l.route}</td>
                <td style={{ padding: "8px 10px" }}>{l.kind}</td>
                <td style={{ padding: "8px 10px", textAlign: "right", fontWeight: 600 }}>{money(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ padding: "18px 28px 8px", display: "flex", justifyContent: "flex-end" }}>
        <div style={{ minWidth: 300, fontSize: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}>
            <span style={{ color: C.muted }}>Total</span><span style={{ fontWeight: 600 }}>{money(receipt.total)}</span>
          </div>
          {receipt.creditUsed > 0 ? (
            <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", color: C.ok }}>
              <span>Less: credit from earlier overpayment</span><span style={{ fontWeight: 600 }}>− {money(receipt.creditUsed)}</span>
            </div>
          ) : null}
          <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 14px", marginTop: 6, background: C.brand, color: "#ffffff", borderRadius: 10 }}>
            <span style={{ fontWeight: 600 }}>Amount paid</span><span style={{ fontSize: 20, fontWeight: 800 }}>{money(receipt.amountPaid)}</span>
          </div>
        </div>
      </div>
      <div style={{ padding: "4px 28px 18px", fontSize: 12, color: C.muted, textAlign: "right" }}>
        Rupees {amountInWords(receipt.amountPaid)}
      </div>
      <div style={{ borderTop: `1px solid ${C.line}`, padding: "12px 28px", fontSize: 11, color: C.muted, display: "flex", justifyContent: "space-between" }}>
        <span>{isBalance ? "Balance paid against the LRs above (after POD)." : "Driver advance paid against the LRs above."}</span>
        <span>Generated by {company?.companyName || "Transjit Express"} ERP</span>
      </div>
    </div>
  );
}

/**
 * After Pay advances / Pay balance: the receipt as a designed JPG to share.
 * Share (phone: WhatsApp in the share list), Copy image (Mac: paste into a
 * WhatsApp chat with Cmd+V) or Download.
 */
export default function PaymentReceiptShareDialog({ receipt, onOpenChange }: PaymentReceiptShareDialogProps) {
  const [company, setCompany] = useState<CompanyRecord | null>(null);
  const [busy, setBusy] = useState<"share" | "copy" | "download" | null>(null);
  const [mounted, setMounted] = useState(false);
  const captureRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Portal target exists only in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
    getCompany().then(setCompany).catch((error) => console.error(error));
  }, []);

  async function render(type: "image/jpeg" | "image/png"): Promise<Blob> {
    if (!captureRef.current) throw new Error("Receipt is not ready yet.");
    await Promise.all(Array.from(captureRef.current.querySelectorAll("img")).map((img) =>
      img.complete ? null : new Promise((resolve) => { img.onload = img.onerror = resolve; })));
    const html2canvas = (await import("html2canvas")).default;
    const canvas = await html2canvas(captureRef.current, { scale: 2, backgroundColor: "#ffffff", useCORS: true });
    return new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not create the image."))), type, 0.95));
  }

  const fileName = receipt ? `${receipt.receiptNo} ${receipt.beneficiary || "receipt"}.jpg`.replace(/[\\/:*?"<>|]/g, "-") : "receipt.jpg";

  async function handleShare() {
    if (!receipt) return;
    try {
      setBusy("share");
      const file = new File([await render("image/jpeg")], fileName, { type: "image/jpeg" });
      const title = `${receipt.receiptNo} · ${receipt.beneficiary} · ${money(receipt.amountPaid)}`;
      if (await shareImageNatively(file, { title })) return;
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      if (nav.share && nav.canShare?.({ files: [file] })) {
        await nav.share({ files: [file], title });
        return;
      }
      downloadBlob(file, fileName);
      toast.info("Sharing isn't available here, so the receipt was downloaded.");
    } catch (error) {
      if ((error as Error).name !== "AbortError") toast.error("Could not share the receipt.");
    } finally {
      setBusy(null);
    }
  }

  async function handleCopy() {
    try {
      setBusy("copy");
      // Browsers copy images as PNG; it pastes into a WhatsApp chat as a picture.
      const png = await render("image/png");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      toast.success("Receipt copied. Open the WhatsApp chat and press Cmd+V (Ctrl+V) to paste it.");
    } catch {
      toast.error("Could not copy the image. Use Download instead.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDownload() {
    try {
      setBusy("download");
      downloadBlob(await render("image/jpeg"), fileName);
    } catch {
      toast.error("Could not create the receipt image.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <FormDialog
      open={receipt !== null}
      onOpenChange={onOpenChange}
      title={receipt ? `Payment saved · ${receipt.receiptNo}` : "Payment receipt"}
      description="Share the payment receipt (JPG). On a phone, WhatsApp is in the Share list. On a computer, use Copy image and paste it into the WhatsApp chat."
      size="xl"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button variant="outline" disabled={busy !== null} onClick={() => void handleDownload()}><Download className="mr-2 h-4 w-4" />Download</Button>
          <Button variant="outline" disabled={busy !== null} onClick={() => void handleCopy()}><Copy className="mr-2 h-4 w-4" />{busy === "copy" ? "Copying..." : "Copy image"}</Button>
          <Button disabled={busy !== null} onClick={() => void handleShare()}><Share2 className="mr-2 h-4 w-4" />{busy === "share" ? "Preparing..." : "Share"}</Button>
        </>
      }
    >
      {receipt ? (
        <div className="overflow-auto rounded-lg border bg-white p-3">
          <div style={{ transform: "scale(0.85)", transformOrigin: "top left", width: 720 * 0.85 }}>
            <ReceiptCard receipt={receipt} company={company} />
          </div>
        </div>
      ) : null}
      {mounted && receipt
        ? createPortal(
            <div style={{ position: "fixed", top: 0, left: "-10000px", zIndex: -1 }}>
              <div ref={captureRef}><ReceiptCard receipt={receipt} company={company} /></div>
            </div>,
            document.body
          )
        : null}
    </FormDialog>
  );
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
