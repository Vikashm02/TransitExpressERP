"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { searchRows } from "@/lib/typeSearch";

const MAX_SHOWN = 50;

export interface TypeSearchBoxProps<T> {
  id?: string;
  /** The saved text: the selected record's name, or the typed text in freeText mode. */
  value: string;
  placeholder?: string;
  disabled?: boolean;
  /** Shows the value only (view mode). */
  readOnly?: boolean;
  className?: string;
  /** List pushes the form down instead of floating over it — for short
   * dialogs, which would cut a floating list off. */
  inlineList?: boolean;
  onSelect: (row: T) => void;
  /** Emptying the box clears the selection. Without it, the old value returns. */
  onClear?: () => void;
}

interface TypeSearchInputProps<T> extends TypeSearchBoxProps<T> {
  /** Called each time the list opens, so new master records appear. */
  load: () => Promise<T[]>;
  getKey: (row: T) => string | number;
  getLabel: (row: T) => string;
  getDescription?: (row: T) => string;
  /** Defaults to the label. */
  primary?: (row: T) => string;
  secondary?: (row: T) => string;
  /**
   * For fields that accept any text (Transporter, Driver Name): typing goes
   * straight to the parent and the list only suggests; nothing is picked
   * unless the user clicks it or arrows to it.
   */
  onTextChange?: (text: string) => void;
}

/**
 * Search box that lists matching records below it while typing — no
 * separate Search button or dialog. Text that was typed but not picked is
 * never saved: leaving the box brings the selected value back.
 */
export default function TypeSearchInput<T>({
  id,
  value,
  placeholder = "Type to search...",
  disabled,
  readOnly,
  className,
  inlineList = false,
  onSelect,
  onClear,
  load,
  getKey,
  getLabel,
  getDescription,
  primary = getLabel,
  secondary,
  onTextChange,
}: TypeSearchInputProps<T>) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const loadRef = useRef(0);
  const freeText = Boolean(onTextChange);

  /** null = the user is not typing; the selected value is shown. */
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<T[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [highlight, setHighlight] = useState(-1);

  const search = freeText ? value : query ?? "";
  const found = useMemo(
    () => searchRows(rows ?? [], search, primary, secondary),
    [rows, search, primary, secondary]
  );
  const shown = found.slice(0, MAX_SHOWN);
  // Suggestions for free text only appear when there is something to suggest.
  const showList = open && (!freeText || (value.trim() !== "" && shown.length > 0));

  function openList() {
    if (open || disabled) return;
    const request = ++loadRef.current;
    setOpen(true);
    setFailed(false);
    setHighlight(freeText ? -1 : 0);
    load()
      .then((data) => {
        if (request === loadRef.current) setRows(data);
      })
      .catch((error) => {
        console.error(error);
        if (request === loadRef.current) setFailed(true);
      });
  }

  function close() {
    setOpen(false);
    setQuery(null);
  }

  function commit(row: T) {
    onSelect(row);
    close();
  }

  function moveHighlight(next: number) {
    const index = Math.max(0, Math.min(next, shown.length - 1));
    setHighlight(index);
    document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: "nearest" });
  }

  if (readOnly) {
    return <Input id={id} readOnly value={value} className={className} />;
  }

  return (
    <div
      ref={rootRef}
      className={cn("relative w-full min-w-0", className)}
      onBlur={(event) => {
        if (!rootRef.current?.contains(event.relatedTarget as Node | null)) close();
      }}
    >
      <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-muted-foreground" />
      <Input
        id={id}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && highlight >= 0 && shown[highlight] ? `${listId}-${highlight}` : undefined}
        autoComplete="off"
        disabled={disabled}
        placeholder={placeholder}
        className="pl-8"
        value={freeText ? value : query ?? value}
        onClick={(event) => {
          if (!freeText && query === null) event.currentTarget.select();
          openList();
        }}
        onChange={(event) => {
          const next = event.target.value;
          if (onTextChange) onTextChange(next);
          else {
            setQuery(next);
            if (!next.trim()) onClear?.();
          }
          openList();
          setHighlight(freeText ? -1 : 0);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            if (showList) moveHighlight(highlight + 1);
            else openList();
          } else if (event.key === "ArrowUp" && showList) {
            event.preventDefault();
            moveHighlight(highlight - 1);
          } else if (event.key === "Enter" && showList) {
            const row = shown[highlight];
            if (row !== undefined) {
              event.preventDefault();
              commit(row);
            }
          } else if (event.key === "Escape" && showList) {
            // Close only the list, not the form around it.
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
      />

      {showList && (
        <ul
          id={listId}
          role="listbox"
          // Keeps focus in the box, so a click or scroll here never closes the list first.
          onMouseDown={(event) => event.preventDefault()}
          className={cn(
            "mt-1 max-h-64 w-full overflow-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md",
            !inlineList && "absolute z-50 min-w-56"
          )}
        >
          {failed ? (
            <li className="px-3 py-2 text-sm text-destructive">
              Unable to load the list. Click outside, then try again.
            </li>
          ) : rows === null ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">Loading...</li>
          ) : shown.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">No matching records.</li>
          ) : (
            <>
              {shown.map((row, index) => {
                const description = getDescription?.(row);
                return (
                  <li
                    key={getKey(row)}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={index === highlight}
                    className={cn(
                      "cursor-pointer rounded-md px-3 py-2 text-left text-sm",
                      index === highlight ? "bg-accent text-accent-foreground" : "hover:bg-muted/70"
                    )}
                    onMouseEnter={() => setHighlight(index)}
                    onClick={() => commit(row)}
                  >
                    <span className="block font-medium break-words">{getLabel(row)}</span>
                    {description && (
                      <span className="block text-xs break-words text-muted-foreground">{description}</span>
                    )}
                  </li>
                );
              })}
              {found.length > shown.length && (
                <li className="px-3 py-2 text-xs text-muted-foreground">
                  Showing {shown.length} of {found.length}. Type more to narrow the list.
                </li>
              )}
            </>
          )}
        </ul>
      )}
    </div>
  );
}
