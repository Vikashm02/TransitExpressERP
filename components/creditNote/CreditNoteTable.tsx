"use client";

import { Eye, FileMinus2, Pencil, Trash2 } from "lucide-react";

import DataTable, { type DataTableColumn } from "@/components/common/DataTable";
import RelativeCreatedTime from "@/components/common/RelativeCreatedTime";
import type { CreditNoteRecord } from "@/components/services/creditNote.service";
import { canStaffEditRecord } from "@/lib/editWindow";
import { fullMoney } from "@/lib/shortMoney";

interface CreditNoteTableProps {
  creditNotes: CreditNoteRecord[];
  loading?: boolean;
  pageSize?: number;
  onView: (creditNote: CreditNoteRecord) => void;
  onEdit: (creditNote: CreditNoteRecord) => void;
  onDelete: (creditNote: CreditNoteRecord) => void;
  /** Staff / Sub-User Access Control — hides Edit when the caller lacks
   * "credit_notes" edit permission. Defaults to `true` for existing
   * call sites. */
  canEdit?: boolean;
  /** Delete is Creator-only (migration 048). */
  canDelete?: boolean;
  /** Creator/Admin bypass for the 48-hour staff edit window (matches DB is_admin()). */
  isAdmin?: boolean;
}

export default function CreditNoteTable({
  creditNotes,
  loading,
  pageSize,
  onView,
  onEdit,
  onDelete,
  canEdit = true,
  canDelete = false,
  isAdmin = true,
}: CreditNoteTableProps) {
  const columns: DataTableColumn<CreditNoteRecord>[] = [
    { key: "creditNoteNumber", header: "Credit Note No.", sortable: true, className: "font-semibold whitespace-nowrap" },
    { key: "billingPartyName", header: "Billing Party", sortable: true, mobile: "full" },
    { key: "noteDate", header: "Date", sortable: true },
    {
      key: "billNumbers",
      header: "Against Bill",
      sortable: true,
      sortAccessor: (row) => row.billNumbers[0] ?? "",
      mobile: "full",
      render: (row) =>
        row.billNumbers.length > 0 ? (
          <span className="flex flex-wrap gap-1">
            {row.billNumbers.map((number) => (
              <span key={number} className="rounded-md bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary tabular-nums">
                {number}
              </span>
            ))}
          </span>
        ) : (
          <span className="text-sm font-normal text-muted-foreground">Not added</span>
        ),
    },
    {
      key: "amount",
      header: "Amount received",
      align: "right",
      sortable: true,
      mobile: "summary",
      className: "font-semibold whitespace-nowrap tabular-nums",
      render: (row) => fullMoney(row.amount),
    },
    {
      key: "deduction",
      header: "Deduction",
      align: "right",
      mobile: "summary",
      className: "whitespace-nowrap tabular-nums",
      render: (row) => (row.deduction > 0 ? fullMoney(row.deduction) : null),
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
      data={creditNotes}
      rowKey={(row) => row.id}
      avatar={(row) => ({ id: row.billingPartyId, name: row.billingPartyName })}
      loading={loading}
      emptyTitle="No credit notes found"
      emptyDescription="Create a Credit Note when a party pays, or choose All above."
      emptyIcon={FileMinus2}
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
