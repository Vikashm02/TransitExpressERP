"use client";

import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Inbox,
  Search,
  type LucideIcon,
} from "lucide-react";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button, type buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import StatusBadge from "@/components/ui/StatusBadge";
import { dateText } from "@/lib/dateText";
import { partyColor, partyInitials } from "@/lib/partyAvatar";
import { cn } from "@/lib/utils";
import type { VariantProps } from "class-variance-authority";

export type DataTableSortDirection = "asc" | "desc";
type ButtonVariant = VariantProps<typeof buttonVariants>["variant"];

export interface DataTableColumn<T> {
  key: string;
  header: React.ReactNode;
  /** Full control over how the cell renders. Takes priority over `type`. */
  render?: (row: T, index: number) => React.ReactNode;
  /** Shorthand for rendering the raw value through StatusBadge. */
  type?: "text" | "status";
  sortable?: boolean;
  /** Custom value extractor used for sorting, when the raw cell value isn't sortable as-is. */
  sortAccessor?: (row: T) => string | number | Date;
  align?: "left" | "center" | "right";
  width?: string;
  className?: string;
  headerClassName?: string;
  /**
   * How empty/null/blank string values are shown when `render` is not used.
   * - `auto` (default): important identity/contact keys → "Missing"; others → "Not Available"
   * - `important` / `optional`: force that treatment
   * - `none`: leave the cell blank (legacy opt-out)
   * Numeric `0` and boolean `false` are never treated as empty.
   */
  emptyDisplay?: "auto" | "important" | "optional" | "none";
  /**
   * Mobile card placement (below `md`). Fully opt-in — columns without
   * this property keep the existing behavior (first column = title,
   * "status"-typed column = badge, everything else = detail row).
   * - `"top"`: render compactly in the card top area next to the badge.
   * - `"full"`: render as a full-width detail row spanning both grid columns.
   * - `"summary"`: render as a full-width label-left/value-right summary
   *   row (right-aligned tabular numerals) in a divided section below
   *   the detail grid. Ideal for financial metrics.
   * - `"actions"`: render in the bottom action strip instead of a detail row.
   */
  mobile?: "top" | "full" | "summary" | "actions";
}

export interface DataTableAction<T> {
  label: string;
  icon?: LucideIcon;
  onClick: (row: T) => void;
  variant?: ButtonVariant;
  hidden?: (row: T) => boolean;
}

interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  data: T[];
  rowKey?: (row: T, index: number) => string | number;

  loading?: boolean;
  loadingRows?: number;

  emptyTitle?: string;
  emptyDescription?: string;
  emptyIcon?: LucideIcon;

  /** Per-row action buttons (Edit / Delete / etc). On desktop they render
   * directly under the record; on mobile they stay under the card. */
  actions?: DataTableAction<T>[];
  /** Coloured initials in front of the first column, e.g. the party's. */
  avatar?: (row: T) => { id: number; name: string } | null;
  /** Extra info shown at the right end of the action strip (e.g. LR count badges). */
  actionsAside?: (row: T) => React.ReactNode;

  /** Clicking the row (desktop table or mobile card) selects/opens it. */
  onRowClick?: (row: T) => void;
  /** Optional className for each data row (e.g. draft highlight). */
  getRowClassName?: (row: T) => string | undefined;
  /** Highlight the currently selected row when using row selection. */
  selectedRowKey?: string | number | null;

  /** Optional built-in search box, for standalone usage (e.g. lookup dialogs)
   *  that don't already sit below a `SearchToolbar`. */
  searchable?: boolean;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;

  /** Enables header-click sorting. */
  sortable?: boolean;
  defaultSort?: { key: string; direction: DataTableSortDirection };
  /** Controlled sorting (e.g. server-side) — provide together with `onSortChange`. */
  sortKey?: string;
  sortDirection?: DataTableSortDirection;
  onSortChange?: (key: string, direction: DataTableSortDirection) => void;

  /** Uncontrolled client-side pagination — DataTable slices `data` itself. */
  pageSize?: number;
  /** Controlled/server-driven pagination — `data` is assumed to already be the current page. */
  page?: number;
  onPageChange?: (page: number) => void;
  totalItems?: number;

  stickyHeader?: boolean;
  /** Enables an internally scrollable body (pairs well with `stickyHeader`). */
  maxHeight?: string;
  className?: string;
}

const DEFAULT_LOADING_ROWS = 5;

/** Action buttons under a record: white chips on a soft bar, so they stand out. */
const ACTION_BUTTON_CLASS = cn(
  "border-border/80 bg-card text-foreground shadow-xs",
  "hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
);

/** Identity / contact fields — empty values get a subtle "Missing" pill. */
const IMPORTANT_EMPTY_KEYS = new Set([
  "gst",
  "gstin",
  "mobile",
  "email",
  "address",
  "city",
  "vehiclenumber",
  "drivermobile",
  "ownermobile",
  "contactperson",
  "drivername",
  "transporter",
  "licensenumber",
]);

/** Longer descriptive fields — allow a wider wrap width. */
const LONG_TEXT_KEYS = new Set([
  "name",
  "customer",
  "consignor",
  "consignee",
  "billingparty",
  "billingpartyname",
  "transporter",
  "transportername",
  "material",
  "materialname",
  "driver",
  "drivername",
  "ownername",
  "address",
  "remarks",
  "description",
  "materialdescription",
]);

/** Short codes / ids / dates — keep columns compact. */
const COMPACT_KEYS = new Set([
  "code",
  "lrnumber",
  "billnumber",
  "asnnumber",
  "status",
  "date",
  "lrdate",
  "billdate",
  "poddate",
  "id",
]);

function normalizeColumnKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
}

/** True only for null/undefined/blank strings — never for 0 or false. */
function isMissingCellValue(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === "string") return value.trim() === "";
  return false;
}

function isImportantEmptyKey(key: string): boolean {
  return IMPORTANT_EMPTY_KEYS.has(normalizeColumnKey(key));
}

function isLongTextKey(key: string): boolean {
  return LONG_TEXT_KEYS.has(normalizeColumnKey(key));
}

function isCompactKey(key: string): boolean {
  return COMPACT_KEYS.has(normalizeColumnKey(key));
}

function EmptyValueHint({ important }: { important: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-tight",
        important
          ? "bg-amber-500/12 text-amber-900 ring-1 ring-inset ring-amber-500/30 dark:text-amber-100"
          : "bg-muted/80 text-muted-foreground ring-1 ring-inset ring-border/60"
      )}
    >
      {important ? "Missing" : "Not Available"}
    </span>
  );
}

function resolveEmptyDisplay(
  column: DataTableColumn<unknown>
): "important" | "optional" | "none" {
  const mode = column.emptyDisplay ?? "auto";
  if (mode === "auto") {
    return isImportantEmptyKey(column.key) ? "important" : "optional";
  }
  return mode;
}

function desktopCellClassName(column: DataTableColumn<unknown>): string {
  if (isCompactKey(column.key) || column.type === "status") {
    return "max-w-[9rem] whitespace-normal break-words align-top [overflow-wrap:anywhere]";
  }
  if (isLongTextKey(column.key)) {
    return "max-w-[16rem] whitespace-normal break-words align-top [overflow-wrap:anywhere]";
  }
  return "max-w-[14rem] whitespace-normal break-words align-top [overflow-wrap:anywhere]";
}

export default function DataTable<T extends Record<string, any>>({
  columns,
  data,
  rowKey,
  loading = false,
  loadingRows = DEFAULT_LOADING_ROWS,
  emptyTitle = "No records found",
  emptyDescription,
  emptyIcon: EmptyIcon = Inbox,
  actions,
  avatar,
  actionsAside,
  onRowClick,
  getRowClassName,
  selectedRowKey = null,
  searchable = false,
  searchValue = "",
  onSearchChange,
  searchPlaceholder = "Search...",
  sortable = false,
  defaultSort,
  sortKey: controlledSortKey,
  sortDirection: controlledSortDirection,
  onSortChange,
  pageSize,
  page: controlledPage,
  onPageChange,
  totalItems,
  stickyHeader = true,
  maxHeight,
  className,
}: DataTableProps<T>) {
  const [internalSort, setInternalSort] = useState<
    { key: string; direction: DataTableSortDirection } | undefined
  >(defaultSort);
  const [internalPage, setInternalPage] = useState(1);

  const isSortControlled = controlledSortKey !== undefined && onSortChange !== undefined;
  const activeSort = isSortControlled
    ? controlledSortKey
      ? { key: controlledSortKey, direction: controlledSortDirection ?? "asc" }
      : undefined
    : internalSort;

  const isPageControlled = controlledPage !== undefined && onPageChange !== undefined;
  const activePage = isPageControlled ? (controlledPage as number) : internalPage;

  function handleSortClick(column: DataTableColumn<T>) {
    if (!column.sortable) return;

    const nextDirection: DataTableSortDirection =
      activeSort?.key === column.key && activeSort.direction === "asc" ? "desc" : "asc";

    if (isSortControlled) {
      onSortChange!(column.key, nextDirection);
    } else {
      setInternalSort({ key: column.key, direction: nextDirection });
    }
  }

  const sortedData = useMemo(() => {
    if (isSortControlled || !activeSort) return data;

    const column = columns.find((c) => c.key === activeSort.key);
    const accessor = column?.sortAccessor ?? ((row: T) => row[activeSort.key]);

    return [...data].sort((a, b) => {
      const valueA = accessor(a);
      const valueB = accessor(b);

      if (valueA == null) return 1;
      if (valueB == null) return -1;

      if (valueA > valueB) return activeSort.direction === "asc" ? 1 : -1;
      if (valueA < valueB) return activeSort.direction === "asc" ? -1 : 1;
      return 0;
    });
  }, [data, activeSort, isSortControlled, columns]);

  const totalCount = totalItems ?? sortedData.length;
  const totalPages = pageSize ? Math.max(1, Math.ceil(totalCount / pageSize)) : 1;

  const pagedData = useMemo(() => {
    if (isPageControlled || !pageSize) return sortedData;

    const start = (activePage - 1) * pageSize;
    return sortedData.slice(start, start + pageSize);
  }, [sortedData, activePage, pageSize, isPageControlled]);

  function goToPage(next: number) {
    const clamped = Math.min(Math.max(next, 1), totalPages);

    if (isPageControlled) {
      onPageChange!(clamped);
    } else {
      setInternalPage(clamped);
    }
  }

  const showPagination = Boolean(pageSize || (isPageControlled && totalItems));
  const hasActions = Boolean(actions && actions.length > 0);
  // Actions render below each record on desktop (not a far-right column),
  // so they do not add to the table column count / horizontal width.
  const columnCount = columns.length;

  // Mobile card list (below `md`) shows the same columns/actions as the
  // desktop table, just stacked vertically instead of forced into a
  // cramped horizontal scroller. The first column is the card's title;
  // a "status"-typed column (if any) becomes a badge next to it; every
  // other column renders as a label/value row.
  const titleColumn = columns[0];
  const statusColumn = columns.find((c) => c.type === "status" && c !== titleColumn);
  const topColumns = columns.filter(
    (c) => c.mobile === "top" && c !== titleColumn && c !== statusColumn
  );
  const fullColumns = columns.filter(
    (c) => c.mobile === "full" && c !== titleColumn && c !== statusColumn
  );
  const summaryColumns = columns.filter(
    (c) => c.mobile === "summary" && c !== titleColumn && c !== statusColumn
  );
  const actionColumns = columns.filter((c) => c.mobile === "actions");
  const detailColumns = columns.filter(
    (c) =>
      c !== titleColumn &&
      c !== statusColumn &&
      c.mobile !== "top" &&
      c.mobile !== "full" &&
      c.mobile !== "summary" &&
      c.mobile !== "actions"
  );

  function renderCellValue(column: DataTableColumn<T>, row: T, index: number) {
    if (column.render) return column.render(row, index);

    const raw = row[column.key];

    if (column.type === "status") {
      if (isMissingCellValue(raw)) {
        const empty = resolveEmptyDisplay(column as DataTableColumn<unknown>);
        if (empty === "none") return null;
        return <EmptyValueHint important={empty === "important"} />;
      }
      return <StatusBadge status={String(raw)} />;
    }

    if (isMissingCellValue(raw)) {
      const empty = resolveEmptyDisplay(column as DataTableColumn<unknown>);
      if (empty === "none") return null;
      return <EmptyValueHint important={empty === "important"} />;
    }

    // "2026-12-25" reads as "25 Dec 2026"; sorting still uses the stored value.
    if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      return <span className="whitespace-nowrap">{dateText(raw)}</span>;
    }

    return raw;
  }

  function visibleActionsFor(row: T): DataTableAction<T>[] {
    if (!actions?.length) return [];
    return actions.filter((action) => !action.hidden?.(row));
  }

  function renderActionsAside(row: T) {
    const aside = actionsAside?.(row);
    return aside ? <div className="ml-auto flex flex-wrap items-center gap-2">{aside}</div> : null;
  }

  function renderAvatar(row: T, className: string) {
    const person = avatar?.(row);
    if (!person) return null;
    return (
      <span
        aria-hidden
        className={cn("flex shrink-0 items-center justify-center font-bold", partyColor(person.id), className)}
      >
        {partyInitials(person.name)}
      </span>
    );
  }

  function renderActionButtons(row: T) {
    return visibleActionsFor(row).map((action) => {
      const ActionIcon = action.icon;
      const isDestructive = action.variant === "destructive";
      return (
        <Button
          key={action.label}
          size="sm"
          variant={action.variant ?? "outline"}
          className={isDestructive ? undefined : ACTION_BUTTON_CLASS}
          onClick={() => action.onClick(row)}
        >
          {ActionIcon && <ActionIcon className="h-3.5 w-3.5" />}
          {action.label}
        </Button>
      );
    });
  }

  /** Phone: the actions fill the bottom of the card, easy to tap. */
  function renderMobileActions(row: T) {
    return visibleActionsFor(row).map(({ label, icon: ActionIcon, variant, onClick }) => (
      <button
        key={label}
        type="button"
        onClick={() => onClick(row)}
        className={cn(
          "flex min-h-13 flex-col items-center justify-center gap-1 px-1 text-center text-[0.7rem] leading-tight font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          variant === "destructive"
            ? "text-destructive active:bg-destructive/15"
            : "text-foreground active:bg-primary/15 active:text-primary"
        )}
      >
        {ActionIcon && <ActionIcon aria-hidden className="size-4" />}
        {label}
      </button>
    ));
  }

  return (
    <div className={cn("space-y-2.5", className)}>
      {searchable && (
        <div>
          <div className="relative">
            <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />

            <Input
              className="h-10 pl-9"
              value={searchValue}
              placeholder={searchPlaceholder}
              onChange={(e) => onSearchChange?.(e.target.value)}
            />
          </div>
        </div>
      )}

      {/* Desktop / tablet: data columns stay in the table; per-row
       * actions render on a second row directly under that record so
       * staff do not need to scroll horizontally to reach them. */}
      <div
        className="erp-panel hidden overflow-auto md:block"
        style={maxHeight ? { maxHeight } : undefined}
      >
        <Table>
          <TableHeader>
            <TableRow className={stickyHeader ? "sticky top-0 z-10 border-b bg-surface-muted/95 backdrop-blur-sm hover:bg-surface-muted/95" : "bg-surface-muted/60 hover:bg-surface-muted/60"}>
              {columns.map((column) => {
                const isActive = activeSort?.key === column.key;
                const canSort = sortable && column.sortable;

                return (
                  <TableHead
                    key={column.key}
                    style={column.width ? { width: column.width } : undefined}
                    className={cn(
                      // Keep headers readable; allow wrap if a label is long,
                      // overriding ui/table whitespace-nowrap.
                      "h-11 whitespace-normal break-words text-xs font-semibold text-muted-foreground [overflow-wrap:anywhere] first:pl-4 last:pr-4",
                      column.align === "right" && "text-right",
                      column.align === "center" && "text-center",
                      canSort && "cursor-pointer select-none hover:text-foreground",
                      column.headerClassName
                    )}
                    onClick={() => canSort && handleSortClick(column)}
                  >
                    <span className="inline-flex items-center gap-1">
                      {column.header}

                      {canSort &&
                        (isActive ? (
                          activeSort!.direction === "asc" ? (
                            <ArrowUp className="h-3.5 w-3.5" />
                          ) : (
                            <ArrowDown className="h-3.5 w-3.5" />
                          )
                        ) : (
                          <ArrowUpDown className="h-3.5 w-3.5 text-muted-foreground/50" />
                        ))}
                    </span>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>

          {loading ? (
            <TableBody>
              {Array.from({ length: loadingRows }).map((_, rowIndex) => (
                <TableRow key={`skeleton-${rowIndex}`}>
                  {Array.from({ length: Math.max(columnCount, 1) }).map((__, cellIndex) => (
                    <TableCell key={cellIndex}>
                      <div className="h-4 w-full max-w-32 animate-pulse rounded bg-muted" />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          ) : pagedData.length === 0 ? (
            <TableBody>
              <TableRow>
                <TableCell
                  colSpan={Math.max(columnCount, 1)}
                  className="py-14"
                >
                  <div className="flex flex-col items-center justify-center gap-2 text-center">
                    <EmptyIcon className="h-8 w-8 text-muted-foreground/50" />
                    <p className="text-sm font-medium text-foreground">
                      {emptyTitle}
                    </p>
                    {emptyDescription && (
                      <p className="text-sm text-muted-foreground">
                        {emptyDescription}
                      </p>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            </TableBody>
          ) : (
              pagedData.map((row, index) => {
                const key = rowKey ? rowKey(row, index) : index;
                const selected = selectedRowKey != null && selectedRowKey === key;
                const rowActions = visibleActionsFor(row);
                const showStrip = rowActions.length > 0 || Boolean(actionsAside?.(row));
                const rowClassName = cn(
                  "border-b-0 hover:bg-transparent",
                  onRowClick && "cursor-pointer",
                  selected && "bg-primary/8 ring-1 ring-inset ring-primary/25",
                  getRowClassName?.(row)
                );
                return (
                // One body per record, so hovering lights up its data and its buttons together.
                <tbody key={key} className="border-b transition-colors last:border-b-0 hover:bg-primary/[0.035]">
                <TableRow
                  className={rowClassName}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  onKeyDown={
                    onRowClick
                      ? (event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            onRowClick(row);
                          }
                        }
                      : undefined
                  }
                  tabIndex={onRowClick ? 0 : undefined}
                  role={onRowClick ? "button" : undefined}
                >
                  {columns.map((column, columnIndex) => (
                    <TableCell
                      key={column.key}
                      className={cn(
                        "pt-3 first:pl-4 last:pr-4",
                        showStrip ? "pb-2" : "pb-3",
                        desktopCellClassName(column as DataTableColumn<unknown>),
                        avatar && "align-middle",
                        column.align === "right" && "text-right",
                        column.align === "center" && "text-center",
                        column.className
                      )}
                    >
                      {columnIndex === 0 && avatar ? (
                        <span className="flex items-center gap-3">
                          {renderAvatar(row, "size-9 rounded-lg text-xs")}
                          <span className="min-w-0">{renderCellValue(column, row, index)}</span>
                        </span>
                      ) : (
                        renderCellValue(column, row, index) ?? <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  ))}
                </TableRow>
                {showStrip && (
                  <TableRow
                    className={cn(
                      "border-b-0 hover:bg-transparent",
                      // Preserve module row styling (e.g. draft highlight)
                      // without inheriting data-row pointer/hover chrome.
                      getRowClassName?.(row)
                    )}
                  >
                    <TableCell
                      colSpan={Math.max(columnCount, 1)}
                      className="whitespace-normal p-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div
                        className="mx-3 mb-3 flex flex-wrap items-center gap-1.5 rounded-lg bg-primary/[0.06] p-1.5"
                      >
                        {renderActionButtons(row)}
                        {renderActionsAside(row)}
                      </div>
                    </TableCell>
                  </TableRow>
                )}
                </tbody>
              );
              })
          )}
        </Table>
      </div>

      {/* Mobile: compact stacked cards instead of the desktop table —
       * same data/actions/permission-driven `hidden` rules, just laid
       * out vertically so nothing gets clipped on a phone width. */}
      <div
        className="space-y-2.5 overflow-auto md:hidden"
        style={maxHeight ? { maxHeight } : undefined}
      >
        {loading ? (
          Array.from({ length: loadingRows }).map((_, rowIndex) => (
            <div key={`mobile-skeleton-${rowIndex}`} className="erp-panel space-y-2 p-4">
              <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
            </div>
          ))
        ) : pagedData.length === 0 ? (
          <div className="erp-panel flex flex-col items-center justify-center gap-2 px-4 py-14 text-center">
            <EmptyIcon className="h-8 w-8 text-muted-foreground/50" />
            <p className="text-sm font-medium text-foreground">
              {emptyTitle}
            </p>
            {emptyDescription && (
              <p className="text-sm text-muted-foreground">
                {emptyDescription}
              </p>
            )}
          </div>
        ) : (
          pagedData.map((row, index) => {
            const key = rowKey ? rowKey(row, index) : index;
            const selected = selectedRowKey != null && selectedRowKey === key;
            return (
            <div
              key={key}
              className={cn(
                "erp-panel space-y-3 overflow-hidden p-4",
                onRowClick && "cursor-pointer",
                selected && "bg-primary/8 ring-1 ring-inset ring-primary/25",
                getRowClassName?.(row)
              )}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              onKeyDown={
                onRowClick
                  ? (event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onRowClick(row);
                      }
                    }
                  : undefined
              }
              tabIndex={onRowClick ? 0 : undefined}
              role={onRowClick ? "button" : undefined}
            >
              <div className="flex items-center gap-3">
                {renderAvatar(row, "size-10 rounded-xl text-sm")}
                <div className="min-w-0 flex-1 text-base font-semibold break-words text-foreground">
                  {renderCellValue(titleColumn, row, index)}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {topColumns.map((column) => (
                    <span key={column.key} className="inline-flex">
                      {renderCellValue(column, row, index)}
                    </span>
                  ))}
                  {statusColumn && renderCellValue(statusColumn, row, index)}
                </div>
              </div>

              {(fullColumns.length > 0 || detailColumns.length > 0) && (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  {fullColumns.map((column) => {
                    const value = renderCellValue(column, row, index);
                    // Full-width rows (e.g. long party/route names) wrap
                    // naturally across the card. Null/undefined omitted.
                    if (value == null) return null;
                    return (
                      <div key={column.key} className="col-span-2 min-w-0">
                        <dt className="truncate text-xs text-muted-foreground">
                          {column.header}
                        </dt>
                        <dd className="break-words font-medium text-foreground [overflow-wrap:anywhere]">
                          {value}
                        </dd>
                      </div>
                    );
                  })}
                  {detailColumns.map((column) => {
                    const value = renderCellValue(column, row, index);
                    // Omit unavailable optional values on mobile so cards
                    // stay clean — no blank label rows. Only null/undefined
                    // are skipped; 0, false and "" still render.
                    if (value == null) return null;
                    return (
                      <div key={column.key} className="min-w-0">
                        <dt className="truncate text-xs text-muted-foreground">
                          {column.header}
                        </dt>
                        <dd
                          className={cn(
                            "break-words font-medium text-foreground [overflow-wrap:anywhere]",
                            column.align === "right" && "text-right"
                          )}
                        >
                          {value}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              )}

              {summaryColumns.length > 0 && (
                <div className="mt-1 border-t border-border/60 pt-2">
                  <dl className="space-y-1.5 text-sm">
                    {summaryColumns.map((column) => {
                      const value = renderCellValue(column, row, index);
                      // Same omission rule as detail rows: null/undefined
                      // rows disappear entirely — no blank separators.
                      if (value == null) return null;
                      return (
                        <div
                          key={column.key}
                          className="flex items-baseline justify-between gap-3"
                        >
                          <dt className="shrink-0 truncate text-xs text-muted-foreground">
                            {column.header}
                          </dt>
                          <dd className="min-w-0 break-words text-right font-semibold tabular-nums text-foreground [overflow-wrap:anywhere]">
                            {value}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                </div>
              )}

              {(hasActions || actionColumns.length > 0 || Boolean(actionsAside?.(row))) && (
                <div className="-mx-4 -mb-4 border-t bg-muted/40" onClick={(e) => e.stopPropagation()}>
                  {(actionColumns.length > 0 || Boolean(actionsAside?.(row))) && (
                    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5 last:border-b-0">
                      {actionColumns.map((column) => (
                        <span key={column.key} className="inline-flex">
                          {renderCellValue(column, row, index)}
                        </span>
                      ))}
                      {renderActionsAside(row)}
                    </div>
                  )}
                  {visibleActionsFor(row).length > 0 && (
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(4.25rem,1fr))]">{renderMobileActions(row)}</div>
                  )}
                </div>
              )}
            </div>
          );
          })
        )}
      </div>

      {showPagination && !loading && pagedData.length > 0 && (
        <div className="flex flex-col items-center justify-between gap-3 px-1 pt-1 sm:flex-row">
          <p className="text-sm text-muted-foreground">
            Page {activePage} of {totalPages} &middot; {totalCount} total
          </p>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={activePage <= 1}
              onClick={() => goToPage(activePage - 1)}
            >
              Previous
            </Button>

            <Button
              variant="outline"
              size="sm"
              disabled={activePage >= totalPages}
              onClick={() => goToPage(activePage + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
