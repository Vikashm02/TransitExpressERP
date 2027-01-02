"use client";

import { Pencil, Trash2, Truck } from "lucide-react";

import DataTable, { type DataTableColumn } from "@/components/common/DataTable";
import RelativeCreatedTime from "@/components/common/RelativeCreatedTime";
import type { TransporterRecord } from "@/components/services/transporter.service";

interface TransporterTableProps {
  transporters: TransporterRecord[];
  loading?: boolean;
  pageSize?: number;
  onEdit: (transporter: TransporterRecord) => void;
  onDelete: (transporter: TransporterRecord) => void;
  /** Delete is Creator-only (migrations 047/048). */
  canDelete?: boolean;
}

export default function TransporterTable({
  transporters,
  loading,
  pageSize,
  onEdit,
  onDelete,
  canDelete = false,
}: TransporterTableProps) {
  const columns: DataTableColumn<TransporterRecord>[] = [
    { key: "transporterName", header: "Transporter", sortable: true, className: "font-medium" },
    { key: "code", header: "Code", sortable: true, width: "10%" },
    { key: "transporterType", header: "Type", sortable: true },
    { key: "contactPerson", header: "Contact Person" },
    { key: "mobile", header: "Mobile" },
    { key: "gstin", header: "GSTIN" },
    { key: "paymentTerm", header: "Payment Term", sortable: true },
    { key: "status", header: "Status", type: "status", sortable: true },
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
      data={transporters}
      rowKey={(row) => row.id}
      avatar={(row) => ({ id: row.id, name: row.transporterName })}
      loading={loading}
      emptyTitle="No transporters found"
      emptyDescription="Add your first transporter to get started."
      emptyIcon={Truck}
      sortable
      defaultSort={{ key: "transporterName", direction: "asc" }}
      pageSize={pageSize}
      actions={[
        {
          label: "Edit",
          icon: Pencil,
          variant: "outline",
          onClick: onEdit,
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
