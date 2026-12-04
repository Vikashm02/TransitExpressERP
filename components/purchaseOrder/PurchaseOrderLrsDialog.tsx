"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

import FormDialog from "@/components/ui/FormDialog";
import StatusBadge from "@/components/ui/StatusBadge";
import { getUserFacingError } from "@/lib/errors/getUserFacingError";
import {
  getPurchaseOrderLrs,
  type PurchaseOrderLrRow,
  type PurchaseOrderRecord,
} from "@/components/services/purchaseOrder.service";

interface PurchaseOrderLrsDialogProps {
  po: PurchaseOrderRecord | null;
  onOpenChange: (open: boolean) => void;
}

const weight = (value: number) => value.toLocaleString("en-IN", { maximumFractionDigits: 3 });

function LrTable({ rows }: { rows: PurchaseOrderLrRow[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[720px] text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-3 py-2">LR No.</th>
            <th className="px-3 py-2">Date</th>
            <th className="px-3 py-2">Consignor</th>
            <th className="px-3 py-2">Consignee</th>
            <th className="px-3 py-2">Vehicle</th>
            <th className="px-3 py-2">Route</th>
            <th className="px-3 py-2 text-right">Loading (MT)</th>
            <th className="px-3 py-2">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((lr) => (
            <tr key={lr.id} className={lr.countsInUsed ? "border-t" : "border-t text-muted-foreground"}>
              <td className="px-3 py-2 font-medium">
                <Link href={`/lr?view=${encodeURIComponent(lr.id)}`} className="text-primary underline-offset-2 hover:underline">
                  {lr.lrNumber || "—"}
                </Link>
              </td>
              <td className="px-3 py-2 whitespace-nowrap">{lr.lrDate}</td>
              <td className="px-3 py-2">{lr.consignor || "—"}</td>
              <td className="px-3 py-2">{lr.consignee || "—"}</td>
              <td className="px-3 py-2 whitespace-nowrap">{lr.vehicleNumber || "—"}</td>
              <td className="px-3 py-2">{lr.from || "—"} → {lr.to || "—"}</td>
              <td className="px-3 py-2 text-right tabular-nums">{weight(lr.loadingWeight)}</td>
              <td className="px-3 py-2">
                <StatusBadge status={lr.entryStatus === "draft" ? "Draft" : lr.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Every LR made with a PO (read-only). Opened from PO Master → "View LRs". */
export default function PurchaseOrderLrsDialog({ po, onOpenChange }: PurchaseOrderLrsDialogProps) {
  const [data, setData] = useState<{ linked: PurchaseOrderLrRow[]; sameNumberOnly: PurchaseOrderLrRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!po) return;
    let cancelled = false;
    getPurchaseOrderLrs(po)
      .then((result) => { if (!cancelled) setData(result); })
      .catch((err) => { if (!cancelled) setError(getUserFacingError(err, "Could not load the LRs for this PO.")); });
    return () => { cancelled = true; };
  }, [po]);

  const counted = data?.linked.filter((lr) => lr.countsInUsed) ?? [];
  const countedWeight = counted.reduce((sum, lr) => sum + lr.loadingWeight, 0);

  return (
    <FormDialog
      open={po !== null}
      onOpenChange={onOpenChange}
      title={po ? `LRs made with PO ${po.poNumber}` : "LRs"}
      description={po ? `${po.billingPartyName} · ${po.consignor || "—"} → ${po.consignee || "—"} · ${po.materialName || "—"}` : undefined}
      size="xl"
      loading={po !== null && data === null && error === null}
      loadingText="Loading LRs..."
    >
      {error ? (
        <p role="alert" className="text-sm text-destructive">{error}</p>
      ) : data ? (
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg bg-muted/40 px-3 py-2">
            <span><span className="font-semibold">{data.linked.length}</span> LRs linked to this PO</span>
            <span><span className="font-semibold">{counted.length}</span> counted in Used</span>
            <span><span className="font-semibold">{weight(countedWeight)} MT</span> loading weight (= Used)</span>
          </div>

          {data.linked.length > 0 ? (
            <LrTable rows={data.linked} />
          ) : (
            <p className="text-muted-foreground">No LR has been made with this PO yet.</p>
          )}
          {data.linked.length > counted.length ? (
            <p className="text-xs text-muted-foreground">Greyed rows (drafts or cancelled LRs) are not counted in Used.</p>
          ) : null}

          {data.sameNumberOnly.length > 0 ? (
            <div className="space-y-2">
              <p className="font-medium">
                Older LRs with the same PO number, not linked to this PO ({data.sameNumberOnly.length})
              </p>
              <p className="text-xs text-muted-foreground">
                Made before LRs were linked to PO Master, so they are not counted in Used.
              </p>
              <LrTable rows={data.sameNumberOnly} />
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">Click an LR number to open that LR.</p>
        </div>
      ) : null}
    </FormDialog>
  );
}
