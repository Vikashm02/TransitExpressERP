"use client";

/**
 * Background sender for payment receipt mails (email-payment-receipt).
 *
 * The receipt window hands the picture over and can be closed at once; the
 * mail keeps going here, trying again by itself (slow internet, mail server
 * busy) until it is sent. Runs while the ERP tab stays open. If the tab is
 * closed first, the receipt stays "Not sent" and is mailed the next time it
 * is opened from Payment history.
 *
 * No double mails: only one send per receipt at a time, and before every
 * new try the database is checked; if an earlier try did get through (its
 * answer was just lost), it stops there.
 */

import { toast } from "sonner";

import { emailPaymentReceipt, getReceiptEmailedAt, ReceiptEmailError } from "@/components/services/lorryExpense.service";

export type ReceiptMailStatus =
  | { state: "sending"; attempt: number }
  | { state: "waiting"; attempt: number; detail: string; nextAt: number }
  | { state: "sent"; to: string; emailedAt: string }
  | { state: "failed"; detail: string };

/** Wait before try 2, 3, 4 ...; after the list, every 2 minutes. */
const RETRY_DELAYS_MS = [5_000, 15_000, 30_000, 60_000];
const LATER_DELAY_MS = 120_000;
/** Give up after about 30 minutes of trying. */
const MAX_ATTEMPTS = 18;

const statuses = new Map<string, ReceiptMailStatus>();
const listeners = new Set<() => void>();
let version = 0;
/** Receipt windows currently showing this receipt (no toast needed then). */
const watched = new Map<string, number>();

function set(receiptNo: string, status: ReceiptMailStatus) {
  statuses.set(receiptNo, status);
  version += 1;
  listeners.forEach((fn) => fn());
}

export function getReceiptMailStatus(receiptNo: string): ReceiptMailStatus | undefined {
  return statuses.get(receiptNo);
}

export function subscribeReceiptMail(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Changes whenever any receipt's mail status changes (for useSyncExternalStore). */
export function receiptMailVersion(): number {
  return version;
}

/** A receipt window shows this receipt (returns the "closed" callback). */
export function watchReceiptMail(receiptNo: string): () => void {
  watched.set(receiptNo, (watched.get(receiptNo) ?? 0) + 1);
  return () => watched.set(receiptNo, Math.max(0, (watched.get(receiptNo) ?? 1) - 1));
}

/**
 * Start mailing the receipt in the background. Ignored while a send for it is
 * already going on, and when it was already sent here unless `again` (e.g. a
 * bank slip was attached afterwards).
 */
export function queueReceiptMail(receiptNo: string, jpg: Blob, again = false): void {
  const current = statuses.get(receiptNo);
  if (current && (current.state === "sending" || current.state === "waiting")) return;
  if (current?.state === "sent" && !again) return;
  void run(receiptNo, jpg, Date.now());
}

async function run(receiptNo: string, jpg: Blob, startedAt: number) {
  let lastProblem = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (attempt > 1) {
      const delay = RETRY_DELAYS_MS[attempt - 2] ?? LATER_DELAY_MS;
      set(receiptNo, { state: "waiting", attempt, detail: lastProblem, nextAt: Date.now() + delay });
      await new Promise((resolve) => window.setTimeout(resolve, delay));
      // An earlier try may have gone through with its answer lost.
      try {
        const saved = await getReceiptEmailedAt(receiptNo);
        if (saved.emailedAt && new Date(saved.emailedAt).getTime() >= startedAt - 60_000) {
          done(receiptNo, saved.emailedTo, saved.emailedAt);
          return;
        }
      } catch {
        // Could not check (offline); just try sending again.
      }
    }
    set(receiptNo, { state: "sending", attempt });
    try {
      const sent = await emailPaymentReceipt(receiptNo, jpg);
      done(receiptNo, sent.to.join(", "), sent.emailedAt);
      return;
    } catch (error) {
      console.error(`[receipt mail] ${receiptNo} try ${attempt}`, error);
      lastProblem = error instanceof Error ? error.message : "Could not send the receipt email.";
      if (error instanceof ReceiptEmailError && !error.retryable) break;
    }
  }
  set(receiptNo, { state: "failed", detail: lastProblem });
  toast.error(`${receiptNo} receipt mail could not be sent: ${lastProblem.replace(/\.?$/, ".")} Open the receipt from Payment history to send it again.`);
}

function done(receiptNo: string, to: string, emailedAt: string) {
  set(receiptNo, { state: "sent", to, emailedAt });
  // Window already closed: tell the user it went after all.
  if (!watched.get(receiptNo)) toast.success(`${receiptNo} receipt mailed${to ? ` to ${to}` : ""}.`);
}
