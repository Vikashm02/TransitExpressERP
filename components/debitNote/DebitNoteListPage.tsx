"use client";

import { useEffect, useMemo, useState } from "react";
import { createdOnColumn, exportCsv, type ExportColumn } from "@/lib/exportColumns";
import { matchesListSearch } from "@/lib/listSearch";
import { noteMonths } from "@/lib/billingOverview";
import { fullMoney, shortMoney } from "@/lib/shortMoney";
import { toast } from "sonner";
import { getUserFacingError } from "@/lib/errors/getUserFacingError";
import { FileDown, FilePlus2, Upload } from "lucide-react";

import PageHeader from "@/components/ui/PageHeader";
import MonthBars from "@/components/common/MonthBars";
import MonthChips from "@/components/common/MonthChips";
import SearchToolbar from "@/components/common/SearchToolbar";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import DebitNoteDialog, { type DebitNoteDialogMode } from "./DebitNoteDialog";
import DebitNoteBulkUploadDialog from "./DebitNoteBulkUploadDialog";
import DebitNoteTable from "./DebitNoteTable";
import type { DebitNote } from "./debitNote.schema";
import { downloadDebitNoteUploadTemplate } from "./debitNoteBulkUpload";

import {
  createDebitNote,
  deleteDebitNote,
  generateDebitNoteNumber,
  getDebitNotes,
  updateDebitNote,
  type DebitNoteRecord,
} from "@/components/services/debitNote.service";
import { getBillingParty } from "@/components/services/billingParty.service";
import { useAuth } from "@/lib/auth/AuthProvider";
import { STAFF_EDIT_WINDOW_EXPIRED_MESSAGE, canStaffEditRecord } from "@/lib/editWindow";

/** Export = Add/Edit form fields in form order (keep in sync with the form). */
const DEBIT_NOTE_EXPORT_COLUMNS: ExportColumn<DebitNoteRecord>[] = [
  { header: "Debit Note Number", value: (r) => r.debitNoteNumber },
  { header: "Billing Party", value: (r) => r.billingPartyName },
  { header: "Date", value: (r) => r.noteDate },
  { header: "Amount", value: (r) => r.amount },
  { header: "GST (%)", value: (r) => r.gstPercentage },
  { header: "GST Amount", value: (r) => r.gstAmount },
  { header: "Total Amount", value: (r) => r.totalAmount },
  { header: "Remarks", value: (r) => r.remarks },
  createdOnColumn((r) => r.created_at),
];

const PAGE_SIZE = 10;

export default function DebitNoteListPage() {
  const { hasPermission, isCreator, isAdmin } = useAuth();
  const canCreate = hasPermission("debit_notes", "create_view");
  const canEdit = hasPermission("debit_notes", "edit");

  const [debitNotes, setDebitNotes] = useState<DebitNoteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  /** "2026-12" = only notes dated in that month; "" = all. */
  const [month, setMonth] = useState("");

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<DebitNoteDialogMode>("create");
  const [activeDebitNote, setActiveDebitNote] = useState<DebitNoteRecord | null>(null);
  const [saving, setSaving] = useState(false);

  const [bulkUploadOpen, setBulkUploadOpen] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<DebitNoteRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    loadDebitNotes();
  }, []);

  async function loadDebitNotes() {
    try {
      setLoading(true);
      const data = await getDebitNotes();
      setDebitNotes(data);
    } catch (error) {
      console.error(error);
      toast.error("Unable to load debit notes.");
    } finally {
      setLoading(false);
    }
  }

  const filteredDebitNotes = useMemo(() => {
    const query = search.trim().toLowerCase();

    return debitNotes.filter((note) => {
      if (month && !note.noteDate.startsWith(month)) return false;
      if (!query) return true;
      return matchesListSearch(query, [note.debitNoteNumber, note.noteDate, note.billingPartyName, note.amount, note.gstPercentage, note.totalAmount]);
    });
  }, [debitNotes, search, month]);

  const stats = useMemo(() => {
    const totalAmount = debitNotes.reduce((sum, note) => sum + note.amount, 0);
    const totalGst = debitNotes.reduce((sum, note) => sum + note.gstAmount, 0);
    const totalAmountWithGst = debitNotes.reduce((sum, note) => sum + note.totalAmount, 0);
    return { totalAmount, totalGst, totalAmountWithGst };
  }, [debitNotes]);

  const months = useMemo(() => noteMonths(debitNotes.map((note) => ({ date: note.noteDate, amount: note.totalAmount })), new Date()), [debitNotes]);
  const thisMonth = months[months.length - 1];
  const shownTotal = filteredDebitNotes.reduce((sum, note) => sum + note.totalAmount, 0);

  function handleAdd() {
    setActiveDebitNote(null);
    setDialogMode("create");
    setDialogOpen(true);
  }

  function handleView(note: DebitNoteRecord) {
    setActiveDebitNote(note);
    setDialogMode("view");
    setDialogOpen(true);
  }

  function handleEdit(note: DebitNoteRecord) {
    if (!canStaffEditRecord(isAdmin, canEdit, note)) {
      toast.error(canEdit ? STAFF_EDIT_WINDOW_EXPIRED_MESSAGE : "You do not have permission to edit debit notes.");
      return;
    }
    setActiveDebitNote(note);
    setDialogMode("edit");
    setDialogOpen(true);
  }

  function handleDialogOpenChange(open: boolean) {
    setDialogOpen(open);
    if (!open) setActiveDebitNote(null);
  }

  async function handleSubmit(values: DebitNote) {
    try {
      setSaving(true);

      if (dialogMode === "edit" && activeDebitNote) {
        if (!canStaffEditRecord(isAdmin, canEdit, activeDebitNote)) {
          toast.error(STAFF_EDIT_WINDOW_EXPIRED_MESSAGE);
          return;
        }
        await updateDebitNote(activeDebitNote.id, values);
        toast.success(`Debit Note ${activeDebitNote.debitNoteNumber} updated successfully.`);
      } else {
        // Number is generated last, right before the insert, from the
        // selected Billing Party's Short Code + that party's own
        // Debit Note count — never a shared/global counter.
        const billingParty = await getBillingParty(values.billingPartyId);
        const debitNoteNumber = await generateDebitNoteNumber(billingParty);
        await createDebitNote({ ...values, debitNoteNumber });
        toast.success(`Debit Note ${debitNoteNumber} created successfully.`);
      }

      setDialogOpen(false);
      setActiveDebitNote(null);
      await loadDebitNotes();
    } catch (error) {
      console.error(error);
      toast.error(getUserFacingError(error, "Unable to save debit note."));
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;

    try {
      setDeleting(true);
      await deleteDebitNote(deleteTarget.id);
      toast.success(`Debit Note ${deleteTarget.debitNoteNumber} deleted.`);
      setDeleteTarget(null);
      await loadDebitNotes();
    } catch (error) {
      console.error(error);
      toast.error(getUserFacingError(error, "Unable to delete debit note."));
    } finally {
      setDeleting(false);
    }
  }

  function handleExport() {
    exportCsv("debit-notes", DEBIT_NOTE_EXPORT_COLUMNS, filteredDebitNotes);
  }


  async function handleDownloadTemplate() {
    try {
      await downloadDebitNoteUploadTemplate();
    } catch (error) {
      console.error(error);
      toast.error("Unable to generate the upload template.");
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Debit Note"
        buttonText="Create Debit Note"
        onAdd={handleAdd}
        showAddButton={canCreate}
        icon={FilePlus2}
        loading={loading && debitNotes.length === 0}
        total={{ label: "Total amount", value: shortMoney(stats.totalAmountWithGst), title: fullMoney(stats.totalAmountWithGst) }}
        stats={[
          { label: "Debit notes", value: debitNotes.length },
          { label: "GST", value: shortMoney(stats.totalGst), title: fullMoney(stats.totalGst) },
          { label: "This month", value: shortMoney(thisMonth.total), title: fullMoney(thisMonth.total) },
        ]}
      >
        <MonthBars
          noun="debit notes"
          months={months}
          month={month}
          onMonthChange={setMonth}
          loading={loading && debitNotes.length === 0}
        />
      </PageHeader>

      <SearchToolbar
        search={search}
        onSearchChange={setSearch}
        placeholder="Search debit note no., party, date, amount"
        onRefresh={loadDebitNotes}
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
        <MonthChips label="Show debit notes of" total={debitNotes.length} months={months} month={month} onMonthChange={setMonth} />
        {(search.trim() || month) && !loading && (
          <p className="text-sm whitespace-nowrap text-muted-foreground tabular-nums" title={fullMoney(shownTotal)}>
            {filteredDebitNotes.length.toLocaleString("en-IN")} found · {shortMoney(shownTotal)}
          </p>
        )}
      </div>

      <DebitNoteTable
        key={`${search.trim()}|${month}`}
        debitNotes={filteredDebitNotes}
        loading={loading}
        pageSize={PAGE_SIZE}
        onView={handleView}
        onEdit={handleEdit}
        onDelete={setDeleteTarget}
        canEdit={canEdit}
        canDelete={isCreator}
        isAdmin={isAdmin}
      />

      <DebitNoteDialog
        open={dialogOpen}
        onOpenChange={handleDialogOpenChange}
        mode={dialogMode}
        debitNote={activeDebitNote}
        loading={saving}
        onSubmit={handleSubmit}
      />

      <DebitNoteBulkUploadDialog
        open={bulkUploadOpen}
        onOpenChange={setBulkUploadOpen}
        onImported={loadDebitNotes}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete debit note?"
        description="Only this debit note is removed. This cannot be undone."
        confirmLabel="Delete"
        variant="destructive"
        loading={deleting}
        onConfirm={handleConfirmDelete}
      >
        {deleteTarget && (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-lg border bg-muted/40 p-3 text-left text-sm">
            <dt className="text-muted-foreground">Debit Note No.</dt>
            <dd className="font-semibold">{deleteTarget.debitNoteNumber}</dd>
            <dt className="text-muted-foreground">Party</dt>
            <dd className="font-medium break-words">{deleteTarget.billingPartyName || "—"}</dd>
            <dt className="text-muted-foreground">Date</dt>
            <dd className="font-medium tabular-nums">{deleteTarget.noteDate.split("-").reverse().join("-")}</dd>
            <dt className="text-muted-foreground">Total Amount</dt>
            <dd className="font-medium tabular-nums">{fullMoney(deleteTarget.totalAmount)}</dd>
          </dl>
        )}
      </ConfirmDialog>
    </div>
  );
}
