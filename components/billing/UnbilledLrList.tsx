"use client";

import { Button } from "@/components/ui/button";
import DataTable, { type DataTableColumn } from "@/components/common/DataTable";
import type { WeightBasis } from "@/lib/calculations/billingCalculations";
import BillLrFilterBar from "./BillLrFilterBar";
import { WEIGHT_BASIS_LABEL } from "./BillOptionsStep";
import BillRateFields from "./BillRateFields";
import { financialsRate, rateText } from "./billRates";
import type { SelectableRow, UnbilledLrs } from "./useUnbilledLrs";

interface UnbilledLrListProps {
  list: UnbilledLrs;
  weightBasis: WeightBasis | null;
  /** The list is one party's, so its name needs no column. */
  hasParty: boolean;
  loading: boolean;
  disabled?: boolean;
}

/** Search, POD filter and tick list of unbilled LRs, for Create Bill and Edit Bill. */
export default function UnbilledLrList({ list, weightBasis, hasParty, loading, disabled = false }: UnbilledLrListProps) {
  const columns: DataTableColumn<SelectableRow>[] = [
    {
      key: "select",
      header: "",
      width: "36px",
      render: (row) => (
        <input
          type="checkbox"
          aria-label={`Add ${row.lr.lrNumber} to the bill`}
          className="h-4 w-4 accent-primary disabled:cursor-not-allowed disabled:opacity-40"
          checked={list.selectedLrIds.has(String(row.lr.id))}
          disabled={!row.ready}
          onChange={() => list.toggleRow(row)}
        />
      ),
    },
    { key: "lrNumber", header: "LR No.", render: (row) => row.lr.lrNumber },
    { key: "lrDate", header: "LR Date", render: (row) => row.lr.lrDate },
    // Every row is the chosen party's, so its name only takes space once it is chosen.
    ...(hasParty
      ? []
      : [{ key: "billingParty", header: "Billing Party", render: (row: SelectableRow) => row.lr.customer || "—" }]),
    { key: "consignee", header: "Consignee", render: (row) => row.lr.consignee },
    {
      key: "route",
      header: "Route",
      render: (row) => `${row.lr.from || "—"} → ${row.lr.to || "—"}`,
    },
    { key: "vehicleNumber", header: "Vehicle", render: (row) => row.lr.vehicleNumber },
    {
      key: "financialsRate",
      mobile: "summary",
      header: "Financials Rate",
      render: (row) => {
        const saved = financialsRate(row.lr);
        return saved ? rateText(saved) : <span className="text-muted-foreground">Not added yet</span>;
      },
    },
    {
      key: "weight",
      mobile: "summary",
      header: weightBasis ? WEIGHT_BASIS_LABEL[weightBasis] : "Weight",
      align: "right",
      render: (row) => (row.ready ? row.weight.toFixed(2) : "—"),
    },
    {
      key: "rate",
      mobile: "summary",
      header: "Bill Rate",
      align: "right",
      // Typed only for the ticked LRs; the others show what they would get.
      render: (row) =>
        row.ready && list.selectedLrIds.has(String(row.lr.id)) ? (
          <BillRateFields
            compact
            name={row.lr.lrNumber}
            value={row.draft}
            onChange={(draft) => list.changeRate(row, draft)}
            disabled={disabled}
          />
        ) : row.typed ? rateText(row.typed) : "—",
    },
    {
      key: "freight",
      mobile: "summary",
      header: "Freight",
      align: "right",
      render: (row) =>
        row.ready ? (
          row.typed ? row.freight.toFixed(2) : "—"
        ) : (
          weightBasis ? <span className="text-xs font-medium text-warning">Pending POD</span> : "—"
        ),
    },
  ];

  return (
    <>
      {weightBasis === "unloading" && (
        <p className="text-sm text-muted-foreground">
          LRs marked &ldquo;Pending POD&rdquo; have no unloading weight yet. Enter the POD first to bill them.
        </p>
      )}

      <BillLrFilterBar
        search={list.lrSearch}
        onSearchChange={list.setLrSearch}
        podFilter={list.podFilter}
        onPodFilterChange={list.setPodFilter}
        total={list.selectableRows.length}
        withPod={list.selectableRows.filter((row) => row.hasPod).length}
      />

      {list.filtering && !loading && (
        <p role="status" className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          Showing {list.shownRows.length} of {list.selectableRows.length} LRs.
          {list.hiddenTicked > 0 && (
            <span className="font-medium text-foreground">
              {list.hiddenTicked} ticked {list.hiddenTicked === 1 ? "LR is" : "LRs are"} hidden but still on this bill.
            </span>
          )}
          <Button type="button" variant="link" className="h-auto p-0" onClick={list.showAll}>
            Show all
          </Button>
        </p>
      )}

      <DataTable
        columns={columns}
        data={list.shownRows}
        rowKey={(row) => row.lr.id}
        loading={loading}
        emptyTitle={list.filtering && list.selectableRows.length > 0 ? "No LR found" : "No unbilled LRs"}
        emptyDescription={list.filtering && list.selectableRows.length > 0
          ? "No unbilled LR in this list matches the search or POD filter."
          : hasParty
            ? "Every LR of this billing party has already been billed."
            : "Every LR has already been billed."}
        maxHeight="360px"
      />
    </>
  );
}
