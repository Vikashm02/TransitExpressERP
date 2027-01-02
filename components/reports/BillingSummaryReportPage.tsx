"use client";

import { useEffect, useRef, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import { fullMoney, shortMoney } from "@/lib/shortMoney";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { Download, IndianRupee, ReceiptIndianRupee, Share2 } from "lucide-react";
import { format } from "date-fns";

import { Button } from "@/components/ui/button";
import FormField from "@/components/ui/FormField";
import FormDatePicker from "@/components/ui/FormDatePicker";
import StatCard from "@/components/ui/StatCard";
import DataTable, { type DataTableColumn } from "@/components/common/DataTable";
import { BillingPartySearchBox } from "@/components/lookup/searchBoxes";
import BillingSummaryPrintView from "./BillingSummaryPrintView";
import ReportExportDialog from "./ReportExportDialog";

import {
  getBillingSummaryReport,
  type BillingSummaryReport,
  type BillingSummaryRow,
} from "@/components/services/reports.service";
import { getCompany, type CompanyRecord } from "@/components/services/company.service";
import type { BillingPartyRecord } from "@/components/services/billingParty.service";
import {
  renderElementToPdfFile,
  buildReportExcelFile,
  sanitizeFileNameSegment,
  REPORT_AMOUNT_FORMAT,
} from "@/lib/reportExport";

export default function BillingSummaryReportPage() {
  const [billingParty, setBillingParty] = useState<BillingPartyRecord | null>(null);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const [company, setCompany] = useState<CompanyRecord | null>(null);
  const [report, setReport] = useState<BillingSummaryReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [exportDialog, setExportDialog] = useState<"download" | "share" | null>(null);
  const [mounted, setMounted] = useState(false);

  const captureRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
    handleRun();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleRun() {
    try {
      setLoading(true);

      const [reportData, companyData] = await Promise.all([
        getBillingSummaryReport({
          billingPartyId: billingParty?.id,
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
        }),
        getCompany(),
      ]);

      setReport(reportData);
      setCompany(companyData);
    } catch (error) {
      console.error(error);
      toast.error("Unable to load the Billing Summary report.");
    } finally {
      setLoading(false);
    }
  }

  function handleClearBillingParty() {
    setBillingParty(null);
  }

  const billingPartyLabel = billingParty?.name ?? "All Billing Parties";

  const columns: DataTableColumn<BillingSummaryRow>[] = [
    { key: "billingPartyName", header: "Billing Party", sortable: true, className: "font-medium" },
    { key: "billCount", header: "No. of Bills", align: "right", sortable: true },
    {
      key: "totalBillingAmount",
      header: "Total Billing Amount",
      align: "right",
      sortable: true,
      className: "whitespace-nowrap tabular-nums",
      render: (row) => fullMoney(row.totalBillingAmount),
    },
    {
      key: "amountReceived",
      header: "Amount Received",
      align: "right",
      sortable: true,
      className: "whitespace-nowrap tabular-nums",
      render: (row) => fullMoney(row.amountReceived),
    },
    {
      key: "outstandingAmount",
      header: "Outstanding Amount",
      align: "right",
      sortable: true,
      className: "whitespace-nowrap tabular-nums",
      render: (row) => fullMoney(row.outstandingAmount),
    },
  ];

  async function buildPdfFile(): Promise<File> {
    if (!captureRef.current || !report) throw new Error("Nothing to export.");

    const fileName = `Billing-Summary-${sanitizeFileNameSegment(billingPartyLabel)}.pdf`;
    return renderElementToPdfFile(captureRef.current, fileName);
  }

  async function buildExcelFile(): Promise<File> {
    if (!report) throw new Error("Nothing to export.");

    const infoRows = [
      { label: "Billing Party", value: billingPartyLabel },
      { label: "From Date", value: report.fromDate || "All time" },
      { label: "To Date", value: report.toDate || "Today" },
      { label: "Generated", value: format(new Date(), "dd MMM yyyy, hh:mm a") },
    ];

    return buildReportExcelFile<BillingSummaryRow>({
      title: "Billing Summary by Billing Party",
      infoRows,
      columns: [
        { header: "Billing Party", width: 28, value: (row) => row.billingPartyName },
        { header: "No. of Bills", width: 14, align: "right", value: (row) => row.billCount },
        {
          header: "Total Billing Amount",
          width: 20,
          align: "right",
          numFmt: REPORT_AMOUNT_FORMAT,
          value: (row) => row.totalBillingAmount,
        },
        {
          header: "Amount Received",
          width: 18,
          align: "right",
          numFmt: REPORT_AMOUNT_FORMAT,
          value: (row) => row.amountReceived,
        },
        {
          header: "Outstanding Amount",
          width: 18,
          align: "right",
          numFmt: REPORT_AMOUNT_FORMAT,
          value: (row) => row.outstandingAmount,
        },
      ],
      rows: report.rows,
      totalsRow: [
        "Total",
        report.totalBills,
        report.totalBillingAmount,
        report.totalAmountReceived,
        report.totalOutstanding,
      ],
      fileName: `Billing-Summary-${sanitizeFileNameSegment(billingPartyLabel)}.xlsx`,
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing Summary by Billing Party"
        subtitle="Number of Bills, Total Billing Amount, Amount Received, and Outstanding for every Billing Party."
        icon={ReceiptIndianRupee}
      />

      <div className="print:hidden space-y-5 rounded-xl border bg-card p-6 shadow-sm">
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          <FormField
            label="Billing Party"
            htmlFor="billing-summary-billing-party"
            hint="Leave blank for All Billing Parties."
          >
            <div className="flex gap-3">
              <BillingPartySearchBox
                id="billing-summary-billing-party"
                placeholder="All Billing Parties"
                value={billingParty?.name ?? ""}
                onSelect={setBillingParty}
              />

              {billingParty && (
                <Button type="button" variant="ghost" onClick={handleClearBillingParty}>
                  Clear
                </Button>
              )}
            </div>
          </FormField>

          <FormDatePicker label="From Date" id="billing-summary-from-date" value={fromDate} onChange={setFromDate} />
          <FormDatePicker label="To Date" id="billing-summary-to-date" value={toDate} onChange={setToDate} />
        </div>

        <div className="flex justify-end">
          <Button onClick={handleRun} disabled={loading}>
            {loading ? "Loading..." : "Run Report"}
          </Button>
        </div>
      </div>

      {report && (
        <>
          <div className="print:hidden grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard icon={IndianRupee} title="Total Bills" value={report.totalBills} />
            <StatCard icon={IndianRupee} title="Total Billing Amount" value={shortMoney(report.totalBillingAmount)} valueTitle={fullMoney(report.totalBillingAmount)} />
            <StatCard icon={IndianRupee} title="Total Amount Received" value={shortMoney(report.totalAmountReceived)} valueTitle={fullMoney(report.totalAmountReceived)} />
            <StatCard icon={IndianRupee} title="Total Outstanding" value={shortMoney(report.totalOutstanding)} valueTitle={fullMoney(report.totalOutstanding)} />
          </div>

          <div className="print:hidden flex justify-end gap-2">
            <Button variant="outline" onClick={() => setExportDialog("download")}>
              <Download className="h-3.5 w-3.5" />
              Download
            </Button>
            <Button variant="outline" onClick={() => setExportDialog("share")}>
              <Share2 className="h-3.5 w-3.5" />
              Share
            </Button>
          </div>

          <div className="print:hidden">
            <DataTable
              columns={columns}
              data={report.rows}
              rowKey={(row) => row.billingPartyId}
              loading={loading}
              emptyTitle="No Billing Parties found"
              emptyIcon={IndianRupee}
              sortable
              defaultSort={{ key: "billingPartyName", direction: "asc" }}
              pageSize={10}
            />
          </div>
        </>
      )}

      <ReportExportDialog
        open={exportDialog !== null}
        onOpenChange={(next) => setExportDialog(next ? exportDialog : null)}
        variant={exportDialog ?? "download"}
        title={exportDialog === "share" ? "Share Report" : "Download Report"}
        shareTitle="Billing Summary by Billing Party"
        disabled={!report}
        buildPdfFile={buildPdfFile}
        buildExcelFile={buildExcelFile}
      />

      {mounted &&
        report &&
        createPortal(
          <div style={{ position: "fixed", top: 0, left: "-10000px", zIndex: -1 }}>
            <div ref={captureRef}>
              <BillingSummaryPrintView
                report={report}
                company={company}
                billingPartyLabel={billingPartyLabel}
                generatedAt={new Date()}
              />
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
