"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ClipboardList, Copy, Download, MessageCircle, Share2 } from "lucide-react";
import { toast } from "sonner";

import FormDialog from "@/components/ui/FormDialog";
import { Button } from "@/components/ui/button";
import { getCompany, type CompanyRecord } from "@/components/services/company.service";
import { isNativeAndroid, shareImageNatively } from "@/components/services/nativePdfShare.service";
import { downloadPaymentBankSlip, type PaymentReceipt } from "@/components/services/lorryExpense.service";
import { getReceiptMailStatus, queueReceiptMail, receiptMailVersion, subscribeReceiptMail, watchReceiptMail } from "@/components/services/receiptMailQueue";
import { bankSlipToImageUrl } from "@/lib/bankSlipImage";
import { amountInWords } from "@/lib/numberToWords";

interface PaymentReceiptShareDialogProps {
  receipt: PaymentReceipt | null;
  onOpenChange: (open: boolean) => void;
  /** Just paid / slip just attached: email the receipt automatically once its
   * picture is ready (also done for a receipt that was never mailed). */
  autoEmail?: boolean;
}

const money = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

function displayDate(value: string): string {
  const [y, m, d] = value.split("-");
  return y && m && d ? `${d}-${m}-${y}` : value;
}

/**
 * Text sent with the receipt (the WhatsApp caption), so the chat can be
 * searched later by receipt no., beneficiary, LR number or vehicle number.
 * One line per LR.
 */
export function receiptCaption(receipt: PaymentReceipt): string {
  const head = `${receipt.receiptNo} | ${receipt.kind === "balance" ? "Balance" : "Advance"} paid ${money(receipt.amountPaid)} | ${displayDate(receipt.paymentDate)}`;
  const lines = [head, `Beneficiary: ${receipt.beneficiary || "-"}`];
  if (receipt.creditUsed) lines.push(`Credit adjusted: ${money(receipt.creditUsed)} (total ${money(receipt.total)})`);
  for (const l of receipt.lines) {
    lines.push(`${l.lrNumber} | ${l.vehicleNumber || "-"} | ${l.kind} | ${money(l.amount)}`);
  }
  return lines.join("\n");
}

/** "to haridwar@… on 06-12-2026 10:42" */
function mailedText(to: string, at: string): string {
  const when = at ? new Date(at) : null;
  const stamp = when && !Number.isNaN(when.getTime())
    ? `${String(when.getDate()).padStart(2, "0")}-${String(when.getMonth() + 1).padStart(2, "0")}-${when.getFullYear()} ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`
    : "";
  return [to ? `to ${to}` : "", stamp ? `on ${stamp}` : ""].filter(Boolean).join(" ");
}

/** Hex stand-ins for the app's theme tokens, used only while capturing the image. */
const CAPTURE_FALLBACK_TOKENS: Record<string, string> = {
  "--background": "#ffffff",
  "--foreground": "#262626",
  "--card": "#ffffff",
  "--card-foreground": "#262626",
  "--popover": "#ffffff",
  "--popover-foreground": "#262626",
  "--primary": "#14406b",
  "--primary-foreground": "#fafafa",
  "--secondary": "#f5f5f5",
  "--secondary-foreground": "#262626",
  "--muted": "#f5f5f5",
  "--muted-foreground": "#737373",
  "--accent": "#f5f5f5",
  "--accent-foreground": "#262626",
  "--destructive": "#dc2626",
  "--border": "#e5e5e5",
  "--input": "#e5e5e5",
  "--ring": "#3b82f6",
  "--brand": "#14406b",
  "--brand-foreground": "#fafafa",
};

/** Plain hex colours only: html2canvas cannot read the app's oklch() theme. */
const C = { ink: "#14213d", muted: "#5b6476", line: "#dfe3ea", brand: "#14406b", soft: "#eef3f9", accent: "#e8a33a", ok: "#1f7a4d" };

/** The designed receipt (rendered off-screen and captured as JPG). */
export function ReceiptCard({ receipt, company, slipUrl }: { receipt: PaymentReceipt; company: CompanyRecord | null; slipUrl?: string }) {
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
              {["#", "LR No.", "LR Date", "Vehicle", "Route", "Hire rate", isBalance ? "For" : "Advance", "Amount"].map((h, i) => (
                <th key={h} style={{ padding: "9px 8px", textAlign: i === 7 ? "right" : "left", fontWeight: 600, whiteSpace: "nowrap" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {receipt.lines.map((l, i) => (
              <tr key={`${l.lrNumber}-${i}`} style={{ background: i % 2 ? C.soft : "#ffffff", borderBottom: `1px solid ${C.line}` }}>
                <td style={{ padding: "8px 8px", color: C.muted }}>{i + 1}</td>
                <td style={{ padding: "8px 8px", fontWeight: 700 }}>{l.lrNumber}</td>
                <td style={{ padding: "8px 8px", whiteSpace: "nowrap" }}>{displayDate(l.lrDate)}</td>
                <td style={{ padding: "8px 8px" }}>{l.vehicleNumber || "—"}</td>
                <td style={{ padding: "8px 8px" }}>{l.route}</td>
                <td style={{ padding: "8px 8px" }}>{l.hireRate || "—"}</td>
                <td style={{ padding: "8px 8px" }}>{l.kind}</td>
                <td style={{ padding: "8px 8px", textAlign: "right", fontWeight: 600 }}>{money(l.amount)}</td>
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
      {slipUrl ? (
        <div style={{ borderTop: `4px solid ${C.accent}`, padding: "14px 28px 22px" }}>
          <div style={{ fontSize: 11, letterSpacing: 1.2, color: C.muted, textTransform: "uppercase", marginBottom: 8 }}>
            Bank paid slip · {receipt.receiptNo}
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={slipUrl} alt="Bank paid slip" style={{ display: "block", maxWidth: "100%", maxHeight: 1400, margin: "0 auto", border: `1px solid ${C.line}`, borderRadius: 8 }} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * After Pay advances / Pay balance: the receipt as a designed JPG to share.
 * Share (phone: WhatsApp in the share list), Copy image (Mac: paste into a
 * WhatsApp chat with Cmd+V) or Download.
 */
export default function PaymentReceiptShareDialog({ receipt, onOpenChange, autoEmail = false }: PaymentReceiptShareDialogProps) {
  const [company, setCompany] = useState<CompanyRecord | null>(null);
  const [companyLoaded, setCompanyLoaded] = useState(false);
  const [busy, setBusy] = useState<"share" | "copy" | "download" | null>(null);
  const [mounted, setMounted] = useState(false);
  /** The receipt pictures, prepared as soon as the window opens. Copy and
   * Share must run right on the click (browser rule), so they cannot wait
   * for the picture to be drawn then. */
  const [images, setImages] = useState<{ jpg: Blob; png: Blob } | null>(null);
  const [prepareError, setPrepareError] = useState(false);
  // Bank paid slip drawn below the receipt (same JPG). "pending" until loaded
  // (or failed), so the picture is not made without it.
  const [slip, setSlip] = useState<{ status: "none" | "pending" | "ready" | "failed"; url: string }>(
    () => ({ status: receipt?.bankSlipPath ? "pending" : "none", url: "" }));

  useEffect(() => {
    const path = receipt?.bankSlipPath;
    if (!path) return;
    let cancelled = false;
    let url = "";
    downloadPaymentBankSlip(path)
      .then(bankSlipToImageUrl)
      .then((made) => {
        url = made;
        if (cancelled) URL.revokeObjectURL(made);
        else setSlip({ status: "ready", url: made });
      })
      .catch((error) => {
        console.error("Bank slip could not be loaded", error);
        if (!cancelled) setSlip({ status: "failed", url: "" });
      });
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [receipt?.bankSlipPath]);
  const captureRef = useRef<HTMLDivElement>(null);
  // Receipt mail to the accounts address (edge function email-payment-receipt).
  // Sent automatically: right after paying, after a slip is attached, or when
  // a receipt that was never mailed is opened. It runs in the background
  // (components/services/receiptMailQueue.ts) and keeps trying by itself, so
  // the window never waits for it and can be closed at any time.
  const shouldAutoEmail = autoEmail || !receipt?.emailedAt;
  const autoEmailedRef = useRef(false);
  useSyncExternalStore(subscribeReceiptMail, receiptMailVersion, receiptMailVersion);
  const mail = receipt ? getReceiptMailStatus(receipt.receiptNo) : undefined;
  useEffect(() => (receipt ? watchReceiptMail(receipt.receiptNo) : undefined), [receipt]);
  // Stays on screen after the WhatsApp button (a toast would vanish unseen).
  const [whatsAppHint, setWhatsAppHint] = useState("");

  useEffect(() => {
    // Portal target exists only in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
    getCompany()
      .then(setCompany)
      .catch((error) => console.error(error))
      .finally(() => setCompanyLoaded(true));
  }, []);

  /** Draws the receipt once; the JPG and the PNG are both made from this. */
  async function drawReceipt(): Promise<HTMLCanvasElement> {
    const target = captureRef.current;
    if (!target) throw new Error("Receipt is not ready yet.");
    await Promise.all(Array.from(target.querySelectorAll("img")).map((img) =>
      img.complete ? null : new Promise((resolve) => { img.onload = img.onerror = resolve; })));
    const html2canvas = (await import("html2canvas")).default;
    return html2canvas(target, {
      scale: 2,
      backgroundColor: "#ffffff",
      useCORS: true,
      // Speed: html2canvas copies the WHOLE page (the full Financials list
      // behind this window) before drawing. Copy only the page head (styles)
      // and the receipt itself; everything else is skipped.
      ignoreElements: (el) => !(el.contains(target) || target.contains(el) || el.closest("head")),
      // Same fix as components/billing/ShareBillDialog.tsx: the receipt
      // inherits text and border colours from the app theme, which the
      // browser reports as lab()/oklch(); html2canvas cannot parse those
      // and the image fails. Swap the theme tokens for hex on the cloned
      // document only (never the live page).
      onclone: (clonedDoc) => {
        for (const [token, value] of Object.entries(CAPTURE_FALLBACK_TOKENS)) {
          clonedDoc.documentElement.style.setProperty(token, value);
        }
      },
    });
  }

  function toBlob(canvas: HTMLCanvasElement, type: "image/jpeg" | "image/png"): Promise<Blob> {
    return new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not create the image."))), type, 0.95));
  }

  useEffect(() => {
    if (!receipt || !mounted || !companyLoaded || slip.status === "pending") return;
    let cancelled = false;
    // Let the off-screen receipt paint (with the company logo) first.
    const timer = window.setTimeout(() => {
      drawReceipt()
        .then((canvas) => Promise.all([toBlob(canvas, "image/jpeg"), toBlob(canvas, "image/png")]))
        .then(([jpg, png]) => {
          if (cancelled) return;
          setImages({ jpg, png });
          // Email it once, automatically (see shouldAutoEmail).
          if (shouldAutoEmail && !autoEmailedRef.current) {
            autoEmailedRef.current = true;
            queueReceiptMail(receipt.receiptNo, jpg, autoEmail);
          }
        })
        .catch((error) => {
          console.error("Receipt image could not be prepared", error);
          if (!cancelled) setPrepareError(true);
        });
    }, 50);
    return () => { cancelled = true; window.clearTimeout(timer); };
    // The window is remounted per receipt (keyed by receipt no.), so autoEmail
    // is fixed for its life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipt, mounted, companyLoaded, slip.status]);

  const fileName = receipt ? `${receipt.receiptNo} ${receipt.beneficiary || "receipt"}.jpg`.replace(/[\\/:*?"<>|]/g, "-") : "receipt.jpg";

  function handleShare() {
    if (!receipt || !images) return;
    const file = new File([images.jpg], fileName, { type: "image/jpeg" });
    const title = `${receipt.receiptNo} · ${receipt.beneficiary} · ${money(receipt.amountPaid)}`;
    // The text goes with the picture as its WhatsApp caption.
    const text = receiptCaption(receipt);
    setBusy("share");
    // Android app: native chooser (WhatsApp is listed there).
    if (isNativeAndroid()) {
      shareImageNatively(file, { title, text })
        .catch((error) => { console.error(error); toast.error("Could not share the receipt."); })
        .finally(() => setBusy(null));
      return;
    }
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (nav.share && nav.canShare?.({ files: [file] })) {
      // Called straight from the click, with the picture already made.
      nav.share({ files: [file], title, text })
        .catch((error: Error) => {
          if (error.name !== "AbortError") {
            console.error(error);
            toast.error("Could not share the receipt. Use Copy image or Download instead.");
          }
        })
        .finally(() => setBusy(null));
      return;
    }
    downloadBlob(file, fileName);
    toast.info("Sharing isn't available in this browser, so the receipt was downloaded.");
    setBusy(null);
  }

  // Computers: WhatsApp for Mac/Windows is not in the system Share list, so
  // copy the picture and open the WhatsApp app with the details typed in;
  // the user picks the chat and presses Cmd+V (Ctrl+V) to add the picture.
  function handleWhatsAppDesktop() {
    if (!receipt || !images) return;
    const url = `whatsapp://send?text=${encodeURIComponent(receiptCaption(receipt))}`;
    const paste = /Mac/i.test(navigator.platform || navigator.userAgent) ? "Cmd+V" : "Ctrl+V";
    setBusy("copy");
    // Copy the picture FIRST: the browser allows copying only while this tab
    // has focus, and WhatsApp takes the focus as soon as it opens. Then open
    // WhatsApp (still within the click's few-second allowance).
    navigator.clipboard
      .write([new ClipboardItem({ "image/png": images.png })])
      .then(() => {
        setWhatsAppHint(`Picture copied. In WhatsApp pick the chat, then press ${paste} to add the picture, then send.`);
        const link = document.createElement("a");
        link.href = url;
        link.click();
      })
      .catch((error) => {
        console.error(error);
        toast.error("Could not copy the picture, so WhatsApp was not opened. Use Download and attach it.");
      })
      .finally(() => setBusy(null));
  }

  function handleCopy() {
    if (!images) return;
    setBusy("copy");
    // Browsers copy pictures as PNG; it pastes into a WhatsApp chat as a picture.
    navigator.clipboard
      .write([new ClipboardItem({ "image/png": images.png })])
      .then(() => toast.success("Receipt copied. Open the WhatsApp chat and press Cmd+V (Ctrl+V) to paste it."))
      .catch((error) => {
        console.error(error);
        toast.error("Could not copy the image. Use Download instead.");
      })
      .finally(() => setBusy(null));
  }

  // A computer can paste only one thing at a time: paste the picture first,
  // then paste these details into WhatsApp's caption box.
  function handleCopyDetails() {
    if (!receipt) return;
    navigator.clipboard
      .writeText(receiptCaption(receipt))
      .then(() => toast.success("Details copied. Paste them in the caption box under the picture in WhatsApp."))
      .catch((error) => {
        console.error(error);
        toast.error("Could not copy the details.");
      });
  }

  function handleDownload() {
    if (!images) return;
    downloadBlob(images.jpg, fileName);
  }

  const ready = images !== null;
  // Phones (and the Android app) use Share; computers get the WhatsApp button.
  const isComputer = mounted && !isNativeAndroid() && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  return (
    <FormDialog
      open={receipt !== null}
      onOpenChange={onOpenChange}
      title={receipt ? `Payment receipt · ${receipt.receiptNo}` : "Payment receipt"}
      description={isComputer ? "Click WhatsApp: the picture is copied and WhatsApp opens with the details typed. Pick the chat and paste the picture (Cmd+V / Ctrl+V)." : "Tap Share and pick WhatsApp. The details below go with the picture."}
      size="xl"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button variant="outline" disabled={!ready || busy !== null} onClick={handleDownload}><Download className="mr-2 h-4 w-4" />Download</Button>
          <Button variant="outline" disabled={!receipt} onClick={handleCopyDetails}><ClipboardList className="mr-2 h-4 w-4" />Copy details</Button>
          <Button variant="outline" disabled={!ready || busy !== null} onClick={handleCopy}><Copy className="mr-2 h-4 w-4" />{busy === "copy" ? "Copying..." : "Copy image"}</Button>
          {isComputer ? (
            <Button variant="outline" disabled={!ready || busy !== null} onClick={handleWhatsAppDesktop}><MessageCircle className="mr-2 h-4 w-4" />WhatsApp</Button>
          ) : null}
          <Button disabled={!ready || busy !== null} onClick={handleShare}><Share2 className="mr-2 h-4 w-4" />{ready ? "Share" : prepareError ? "Image failed" : "Preparing image..."}</Button>
        </>
      }
    >
      {receipt ? (
        <FitToWidth width={720} maxScale={0.85}>
          <ReceiptCard receipt={receipt} company={company} slipUrl={slip.url || undefined} />
        </FitToWidth>
      ) : null}
      {slip.status === "failed" ? (
        <p className="mt-3 text-sm text-destructive">The bank slip could not be loaded, so the receipt picture is without it. Close and open the receipt again.</p>
      ) : null}
      {whatsAppHint ? (
        <p className="mt-3 rounded-lg border border-emerald-300/60 bg-emerald-50/60 px-3 py-2 text-sm dark:bg-emerald-500/10">{whatsAppHint}</p>
      ) : null}
      <div className={`mt-3 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm ${mail?.state === "failed" ? "border-destructive/40 text-destructive" : mail?.state === "sent" || (!mail && !shouldAutoEmail) ? "border-emerald-300/60 bg-emerald-50/60 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300" : "text-muted-foreground"}`}>
        <span className="font-medium">Mail status:</span>
        <span>
          {mail?.state === "sent" ? `Sent ✓ ${mailedText(mail.to, mail.emailedAt)}`
            : mail?.state === "failed" ? `Not sent: ${mail.detail} It will be tried again when this receipt is opened next time.`
            : mail?.state === "sending" ? (mail.attempt > 1 ? `Sending in the background (try ${mail.attempt})... You can close this window.` : "Sending in the background... You can close this window.")
            : mail?.state === "waiting" ? `Not sent yet (${mail.detail.replace(/\.$/, "")}). Trying again by itself in the background; you can close this window.`
            : !shouldAutoEmail && receipt ? `Sent ✓ ${mailedText(receipt.emailedTo, receipt.emailedAt)}`
            : prepareError ? "Not sent: the receipt picture could not be made."
            : "Will be sent in the background as soon as the picture is ready..."}
        </span>
      </div>
      {receipt ? (
        <div className="mt-3 space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Details sent with the picture (searchable in WhatsApp)</p>
          <pre className="whitespace-pre-wrap rounded-lg border bg-muted/30 px-3 py-2 font-sans text-xs">{receiptCaption(receipt)}</pre>
        </div>
      ) : null}
      {mounted && receipt
        ? createPortal(
            <div style={{ position: "fixed", top: 0, left: "-10000px", zIndex: -1 }}>
              <div ref={captureRef}><ReceiptCard receipt={receipt} company={company} slipUrl={slip.url || undefined} /></div>
            </div>,
            document.body
          )
        : null}
    </FormDialog>
  );
}

/**
 * Shows a fixed-width design shrunk to the space available, so the receipt
 * preview fits a phone screen without sideways scrolling.
 */
function FitToWidth({ width, maxScale, children }: { width: number; maxScale: number; children: React.ReactNode }) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ scale: maxScale, height: 0 });
  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const measure = () => {
      const scale = Math.min(maxScale, outer.clientWidth / width);
      setFit({ scale, height: inner.offsetHeight * scale });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [width, maxScale]);
  return (
    <div className="rounded-lg border bg-white p-2 sm:p-3">
      <div ref={outerRef} className="overflow-hidden" style={{ height: fit.height || undefined }}>
        <div ref={innerRef} style={{ width, transform: `scale(${fit.scale})`, transformOrigin: "top left" }}>
          {children}
        </div>
      </div>
    </div>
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
