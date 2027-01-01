"use client";

import { useEffect, useMemo, useState } from "react";
import { BILL_SORTS, billingMonths, sortBills, type BillSort } from "@/lib/billingOverview";
import { fullMoney, shortMoney } from "@/lib/shortMoney";
import { cn } from "@/lib/utils";
import { createdOnColumn, exportCsv, type ExportColumn } from "@/lib/exportColumns";
import { matchesListSearch } from "@/lib/listSearch";
import { toast } from "sonner";
import { getUserFacingError } from "@/lib/errors/getUserFacingError";
import { Download, FileDown, RotateCw, Search, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import BillDialog from "./BillDialog";
import EditBillDialog from "./EditBillDialog";
import type { BillCharge } from "./billCharges";
import ShareBillDialog from "./ShareBillDialog";
import BillingBulkUploadDialog from "./BillingBulkUploadDialog";
import BillingOverview from "./BillingOverview";
import BillingTable from "./BillingTable";
import type { Bill } from "./billing.schema";
import { downloadBillingUploadTemplate } from "./billingBulkUpload";

import {
  createBill,
  deleteBill,
  getBills,
  type BillLineInput,
  type BillRecord,
} from "@/components/services/billing.service";
import { getCompany, saveInvoiceRunningNumber } from "@/components/services/company.service";
import { getLRs, updateLR } from "@/components/services/lr.service";
import { useAuth } from "@/lib/auth/AuthProvider";
import { STAFF_EDIT_WINDOW_EXPIRED_MESSAGE, canStaffEditRecord } from "@/lib/editWindow";

/** Export = Add/Edit form fields in form order (keep in sync with the form). */
const BILL_EXPORT_COLUMNS: ExportColumn<BillRecord>[] = [
  { header: "Billing Party", value: (r) => r.billingPartyName },
  { header: "PO Number", value: (r) => r.poNumber },
  { header: "Bill Number", value: (r) => r.billNumber },
  { header: "Bill Date", value: (r) => r.billDate },
  { header: "No. of LRs", value: (r) => r.lrCount },
  { header: "Weight Basis", value: (r) => (r.weightBasis === "loading" ? "Loading" : r.weightBasis === "unloading" ? "Unloading" : "") },
  { header: "Total Weight", value: (r) => r.totalWeight },
  { header: "Total Freight", value: (r) => r.totalFreight },
  { header: "Extra Charges", value: (r) => Math.round((r.grandTotal - r.totalFreight) * 100) / 100 },
  { header: "Grand Total", value: (r) => r.grandTotal },
  createdOnColumn((r) => r.created_at),
];

const PAGE_SIZE = 10;

export default function BillingListPage() {
  const { hasPermission, isCreator, isAdmin } = useAuth();
  const canCreate = hasPermission("billing", "create_view");
  const canEdit = hasPermission("billing", "edit");
  const canDelete = isCreator;

  const [bills, setBills] = useState<BillRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  /** "2026-12" = only bills dated in that month; "" = all. */
  const [month, setMonth] = useState("");
  const [sort, setSort] = useState<BillSort>("date-desc");
  const [page, setPage] = useState(1);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [editTarget, setEditTarget] = useState<BillRecord | null>(null);
  const [editOpen, setEditOpen] = useState(false);

  const [shareBillId, setShareBillId] = useState<number | null>(null);
  const [shareOpen, setShareOpen] = useState(false);

  const [bulkUploadOpen, setBulkUploadOpen] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<BillRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    loadBills();
  }, []);

  async function loadBills() {
    try {
      setLoading(true);
      const data = await getBills();
      setBills(data);
    } catch (error) {
      console.error(error);
      toast.error("Unable to load bills.");
    } finally {
      setLoading(false);
    }
  }

  const filteredBills = useMemo(() => {
    const query = search.trim().toLowerCase();

    const matching = bills.filter((bill) => {
      if (month && !bill.billDate.startsWith(month)) return false;
      if (!query) return true;

      return matchesListSearch(query, [bill.billNumber, bill.billDate, bill.billingPartyName, bill.lrCount, bill.grandTotal]);
    });
    return sortBills(matching, sort);
  }, [bills, search, month, sort]);

  const shownTotal = useMemo(() => filteredBills.reduce((sum, bill) => sum + bill.grandTotal, 0), [filteredBills]);

  const stats = useMemo(() => {
    const totalFreight = bills.reduce((sum, bill) => sum + bill.grandTotal, 0);
    const totalLrs = bills.reduce((sum, bill) => sum + bill.lrCount, 0);
    return { totalFreight, totalLrs };
  }, [bills]);

  const months = useMemo(() => billingMonths(bills, new Date()), [bills]);
  const thisMonth = months[months.length - 1];
  const lastMonth = months[months.length - 2];
  const otherMonth = months.find((item) => item.key === month && item !== thisMonth && item !== lastMonth);
  const chips = [
    { key: "", label: "All", count: bills.length },
    { key: thisMonth.key, label: "This month", count: thisMonth.count },
    { key: lastMonth.key, label: "Last month", count: lastMonth.count },
    ...(otherMonth ? [{ key: otherMonth.key, label: otherMonth.fullLabel, count: otherMonth.count }] : []),
  ];

  // Anything that changes which bills are listed goes back to the first page.
  function handleSearchChange(value: string) {
    setSearch(value);
    setPage(1);
  }

  function handleMonthChange(value: string) {
    setMonth(value);
    setPage(1);
  }

  function handleSortChange(value: BillSort) {
    setSort(value);
    setPage(1);
  }

  function handleAdd() {
    setDialogOpen(true);
  }

  function handleView(bill: BillRecord) {
    window.open(`/billing/${bill.id}/print`, "_blank", "noopener,noreferrer");
  }

  function handleEdit(bill: BillRecord) {
    if (!canStaffEditRecord(isAdmin, canEdit, bill)) {
      toast.error(canEdit ? STAFF_EDIT_WINDOW_EXPIRED_MESSAGE : "You do not have permission to edit bills.");
      return;
    }
    setEditTarget(bill);
    setEditOpen(true);
  }

  function handleEditOpenChange(open: boolean) {
    setEditOpen(open);
    if (!open) setEditTarget(null);
  }

  function handlePrint(bill: BillRecord) {
    window.open(`/billing/${bill.id}/print?autoprint=1`, "_blank", "noopener,noreferrer");
  }

  function handleShare(bill: BillRecord) {
    setShareBillId(bill.id);
    setShareOpen(true);
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;

    try {
      setDeleting(true);
      await deleteBill(deleteTarget.id);
      toast.success(`Bill ${deleteTarget.billNumber} deleted successfully.`);
      setDeleteTarget(null);
      await loadBills();
    } catch (error) {
      console.error(error);
      toast.error(getUserFacingError(error, "Unable to delete bill."));
    } finally {
      setDeleting(false);
    }
  }

  /** After a Bill is saved, every included LR is marked "Billed" — the
   * only field touched here. Reuses `updateLR()` with each LR's own full
   * record (unchanged) plus `status`, exactly like POD's
   * `markLRDelivered()` marks an LR "Delivered". No LR business logic,
   * calculations, or other fields are modified.
   *
   * `lrIds` are strings (`lrs.id` is `uuid` live, not `bigint`) —
   * `String(lr.id)` below is a no-op on `LRRecord.id`'s real runtime
   * value, just a type-safe way to compare it against `lrIds`. */
  async function markLRsBilled(lrIds: string[]) {
    const lrs = await getLRs();
    const targets = lrs.filter((lr) => lrIds.includes(String(lr.id)) && lr.status !== "Billed");
    // Best-effort: the Bill itself already saved. An old LR (e.g. past
    // the staff 48h edit window) must not fail the Bill creation.
    await Promise.all(
      targets.map((lr) =>
        updateLR(lr.id, { ...lr, status: "Billed" }).catch((error) => {
          console.warn("Linked LR could not be marked Billed.", error);
        })
      )
    );
  }

  async function handleSubmit(values: Bill, lines: BillLineInput[], charges: BillCharge[]) {
    try {
      setSaving(true);

      // Automatic Bill Number generation: Invoice Prefix + zero-padded
      // next running number, both from Company Master Document Settings
      // — the exact same pattern LRListPage.tsx uses for LR Number. The
      // running number only advances after `createBill` actually
      // succeeds; a failed save never consumes a number.
      const company = await getCompany();

      if (!company) {
        toast.error("Configure Company Settings (Invoice Prefix) before creating a Bill.");
        return;
      }

      const nextRunningNumber = (company.invoiceRunningNumber ?? 0) + 1;
      const billNumber = `${company.invoicePrefix}${String(nextRunningNumber).padStart(
        company.invoicePrefixLength || 4,
        "0"
      )}`;

      await createBill({ ...values, billNumber }, lines, charges);

      await saveInvoiceRunningNumber(company.id, nextRunningNumber);
      await markLRsBilled(values.lrIds);

      toast.success(`Bill ${billNumber} created successfully.`);
      setDialogOpen(false);
      await loadBills();
    } catch (error) {
      console.error(error);
      toast.error(getUserFacingError(error, "Unable to create bill."));
    } finally {
      setSaving(false);
    }
  }

  function handleExport() {
    exportCsv("bills", BILL_EXPORT_COLUMNS, filteredBills);
  }


  async function handleDownloadTemplate() {
    try {
      await downloadBillingUploadTemplate();
    } catch (error) {
      console.error(error);
      toast.error("Unable to generate the upload template.");
    }
  }

  const tools = [
    { label: "Refresh", icon: RotateCw, onClick: loadBills },
    { label: "Export", icon: Download, onClick: handleExport },
    { label: "Template", icon: FileDown, onClick: handleDownloadTemplate },
    { label: "Bulk Upload", icon: Upload, onClick: () => setBulkUploadOpen(true) },
  ];

  return (
    <div className="space-y-4">
      <BillingOverview
        loading={loading && bills.length === 0}
        totalBilled={stats.totalFreight}
        billCount={bills.length}
        lrCount={stats.totalLrs}
        months={months}
        month={month}
        onMonthChange={handleMonthChange}
        showCreate={canCreate}
        onCreate={handleAdd}
      />

      <div className="erp-panel flex flex-col gap-3 p-3 lg:flex-row lg:items-center">
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-11 pl-10 lg:h-10"
            value={search}
            aria-label="Search bills"
            placeholder="Search bill no., party, date, amount"
            onChange={(event) => handleSearchChange(event.target.value)}
          />
        </div>
        <div className="grid grid-cols-4 gap-2 lg:flex">
          {tools.map(({ label, icon: Icon, onClick }) => (
            <Button
              key={label}
              variant="outline"
              onClick={onClick}
              className="h-auto min-h-13 flex-col gap-1 px-1 text-[0.7rem] lg:h-10 lg:min-h-10 lg:flex-row lg:gap-2 lg:px-3 lg:text-sm"
            >
              <Icon />
              {label}
            </Button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div role="group" aria-label="Show bills of" className="flex flex-wrap gap-2">
          {chips.map(({ key, label, count }) => (
            <button
              key={key || "all"}
              type="button"
              aria-pressed={month === key}
              onClick={() => handleMonthChange(key)}
              className={cn(
                "inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                month === key
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card text-foreground hover:border-primary/40 hover:bg-primary/5"
              )}
            >
              {label}
              <span className="text-xs tabular-nums opacity-75">{count.toLocaleString("en-IN")}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm whitespace-nowrap text-muted-foreground tabular-nums" title={fullMoney(shownTotal)}>
            {(search.trim() || month) && !loading ? `${filteredBills.length.toLocaleString("en-IN")} found · ${shortMoney(shownTotal)}` : ""}
          </p>
          <select
            aria-label="Sort bills"
            className="h-9 rounded-md border border-input bg-card px-2 text-sm"
            value={sort}
            onChange={(event) => handleSortChange(event.target.value as BillSort)}
          >
            {BILL_SORTS.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
          </select>
        </div>
      </div>

      <BillingTable
        bills={filteredBills}
        loading={loading}
        page={page}
        onPageChange={setPage}
        pageSize={PAGE_SIZE}
        filtered={Boolean(search.trim() || month)}
        onView={handleView}
        onEdit={handleEdit}
        onPrint={handlePrint}
        onShare={handleShare}
        onDelete={setDeleteTarget}
        canEdit={canEdit}
        canDelete={canDelete}
        isAdmin={isAdmin}
      />

      <BillDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        loading={saving}
        onSubmit={handleSubmit}
      />

      <EditBillDialog
        open={editOpen}
        onOpenChange={handleEditOpenChange}
        bill={editTarget}
        onSaved={loadBills}
      />

      <ShareBillDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        billId={shareBillId}
      />

      <BillingBulkUploadDialog
        open={bulkUploadOpen}
        onOpenChange={setBulkUploadOpen}
        onImported={loadBills}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete bill"
        description={
          deleteTarget
            ? `Are you sure you want to delete Bill "${deleteTarget.billNumber}"? This action cannot be undone.`
            : undefined
        }
        confirmLabel="Delete"
        variant="destructive"
        loading={deleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
