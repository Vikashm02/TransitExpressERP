"use client";

import { format, isValid, parseISO } from "date-fns";
import { CalendarDays, Eye, Pencil, Printer, ReceiptIndianRupee, Share2, Trash2, Truck, Weight } from "lucide-react";

import RelativeCreatedTime from "@/components/common/RelativeCreatedTime";
import { Button } from "@/components/ui/button";
import type { BillRecord } from "@/components/services/billing.service";
import { canStaffEditRecord } from "@/lib/editWindow";
import { partyColor, partyInitials } from "@/lib/partyAvatar";
import { fullMoney } from "@/lib/shortMoney";
import { cn } from "@/lib/utils";

interface BillingTableProps {
  /** Already searched, filtered and sorted. */
  bills: BillRecord[];
  loading?: boolean;
  page: number;
  onPageChange: (page: number) => void;
  pageSize: number;
  /** True when a search or month hides some bills (changes the empty text). */
  filtered?: boolean;
  onView: (bill: BillRecord) => void;
  onEdit: (bill: BillRecord) => void;
  onPrint: (bill: BillRecord) => void;
  onShare: (bill: BillRecord) => void;
  onDelete: (bill: BillRecord) => void;
  /** Staff / Sub-User Access Control — hides Edit when the caller lacks
   * "billing" edit permission. Defaults to `true` for existing call sites.
   * Print/Share are read-only/export actions and stay available to anyone
   * who can already view this page. */
  canEdit?: boolean;
  /** Delete is Creator-only (migrations 047/048). */
  canDelete?: boolean;
  /** Creator/Admin bypass for the 48-hour staff edit window (matches DB is_admin()). */
  isAdmin?: boolean;
}

function dateText(date: string): string {
  const parsed = parseISO(date);
  return isValid(parsed) ? format(parsed, "dd MMM yyyy") : date || "No date";
}

/** The bills as cards: one layout that lines up on both desktop and phone. */
export default function BillingTable({
  bills,
  loading = false,
  page,
  onPageChange,
  pageSize,
  filtered = false,
  onView,
  onEdit,
  onPrint,
  onShare,
  onDelete,
  canEdit = true,
  canDelete = false,
  isAdmin = true,
}: BillingTableProps) {
  if (loading) {
    return (
      <div role="status" className="space-y-2.5">
        <span className="sr-only">Loading bills...</span>
        {[0, 1, 2, 3].map((n) => (
          <div key={n} className="h-36 animate-pulse rounded-xl bg-muted sm:h-28" />
        ))}
      </div>
    );
  }

  if (bills.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border bg-card px-4 py-14 text-center shadow-sm">
        <ReceiptIndianRupee aria-hidden className="size-9 text-muted-foreground/50" />
        <p className="text-sm font-medium">No bills found</p>
        <p className="text-sm text-muted-foreground">
          {filtered ? "Try another search, or choose All." : "Create your first Bill from the unbilled LRs."}
        </p>
      </div>
    );
  }

  const totalPages = Math.ceil(bills.length / pageSize);
  // A delete or refresh can leave fewer pages than the one being shown.
  const current = Math.min(Math.max(page, 1), totalPages);
  const start = (current - 1) * pageSize;
  const visible = bills.slice(start, start + pageSize);

  return (
    <div className="space-y-4">
      <ul className="space-y-2.5">
        {visible.map((bill) => {
          const extra = Math.round((bill.grandTotal - bill.totalFreight) * 100) / 100;
          const actions = [
            { label: "View", icon: Eye, onClick: onView, show: true },
            { label: "Edit", icon: Pencil, onClick: onEdit, show: canStaffEditRecord(isAdmin, canEdit, bill) },
            { label: "Print", icon: Printer, onClick: onPrint, show: true },
            { label: "Share", icon: Share2, onClick: onShare, show: true },
            { label: "Delete", icon: Trash2, onClick: onDelete, show: canDelete },
          ].filter((action) => action.show);

          return (
            <li
              key={bill.id}
              className="overflow-hidden rounded-xl border bg-card shadow-sm transition hover:border-primary/40 hover:shadow-md"
            >
              <div className="flex gap-3 p-3 sm:gap-4 sm:px-4 sm:pt-3.5">
                <span
                  aria-hidden
                  className={cn(
                    "flex size-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold",
                    partyColor(bill.billingPartyId)
                  )}
                >
                  {partyInitials(bill.billingPartyName)}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="text-base font-semibold tabular-nums">
                      <span className="text-sm font-normal text-muted-foreground">Bill </span>
                      {bill.billNumber}
                    </p>
                    <p className="text-base font-bold whitespace-nowrap tabular-nums sm:text-lg">{fullMoney(bill.grandTotal)}</p>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="min-w-0 text-sm font-medium break-words">{bill.billingPartyName || "—"}</p>
                    {extra > 0 && (
                      <p className="text-xs text-muted-foreground tabular-nums">incl. {fullMoney(extra)} extra charges</p>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between xl:gap-4 xl:pr-3 xl:pb-3 xl:pl-[4.75rem]">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 pl-[4.25rem] text-xs text-muted-foreground tabular-nums xl:p-0">
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    <CalendarDays aria-hidden className="size-3.5 text-muted-foreground" />
                    {dateText(bill.billDate)}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Truck aria-hidden className="size-3.5" />
                    {bill.lrCount} {bill.lrCount === 1 ? "LR" : "LRs"}
                  </span>
                  {bill.totalWeight > 0 && (
                    <span className="inline-flex items-center gap-1.5">
                      <Weight aria-hidden className="size-3.5" />
                      {bill.totalWeight.toLocaleString("en-IN", { maximumFractionDigits: 3 })} MT
                    </span>
                  )}
                  <span>
                    Created <RelativeCreatedTime value={bill.created_at} className="text-xs" />
                  </span>
                </div>

                <div className="grid auto-cols-fr grid-flow-col border-t bg-muted/40 xl:flex xl:shrink-0 xl:gap-1 xl:border-0 xl:bg-transparent">
                  {actions.map(({ label, icon: Icon, onClick }) => (
                    <button
                      key={label}
                      type="button"
                      aria-label={`${label} bill ${bill.billNumber}`}
                      onClick={() => onClick(bill)}
                      className={cn(
                        "flex min-h-13 flex-col items-center justify-center gap-1 text-[0.7rem] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-primary/15",
                        "xl:min-h-8 xl:flex-row xl:gap-1.5 xl:rounded-lg xl:px-2.5 xl:text-[0.8rem]",
                        label === "Delete"
                          ? "text-destructive hover:bg-destructive/10"
                          : "text-foreground hover:bg-primary/10 hover:text-primary"
                      )}
                    >
                      <Icon aria-hidden className="size-4 xl:size-3.5" />
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {totalPages > 1 && (
        <nav aria-label="Bill pages" className="flex items-center justify-between gap-3">
          <Button variant="outline" disabled={current <= 1} onClick={() => onPageChange(current - 1)}>
            Previous
          </Button>
          <p className="text-center text-sm text-muted-foreground tabular-nums">
            {start + 1}–{start + visible.length} of {bills.length.toLocaleString("en-IN")}
          </p>
          <Button variant="outline" disabled={current >= totalPages} onClick={() => onPageChange(current + 1)}>
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
