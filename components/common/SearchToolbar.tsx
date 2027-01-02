"use client";

import { Search, Download, RotateCw, type LucideIcon } from "lucide-react";
import type { VariantProps } from "class-variance-authority";

import { Input } from "@/components/ui/input";
import { Button, type buttonVariants } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

type ButtonVariant = VariantProps<typeof buttonVariants>["variant"];

const ALL_FILTER_VALUE = "__all__";

export interface SearchToolbarFilter {
  key: string;
  label: string;
  value: string;
  options: { label: string; value: string }[];
  onChange: (value: string) => void;
  placeholder?: string;
}

export interface SearchToolbarAction {
  key: string;
  label: string;
  icon?: LucideIcon;
  onClick: () => void;
  variant?: ButtonVariant;
}

interface SearchToolbarProps {
  search: string;
  onSearchChange: (value: string) => void;
  placeholder?: string;
  onExport?: () => void;
  onRefresh?: () => void;

  /** Dropdown filters rendered next to the search input. */
  filters?: SearchToolbarFilter[];
  /** Extra action buttons rendered alongside Refresh/Export. */
  actions?: SearchToolbarAction[];

  /** Renders a contextual bulk-actions bar when greater than 0. */
  selectedCount?: number;
  bulkActions?: SearchToolbarAction[];
  onClearSelection?: () => void;

  className?: string;
}

export default function SearchToolbar({
  search,
  onSearchChange,
  placeholder = "Search...",
  onExport,
  onRefresh,
  filters,
  actions,
  selectedCount = 0,
  bulkActions,
  onClearSelection,
  className,
}: SearchToolbarProps) {
  const tools: SearchToolbarAction[] = [
    ...(onRefresh ? [{ key: "refresh", label: "Refresh", icon: RotateCw, onClick: onRefresh }] : []),
    ...(onExport ? [{ key: "export", label: "Export", icon: Download, onClick: onExport }] : []),
    ...(actions ?? []),
  ];

  return (
    <div className={cn("space-y-3", className)}>
      {selectedCount > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/25 bg-primary/[0.06] px-4 py-3">
          <span className="text-sm font-medium text-foreground">
            {selectedCount} selected
          </span>

          <div className="flex flex-wrap items-center gap-2">
            {bulkActions?.map((action) => {
              const ActionIcon = action.icon;

              return (
                <Button
                  key={action.key}
                  size="sm"
                  variant={action.variant ?? "outline"}
                  onClick={action.onClick}
                >
                  {ActionIcon && <ActionIcon className="mr-1.5 h-3.5 w-3.5" />}
                  {action.label}
                </Button>
              );
            })}
          </div>

          {onClearSelection && (
            <button
              type="button"
              onClick={onClearSelection}
              className="ml-auto text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              Clear selection
            </button>
          )}
        </div>
      )}

      <div className="erp-panel space-y-3 p-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="h-11 pl-10 lg:h-10"
              value={search}
              aria-label="Search"
              placeholder={placeholder}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>

          <div className="grid auto-cols-fr grid-flow-col gap-2 lg:flex">
            {tools.map(({ key, label, icon: ToolIcon, onClick, variant }) => (
              <Button
                key={key}
                variant={variant ?? "outline"}
                onClick={onClick}
                className="h-auto min-h-13 flex-col gap-1 px-1 text-[0.7rem] leading-tight whitespace-normal lg:h-10 lg:min-h-10 lg:flex-row lg:gap-2 lg:px-3 lg:text-sm lg:whitespace-nowrap"
              >
                {ToolIcon && <ToolIcon />}
                {label}
              </Button>
            ))}
          </div>
        </div>

        {filters && filters.length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {filters.map((filter) => {
              // "All" is a real option so a chosen filter can be cleared, and
              // `items` lets the trigger show labels instead of raw values.
              const allLabel = filter.placeholder ?? `All ${filter.label}`;
              return (
              <Select
                key={filter.key}
                value={filter.value === "" ? ALL_FILTER_VALUE : filter.value}
                items={[{ value: ALL_FILTER_VALUE, label: allLabel }, ...filter.options]}
                onValueChange={(value) =>
                  filter.onChange(value == null || value === ALL_FILTER_VALUE ? "" : String(value))
                }
              >
                <SelectTrigger
                  className={cn(
                    "w-full sm:w-auto sm:min-w-36",
                    filter.value !== "" && "border-primary/50 bg-primary/5 font-medium text-primary"
                  )}
                  aria-label={filter.label}
                >
                  <SelectValue placeholder={allLabel} />
                </SelectTrigger>

                <SelectContent>
                  <SelectItem value={ALL_FILTER_VALUE}>{allLabel}</SelectItem>
                  {filter.options.map((option) => (
                    <SelectItem
                      key={option.value}
                      value={option.value}
                    >
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
