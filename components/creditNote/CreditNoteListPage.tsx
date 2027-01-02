"use client";

import { useEffect, useMemo, useState } from "react";
import { createdOnColumn, exportCsv, type ExportColumn } from "@/lib/exportColumns";
import { matchesListSearch } from "@/lib/listSearch";
import { noteMonths } from "@/lib/billingOverview";
import { fullMoney, shortMoney } from "@/lib/shortMoney";
import { toast } from "sonner";
import { getUserFacingError } from "@/lib/errors/getUserFacingError";
import { FileDown, FileMinus2, Upload } from "lucide-react";

import PageHeader from "@/components/ui/PageHeader";
import MonthBars from "@/components/common/MonthBars";
import MonthChips from "@/components/common/MonthChips";
import SearchToolbar from "@/components/common/SearchToolbar";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import CreditNoteDialog, { type CreditNoteDialogMode } from "./CreditNoteDialog";
import CreditNoteBulkUploadDialog from "./CreditNoteBulkUploadDialog";
import CreditNoteTable from "./CreditNoteTable";
import type { CreditNote } from "./creditNote.schema";
import { downloadCreditNoteUploadTemplate } from "./creditNoteBulkUpload";

import {
  createCreditNote,
  deleteCreditNote,
  generateCreditNoteNumber,
  getCreditNotes,
  updateCreditNote,
  type CreditNoteRecord,
} from "@/components/services/creditNote.service";
import { getBillingParty } from "@/components/services/billingParty.service";
import { useAuth } from "@/lib/auth/AuthProvider";
import { STAFF_EDIT_WINDOW_EXPIRED_MESSAGE, canStaffEditRecord } from "@/lib/editWindow";

/** Export = Add/Edit form fields in form order (keep in sync with the form). */
const CREDIT_NOTE_EXPORT_COLUMNS: ExportColumn<CreditNoteRecord>[] = [
  { header: "Credit Note Number", value: (r) => r.creditNoteNumber },
  { header: "Billing Party", value: (r) => r.billingPartyName },
  { header: "Date", value: (r) => r.noteDate },
  { header: "Against Bill Number", value: (r) => r.billNumbers.join(", ") },
  { header: "Total Amount Received", value: (r) => r.amount },
  { header: "Discount / Deduction", value: (r) => r.deduction },
  { header: "GST (%)", value: (r) => r.gstPercentage },
  { header: "GST Amount", value: (r) => r.gstAmount },
  { header: "Net Credit", value: (r) => r.netAmount },
  { header: "Remarks", value: (r) => r.remarks },
  createdOnColumn((r) => r.created_at),
];

const PAGE_SIZE = 10;

export default function CreditNoteListPage() {
  const { hasPermission, isCreator, isAdmin } = useAuth();
  const canCreate = hasPermission("credit_notes", "create_view");
  const canEdit = hasPermission("credit_notes", "edit");

  const [creditNotes, setCreditNotes] = useState<CreditNoteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  /** "2026-12" = only notes dated in that month; "" = all. */
  const [month, setMonth] = useState("");

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<CreditNoteDialogMode>("create");
  const [activeCreditNote, setActiveCreditNote] = useState<CreditNoteRecord | null>(null);
  const [saving, setSaving] = useState(false);

  const [bulkUploadOpen, setBulkUploadOpen] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<CreditNoteRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    loadCreditNotes();
  }, []);

  async function loadCreditNotes() {
    try {
      setLoading(true);
      const data = await getCreditNotes();
      setCreditNotes(data);
    } catch (error) {
      console.error(error);
      toast.error("Unable to load credit notes.");
    } finally {
      setLoading(false);
    }
  }

  const filteredCreditNotes = useMemo(() => {
    const query = search.trim().toLowerCase();

    return creditNotes.filter((note) => {
      if (month && !note.noteDate.startsWith(month)) return false;
      if (!query) return true;
      return matchesListSearch(query, [note.creditNoteNumber, note.noteDate, note.billingPartyName, note.amount, note.deduction, note.netAmount, note.billNumbers.join(", "), note.remarks]);
    });
  }, [creditNotes, search, month]);

  const stats = useMemo(() => {
    const totalAmount = creditNotes.reduce((sum, note) => sum + note.amount, 0);
    const totalDeduction = creditNotes.reduce((sum, note) => sum + note.deduction, 0);
    const totalNet = creditNotes.reduce((sum, note) => sum + note.netAmount, 0);
    return { totalAmount, totalDeduction, totalNet };
  }, [creditNotes]);

  const months = useMemo(() => noteMonths(creditNotes.map((note) => ({ date: note.noteDate, amount: note.amount })), new Date()), [creditNotes]);
  const thisMonth = months[months.length - 1];
  const shownTotal = filteredCreditNotes.reduce((sum, note) => sum + note.amount, 0);

  function handleAdd() {
    setActiveCreditNote(null);
    setDialogMode("create");
    setDialogOpen(true);
  }

  function handleView(note: CreditNoteRecord) {
    setActiveCreditNote(note);
    setDialogMode("view");
    setDialogOpen(true);
  }

  function handleEdit(note: CreditNoteRecord) {
    if (!canStaffEditRecord(isAdmin, canEdit, note)) {
      toast.error(canEdit ? STAFF_EDIT_WINDOW_EXPIRED_MESSAGE : "You do not have permission to edit credit notes.");
      return;
    }
    setActiveCreditNote(note);
    setDialogMode("edit");
    setDialogOpen(true);
  }

  function handleDialogOpenChange(open: boolean) {
    setDialogOpen(open);
    if (!open) setActiveCreditNote(null);
  }

  async function handleSubmit(values: CreditNote) {
    try {
      setSaving(true);

      if (dialogMode === "edit" && activeCreditNote) {
        if (!canStaffEditRecord(isAdmin, canEdit, activeCreditNote)) {
          toast.error(STAFF_EDIT_WINDOW_EXPIRED_MESSAGE);
          return;
        }
        await updateCreditNote(activeCreditNote.id, values);
        toast.success(`Credit Note ${activeCreditNote.creditNoteNumber} updated successfully.`);
      } else {
        // Number is generated last, right before the insert, from the
        // selected Billing Party's Short Code + that party's own
        // Credit Note count — never a shared/global counter.
        const billingParty = await getBillingParty(values.billingPartyId);
        const creditNoteNumber = await generateCreditNoteNumber(billingParty);
        await createCreditNote({ ...values, creditNoteNumber });
        toast.success(`Credit Note ${creditNoteNumber} created successfully.`);
      }

      setDialogOpen(false);
      setActiveCreditNote(null);
      await loadCreditNotes();
    } catch (error) {
      console.error(error);
      toast.error(getUserFacingError(error, "Unable to save credit note."));
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;

    try {
      setDeleting(true);
      await deleteCreditNote(deleteTarget.id);
      toast.success(`Credit Note ${deleteTarget.creditNoteNumber} deleted.`);
      setDeleteTarget(null);
      await loadCreditNotes();
    } catch (error) {
      console.error(error);
      toast.error(getUserFacingError(error, "Unable to delete credit note."));
    } finally {
      setDeleting(false);
    }
  }

  function handleExport() {
    exportCsv("credit-notes", CREDIT_NOTE_EXPORT_COLUMNS, filteredCreditNotes);
  }


  async function handleDownloadTemplate() {
    try {
      await downloadCreditNoteUploadTemplate();
    } catch (error) {
      console.error(error);
      toast.error("Unable to generate the upload template.");
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Credit Note"
        buttonText="Create Credit Note"
        onAdd={handleAdd}
        showAddButton={canCreate}
        icon={FileMinus2}
        loading={loading && creditNotes.length === 0}
        total={{ label: "Total received", value: shortMoney(stats.totalAmount), title: fullMoney(stats.totalAmount) }}
        stats={[
          { label: "Credit notes", value: creditNotes.length },
          { label: "Deductions", value: shortMoney(stats.totalDeduction), title: fullMoney(stats.totalDeduction) },
          { label: "This month", value: shortMoney(thisMonth.total), title: fullMoney(thisMonth.total) },
        ]}
      >
        <MonthBars
          noun="credit notes"
          months={months}
          month={month}
          onMonthChange={setMonth}
          loading={loading && creditNotes.length === 0}
        />
      </PageHeader>

      <SearchToolbar
        search={search}
        onSearchChange={setSearch}
        placeholder="Search credit note no., bill no., party, date, amount"
        onRefresh={loadCreditNotes}
        onExport={handleExport}
        actions={[
          {
            key: "download-template",
            label: "Download Template",
            icon: FileDown,
            onClick: handleDownloadTemplate,
          },
          {
            key: "bulk-upload",
            label: "Bulk Upload",
            icon: Upload,
            onClick: () => setBulkUploadOpen(true),
          },
        ]}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthChips label="Show credit notes of" total={creditNotes.length} months={months} month={month} onMonthChange={setMonth} />
        {(search.trim() || month) && !loading && (
          <p className="text-sm whitespace-nowrap text-muted-foreground tabular-nums" title={fullMoney(shownTotal)}>
            {filteredCreditNotes.length.toLocaleString("en-IN")} found · {shortMoney(shownTotal)}
          </p>
        )}
      </div>

      <CreditNoteTable
        key={`${search.trim()}|${month}`}
        creditNotes={filteredCreditNotes}
        loading={loading}
        pageSize={PAGE_SIZE}
        onView={handleView}
        onEdit={handleEdit}
        onDelete={setDeleteTarget}
        canEdit={canEdit}
        canDelete={isCreator}
        isAdmin={isAdmin}
      />

      <CreditNoteDialog
        open={dialogOpen}
        onOpenChange={handleDialogOpenChange}
        mode={dialogMode}
        creditNote={activeCreditNote}
        loading={saving}
        onSubmit={handleSubmit}
      />

      <CreditNoteBulkUploadDialog
        open={bulkUploadOpen}
        onOpenChange={setBulkUploadOpen}
        onImported={loadCreditNotes}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete credit note?"
        description="Only this credit note is removed; the party’s ledger balance will change. This cannot be undone."
        confirmLabel="Delete"
        variant="destructive"
        loading={deleting}
        onConfirm={handleConfirmDelete}
      >
        {deleteTarget && (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-lg border bg-muted/40 p-3 text-left text-sm">
            <dt className="text-muted-foreground">Credit Note No.</dt>
            <dd className="font-semibold">{deleteTarget.creditNoteNumber}</dd>
            <dt className="text-muted-foreground">Party</dt>
            <dd className="font-medium break-words">{deleteTarget.billingPartyName || "—"}</dd>
            <dt className="text-muted-foreground">Date</dt>
            <dd className="font-medium tabular-nums">{deleteTarget.noteDate.split("-").reverse().join("-")}</dd>
            <dt className="text-muted-foreground">Amount</dt>
            <dd className="font-medium tabular-nums">{fullMoney(deleteTarget.amount)}</dd>
          </dl>
        )}
      </ConfirmDialog>
    </div>
  );
}
