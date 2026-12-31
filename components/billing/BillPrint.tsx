import { format, parseISO } from "date-fns";

import type { BillRecord, BillLineRecord } from "@/components/services/billing.service";
import type { BillingPartyRecord } from "@/components/services/billingParty.service";
import type { CompanyRecord } from "@/components/services/company.service";
import { amountInWordsWithPaise, countInWords } from "@/lib/numberToWords";
import { chargesTotal, type BillCharge } from "./billCharges";
import {
  chargeRowText,
  groupBillLines,
  partyPrintName,
  plainNumber,
  printedBillNumber,
  rateHeading,
  rupees,
  weightHeading,
  weightText,
  type BillFormat,
} from "./billPrintLayout";
import styles from "./BillPrint.module.css";

interface BillPrintProps {
  bill: BillRecord;
  billingParty: BillingPartyRecord | null;
  lines: BillLineRecord[];
  /** Detention and other extra charges, printed between freight and total. */
  charges: BillCharge[];
  company: CompanyRecord | null;
  /** Which table layout to print (see BILL_FORMATS). */
  format: BillFormat;
  /** Print our bank details above the signature. */
  showBank: boolean;
}

/** GTA (road transport) HSN/SAC code — a fixed statutory constant, not
 * company-specific data, so there is nowhere else to source it from. */
const HSN_SAC_CODE = "996511";

function formatDate(value: string, pattern = "dd/MM/yyyy"): string {
  if (!value) return "";
  try {
    return format(parseISO(value), pattern);
  } catch {
    return value;
  }
}

/** The rows under the freight rows; nothing when the bill has no charges. */
function ChargeRows({ charges, lines, colSpan, amount }: { charges: BillCharge[]; lines: BillLineRecord[]; colSpan: number; amount: (value: number) => string }) {
  return charges.map((charge, index) => (
    <tr key={index}>
      <td colSpan={colSpan}>{chargeRowText(charge.description, lines.find((line) => line.lrId === charge.lrId)?.lr?.lrNumber)}</td>
      <td>{amount(charge.amount)}</td>
    </tr>
  ));
}

/** One row per LR. DC NO and P.O. NO show only when they say something. */
function LrTable({ lines, bill, format, charges = [] }: { lines: BillLineRecord[]; bill: BillRecord; format: BillFormat; charges?: BillCharge[] }) {
  const showConsignor = format !== "list-consignee";
  const showConsignee = format === "list-consignee" || format === "list-both";
  const showDc = lines.some((line) => line.lr?.dcNumber?.trim());
  const showPo = new Set(lines.map((line) => line.lr?.poNumber?.trim() ?? "")).size > 1;
  const leading = 7 + [showConsignor, showConsignee, showDc, showPo].filter(Boolean).length;
  return (
    <table className={`${styles.table} ${styles.detailsTable}`}>
      <thead>
        <tr>
          <th>SL No</th>
          <th>LR NO</th>
          <th>LR DATE</th>
          {showPo ? <th>P.O. NO</th> : null}
          {showDc ? <th>DC NO</th> : null}
          <th>FROM</th>
          {showConsignor ? <th>CONSIGNOR</th> : null}
          {showConsignee ? <th>CONSIGNEE</th> : null}
          <th>DESTINATION</th>
          <th>VEHICLE NO.</th>
          <th>V.TYPE</th>
          <th>{weightHeading(bill.weightBasis)}</th>
          <th>{rateHeading(lines)}</th>
          <th>FREIGHT</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((line, index) => (
          <tr key={line.id}>
            <td>{index + 1}</td>
            <td className={styles.noWrap}>{(line.lr?.lrNumber ?? "").replace(/^LR[\s-]*(?=\d)/i, "")}</td>
            <td className={styles.noWrap}>{line.lr ? formatDate(line.lr.lrDate, "dd-MM-yyyy") : ""}</td>
            {showPo ? <td>{line.lr?.poNumber ?? ""}</td> : null}
            {showDc ? <td>{line.lr?.dcNumber ?? ""}</td> : null}
            <td>{line.lr?.from ?? ""}</td>
            {showConsignor ? <td>{partyPrintName(line.lr?.consignor ?? "")}</td> : null}
            {showConsignee ? <td>{partyPrintName(line.lr?.consignee ?? "")}</td> : null}
            <td>{line.lr?.to ?? ""}</td>
            <td className={styles.noWrap}>{line.lr?.vehicleNumber ?? ""}</td>
            <td>{line.lr?.vehicleType ?? ""}</td>
            <td>{weightText(line.weight)}</td>
            <td>{plainNumber(line.rate)}</td>
            <td>{plainNumber(line.freight)}</td>
          </tr>
        ))}
        <ChargeRows charges={charges} lines={lines} colSpan={leading + 2} amount={plainNumber} />
        {/* A body row, not <tfoot>: browsers repeat a tfoot on every printed page. */}
        <tr className={styles.totalWeightRow}>
          <td colSpan={leading + 2}>TOTAL WEIGHT: {weightText(bill.totalWeight)} MT</td>
          <td>{format === "summary" ? rupees(bill.totalFreight) : ""}</td>
        </tr>
      </tbody>
    </table>
  );
}

/**
 * Tax Invoice (landscape). One letterhead for every party; `format` picks
 * the table: "summary" = one row per same From + Destination + Consignor +
 * Rate, with every LR on page 2; the "list" formats = every LR on the
 * invoice itself. Every value comes from the Bill, its lines (Weight/Rate/
 * Freight from `billingCalculations.ts`), the LR, the Billing Party or
 * the Company Master — nothing is recalculated here. Each page is a
 * `[data-bill-sheet]` so Share can put each on its own PDF page.
 */
export default function BillPrint({ bill, billingParty, lines, charges, company, format, showBank }: BillPrintProps) {
  const companyName = company?.companyName || "";
  const address = [company?.address, company?.city, company?.pincode].filter(Boolean).join(", ");
  const jurisdictionCity = (company?.city || "").toUpperCase();
  const billNo = printedBillNumber(bill.billNumber);
  const summaryRows = groupBillLines(
    lines.map((line) => ({
      from: line.lr?.from ?? "",
      to: line.lr?.to ?? "",
      consignor: line.lr?.consignor ?? "",
      weight: line.weight,
      rate: line.rate,
      freight: line.freight,
    }))
  );
  const lrCount = String(lines.length).padStart(2, "0");

  return (
    <div className={styles.document}>
      {/* ================= PAGE 1 — TAX INVOICE ================= */}
      <div className={`${styles.sheet} ${format === "summary" ? "" : styles.listSheet}`} data-bill-sheet="">
        <div className={styles.brandBlock}>
          {company?.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={company.logoUrl} alt="Company logo" className={styles.logoImg} crossOrigin="anonymous" />
          ) : null}
          <div className={styles.jurisdictionLine}>
            {jurisdictionCity
              ? `SUBJECT TO ${jurisdictionCity} JURISDICTION`
              : "SUBJECT TO COMPANY JURISDICTION"}
          </div>
          <div className={styles.companyName}>{companyName}</div>
          <div className={styles.companyAddressLine}>{address}</div>
          <div className={styles.companyContactLine}>
            Mob: {company?.mobile || ""} &nbsp; E-mail : <u>{company?.email || ""}</u>
            {company?.website ? <> {"//"} <u>{company.website}</u></> : null}
          </div>
          <div className={styles.panGstinLine}>
            PAN .NO :{company?.pan || ""} &nbsp;&nbsp;&nbsp;&nbsp; GSTIN : {company?.gstin || ""}
          </div>
        </div>

        <div className={styles.rule} />
        <div className={styles.taxInvoiceHeading}>TAX INVOICE</div>

        <div className={styles.metaGrid}>
          <div className={styles.partyBlock}>
            <div>M/S : {partyPrintName(billingParty?.name || "")}</div>
            {billingParty?.address ? <div className={styles.preLine}>{billingParty.address}</div> : null}
            {billingParty?.city ? <div>{billingParty.city}</div> : null}
            <div className={styles.partyGstin}>
              <span className={styles.partyGstinLabel}>GSTIN :- </span>
              {billingParty?.gst || ""}
            </div>
          </div>

          <div className={styles.billMetaBlock}>
            <div><span className={styles.billMetaLabel}>BILL NO</span>: {billNo}</div>
            <div><span className={styles.billMetaLabel}>BILL DATE</span>: {formatDate(bill.billDate)}</div>
            <div><span className={styles.billMetaLabel}>P.O.NO</span>: {bill.poNumber}</div>
            <div><span className={styles.billMetaLabel}>HSN/SAC CODE</span>: {HSN_SAC_CODE}</div>
          </div>
        </div>

        <div className={styles.transportLine}>Transportation Charges of your materials under</div>

        {format === "summary" ? (
          <table className={`${styles.table} ${styles.summaryTable}`}>
            <thead>
              <tr>
                <th>SL NO</th>
                <th>FROM</th>
                <th>DESTINATION</th>
                <th>CONSIGNOR</th>
                <th>{weightHeading(bill.weightBasis)}</th>
                <th>{rateHeading(lines)}</th>
                <th>FREIGHT</th>
              </tr>
            </thead>
            <tbody>
              {summaryRows.map((row, index) => (
                <tr key={`${row.from}|${row.to}|${row.consignor}|${row.rate}`}>
                  <td>{index + 1}</td>
                  <td>{row.from}</td>
                  <td>{row.to}</td>
                  <td>{partyPrintName(row.consignor)}</td>
                  <td>{weightText(row.weight)} &nbsp;MT</td>
                  <td>{row.rate.toFixed(2)}</td>
                  <td>{rupees(row.freight)}</td>
                </tr>
              ))}
              <ChargeRows charges={charges} lines={lines} colSpan={6} amount={rupees} />
            </tbody>
          </table>
        ) : (
          <LrTable lines={lines} bill={bill} format={format} charges={charges} />
        )}

        <div className={styles.totalsRow} data-keep="">
          <div className={styles.notesBlock}>
            {billingParty?.vendorCode ? <div>Vendor Code : {billingParty.vendorCode}</div> : null}
            <div>As Per P.O. Copy Attached</div>
            <div>ENCL : DELIVERY CHALLAN</div>
            <div>GST IS PAYABLE BY YOU</div>
            <div className={styles.receiptsRow}>
              <span>Rto&nbsp; Penalty Receipt</span>
              <span>Unloading Receipts</span>
              <span>Union Receipts</span>
            </div>
          </div>

          <table className={styles.totalsTable}>
            <tbody>
              <tr><td>TOTAL:</td><td>{rupees(bill.totalFreight)}</td></tr>
              {charges.length > 0 ? <tr><td>EXTRA CHARGES:</td><td>{rupees(chargesTotal(charges))}</td></tr> : null}
              <tr><td>GST&nbsp; :</td><td>By Party</td></tr>
              <tr><td>GRAND TOTAL :</td><td>{rupees(bill.grandTotal)}</td></tr>
            </tbody>
          </table>
        </div>

        <div className={styles.lrCountRow} data-keep="">
          <span>No of Lrs. {lrCount}</span>
          <span>Total {countInWords(lines.length)}</span>
        </div>

        <div className={styles.amountInWordsRow} data-keep="">TOTAL&nbsp; Rs: {amountInWordsWithPaise(bill.grandTotal)}</div>
        <div className={styles.rule} />
        <div className={styles.eoeLine}>E&amp;O.E</div>

        <div className={styles.certifyBox} data-keep="">
          We hereby certify that we have not availed credit of Input Tax charged on Goods &amp; Services
          used in supplying the service under the provision of GST Act
          <span className={styles.certifyStrong}>
            . Tax is Payable on Reverse Charge: ( YES/NO ).In case there is any change in the above , we
            shall inform you of the same in writing on our own. We are registered under &ldquo;GTA BY
            ROAD&rdquo; and exempted from issuing E-Invoice.
          </span>
        </div>

        {showBank && company?.accountNumber ? (
          <div className={styles.bankBlock} data-keep="">
            <div>BANK ACCOUNT DETAILS :-</div>
            <div>BANK NAME : {company.bankName}{company.bankBranch ? `, ${company.bankBranch}` : ""}</div>
            <div>BANK A/C : {company.accountNumber}, IFSC CODE : {company.ifsc}</div>
          </div>
        ) : null}

        <div className={styles.signatureRow} data-keep="">
          <div>Prepared By</div>
          <div>Checked By</div>
          <div className={styles.signatoryBlock}>
            <div className={styles.signatoryTitle}>For {companyName}</div>
            <div className={styles.signatureImagesRow}>
              {company?.signatureUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={company.signatureUrl} alt="Signature" className={styles.signatureImg} crossOrigin="anonymous" />
              )}
              {company?.stampUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={company.stampUrl} alt="Company stamp" className={styles.stampImg} crossOrigin="anonymous" />
              )}
            </div>
            <div className={styles.signatoryTitle}>Authorized Signatory</div>
          </div>
        </div>
      </div>

      {/* ================= PAGE 2 — LR DETAILS (summary format) ================= */}
      {format === "summary" ? (
        <div className={`${styles.sheet} ${styles.detailsSheet}`} data-bill-sheet="">
          <div className={styles.detailsHeading}>DETAILS OF BILL NO. {billNo}</div>
          <LrTable lines={lines} bill={bill} format={format} />
        </div>
      ) : null}
    </div>
  );
}
