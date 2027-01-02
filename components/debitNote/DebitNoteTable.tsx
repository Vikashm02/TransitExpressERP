"use client";

import { Eye, FilePlus2, Pencil, Trash2 } from "lucide-react";

import DataTable, { type DataTableColumn } from "@/components/common/DataTable";
import RelativeCreatedTime from "@/components/common/RelativeCreatedTime";
import type { DebitNoteRecord } from "@/components/services/debitNote.service";
import { canStaffEditRecord } from "@/lib/editWindow";
import { fullMoney } from "@/lib/shortMoney";
import { formatGstOption } from "@/lib/gstOptions";

interface DebitNoteTableProps {
  debitNotes: DebitNoteRecord[];
  loading?: boolean;
  pageSize?: number;
  onView: (debitNote: DebitNoteRecord) => void;
  onEdit: (debitNote: DebitNoteRecord) => void;
  onDelete: (debitNote: DebitNoteRecord) => void;
  /** Staff / Sub-User Access Control — hides Edit when the caller lacks
   * "debit_notes" edit permission. Defaults to `true` for existing
   * call sites. */
  canEdit?: boolean;
  /** Delete is Creator-only (migration 048). */
  canDelete?: boolean;
  /** Creator/Admin bypass for the 48-hour staff edit window (matches DB is_admin()). */
  isAdmin?: boolean;
}

export default function DebitNoteTable({
  debitNotes,
  loading,
  pageSize,
  onView,
  onEdit,
  onDelete,
  canEdit = true,
  canDelete = false,
  isAdmin = true,
}: DebitNoteTableProps) {
  const columns: DataTableColumn<DebitNoteRecord>[] = [
    { key: "debitNoteNumber", header: "Debit Note No.", sortable: true, className: "font-semibold whitespace-nowrap" },
    { key: "billingPartyName", header: "Billing Party", sortable: true, mobile: "full" },
    { key: "noteDate", header: "Date", sortable: true },
    {
      key: "amount",
      header: "Amount",
      align: "right",
      sortable: true,
      mobile: "summary",
      className: "whitespace-nowrap tabular-nums",
      render: (row) => fullMoney(row.amount),
    },
    {
      key: "gstPercentage",
      header: "GST",
      align: "right",
      render: (row) => formatGstOption(row.gstPercentage),
    },
    {
      key: "totalAmount",
      header: "Total",
      align: "right",
      sortable: true,
      mobile: "summary",
      className: "font-semibold whitespace-nowrap tabular-nums",
      render: (row) => fullMoney(row.totalAmount),
    },
    {
      key: "created_at",
      header: "Created",
      sortable: true,
      sortAccessor: (row) => row.created_at ?? "",
      render: (row) => <RelativeCreatedTime value={row.created_at} />,
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={debitNotes}
      rowKey={(row) => row.id}
      avatar={(row) => ({ id: row.billingPartyId, name: row.billingPartyName })}
      loading={loading}
      emptyTitle="No debit notes found"
      emptyDescription="Create a Debit Note to record an amount debited against a Billing Party."
      emptyIcon={FilePlus2}
      sortable
      defaultSort={{ key: "noteDate", direction: "desc" }}
      pageSize={pageSize}
      actions={[
        {
          label: "View",
          icon: Eye,
          variant: "outline",
          onClick: onView,
        },
        {
          label: "Edit",
          icon: Pencil,
          variant: "outline",
          onClick: onEdit,
          hidden: (row) => !canStaffEditRecord(isAdmin, canEdit, row),
        },
        {
          label: "Delete",
          icon: Trash2,
          variant: "destructive",
          onClick: onDelete,
          hidden: () => !canDelete,
        },
      ]}
    />
  );
}
