// Supabase Edge Function: email-payment-receipt
// Deploy: supabase functions deploy email-payment-receipt
// Secrets: SUPABASE_URL, SUPABASE_ANON_KEY, RESEND_API_KEY, REPORT_EMAIL_FROM,
//          PAYMENT_RECEIPT_EMAIL_TO (optional; default haridwar@transjitexpress.com,
//          several addresses may be comma-separated)
//
// Emails one Financials payment receipt (Pay advances / Pay balance) with its
// JPG attached. Called by the receipt window right after a payment is saved,
// and by its "Email" button.
//
// - Signed-in users only. The payment is read with the caller's own token,
//   so the database's access rules (Financials view permission) decide.
// - Subject and body are built here from the saved payment, never from the
//   browser; the browser only supplies the picture (a JPEG, max 8 MB).
// - After the email service accepts the mail, records receipt_emailed_at /
//   receipt_emailed_to on that payment (migration 134) with the server key.
//   That is the only database write, and only those two columns.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const DEFAULT_TO = "haridwar@transjitexpress.com";
// The receipt JPG can include the bank paid slip below it (migration 133).
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const LINE_KIND: Record<string, string> = { advance1: "Driver Advance 1", advance2: "Driver Advance 2", balance: "Balance" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const apiKey = Deno.env.get("RESEND_API_KEY") ?? "";
    const from = Deno.env.get("REPORT_EMAIL_FROM") ?? "";
    const to = (Deno.env.get("PAYMENT_RECEIPT_EMAIL_TO") ?? DEFAULT_TO)
      .split(",").map((s) => s.trim()).filter((s) => EMAIL_RE.test(s));
    if (!supabaseUrl || !anonKey || !apiKey || !from || to.length === 0) {
      return json({ error: "Receipt email is not set up on the server." }, 500);
    }

    const bearer = (req.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
    if (!bearer) return json({ error: "Please sign in again." }, 401);
    const db = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${bearer}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await db.auth.getUser(bearer);
    if (userError || !userData.user) return json({ error: "Please sign in again." }, 401);

    const body = await req.json().catch(() => ({}));
    const receiptNo = String(body.receiptNo ?? "").trim();
    if (!/^(ADV|BAL)-\d+$/.test(receiptNo)) return json({ error: "Invalid receipt number." }, 400);

    const image = decodeBase64(String(body.imageBase64 ?? ""));
    if (!image || image.length === 0 || image.length > MAX_IMAGE_BYTES || image[0] !== 0xff || image[1] !== 0xd8) {
      return json({ error: "The receipt picture is missing or not a JPG." }, 400);
    }

    const { data: payment, error: paymentError } = await db
      .from("financial_payments")
      .select("id, kind, receipt_no, beneficiary, payment_date, total_due, credit_used, amount_paid, bank_slip_path, financial_payment_lines(id, lr_id, lr_number, vehicle_number, line_kind, amount)")
      .eq("receipt_no", receiptNo)
      .maybeSingle();
    if (paymentError) return json({ error: "Could not read the payment." }, 500);
    if (!payment) return json({ error: "Payment not found, or no permission to view Financials." }, 404);

    type Line = { id: number; lr_number: string | null; vehicle_number: string | null; line_kind: string; amount: number };
    const lines = ((payment.financial_payment_lines ?? []) as Line[]).slice().sort((a, b) => a.id - b.id);
    const isBalance = payment.kind === "balance";
    const paidOn = dmy(String(payment.payment_date ?? ""));
    const beneficiary = String(payment.beneficiary ?? "").trim() || "-";

    const subject = `${payment.receipt_no} | ${isBalance ? "Balance" : "Advance"} paid ${money(payment.amount_paid)} | ${paidOn} | ${beneficiary}`;
    const text = [
      `${payment.receipt_no} | ${isBalance ? "Balance" : "Advance"} paid ${money(payment.amount_paid)} | ${paidOn}`,
      `Beneficiary: ${beneficiary}`,
      ...(Number(payment.credit_used) ? [`Credit adjusted: ${money(payment.credit_used)} (total ${money(payment.total_due)})`] : []),
      "",
      ...lines.map((l) => `${l.lr_number ?? "-"} | ${l.vehicle_number || "-"} | ${LINE_KIND[l.line_kind] ?? l.line_kind} | ${money(l.amount)}`),
      "",
      payment.bank_slip_path ? "Receipt picture attached (bank paid slip included below the receipt)." : "Receipt picture attached.",
      `Sent from Trans-Jit Express ERP by ${userData.user.email ?? "a user"}.`,
    ].join("\n");

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to,
        subject,
        text,
        attachments: [{ filename: `${payment.receipt_no}.jpg`, content: encodeBase64(image) }],
      }),
    });
    if (!res.ok) {
      console.error("[email-payment-receipt] send failed", { status: res.status, receiptNo });
      return json({ error: "The email service did not accept the email. Click Retry." }, 502);
    }

    // Mail status for the receipt window and Payment history.
    const emailedAt = new Date().toISOString();
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SERVICE_ROLE_KEY") ?? "";
    if (serviceKey) {
      const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { error: statusError } = await admin
        .from("financial_payments")
        .update({ receipt_emailed_at: emailedAt, receipt_emailed_to: to.join(", ") })
        .eq("id", payment.id);
      if (statusError) console.error("[email-payment-receipt] status not recorded", { receiptNo });
    } else {
      console.error("[email-payment-receipt] status not recorded: no server key", { receiptNo });
    }
    return json({ ok: true, to, emailedAt });
  } catch (error) {
    console.error("[email-payment-receipt] error", String(error));
    return json({ error: "Could not send the receipt email." }, 500);
  }
});

function money(value: unknown): string {
  return `₹${(Number(value) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function dmy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
}

function decodeBase64(value: string): Uint8Array | null {
  try {
    const bin = atob(value.replace(/^data:[^,]*,/, ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
