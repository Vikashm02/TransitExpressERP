"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { format } from "date-fns";
import { ChevronDown, Download, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { getCompany } from "@/components/services/company.service";
import { shareFileNatively, sharePdfNatively } from "@/components/services/nativePdfShare.service";
import { downloadFile, renderPagesToPdfFile } from "@/lib/reportExport";
import LedgerListPdf from "./LedgerListPdf";
import { buildLedgerListWorkbook, ledgerListFileName, type LedgerListView } from "./ledgerListExport";

const OPTIONS = [
  { key: "pdf", label: "PDF", hint: "Same look and colours as this page", icon: FileText, color: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200" },
  { key: "excel", label: "Excel", hint: "Exact amounts, to sort and add up", icon: FileSpreadsheet, color: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200" },
] as const;
type Kind = (typeof OPTIONS)[number]["key"];

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Download button of the Ledger's party list: the parties shown, as PDF or Excel. */
export default function LedgerListDownload({ view }: { view: LedgerListView }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Kind | null>(null);
  const [companyName, setCompanyName] = useState("");
  const pagesRef = useRef<HTMLDivElement>(null);
  const today = new Date();
  const asOn = format(today, "dd MMM yyyy");

  function handleOpenChange(next: boolean) {
    if (busy) return;
    setOpen(next);
    // Only a heading: the file is still made if this cannot be loaded.
    if (next && !companyName) {
      getCompany().then((company) => setCompanyName(company?.companyName ?? "")).catch(console.error);
    }
  }

  async function handleDownload(kind: Kind) {
    try {
      setBusy(kind);
      const day = format(today, "yyyy-MM-dd");

      if (kind === "pdf") {
        const pages = Array.from(pagesRef.current?.querySelectorAll<HTMLElement>("[data-pdf-page]") ?? []);
        if (pages.length === 0) throw new Error("The PDF pages are not ready.");
        const file = await renderPagesToPdfFile(pages, ledgerListFileName(view.filterLabel, day, "pdf"));
        // The Android app cannot save a browser download; it opens its own chooser.
        if (!(await sharePdfNatively(file, { title: "Ledger" }))) downloadFile(file);
      } else {
        const buffer = await buildLedgerListWorkbook(view, companyName, asOn);
        const file = new File([buffer], ledgerListFileName(view.filterLabel, day, "xlsx"), { type: XLSX_TYPE });
        if (!(await shareFileNatively(file, { title: "Ledger" }))) downloadFile(file);
      }
      setOpen(false);
    } catch (error) {
      // The Android app's chooser was closed without picking an app.
      if (error instanceof Error && /cancell?ed/i.test(error.message)) return;
      console.error(error);
      toast.error(`Unable to make the ${kind === "pdf" ? "PDF" : "Excel"} file. Please try again.`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          render={
            <Button size="lg" className="bg-white text-[#14406b] shadow-md shadow-black/20 hover:bg-sky-50 hover:shadow-lg" />
          }
        >
          <Download />
          Download
          <ChevronDown />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 gap-1.5">
          <PopoverTitle className="px-1.5 pt-1 text-xs text-muted-foreground">
            Showing: {view.filterLabel} ({view.rows.length})
          </PopoverTitle>
          {OPTIONS.map(({ key, label, hint, icon: Icon, color }) => (
            <button
              key={key}
              type="button"
              disabled={busy !== null}
              onClick={() => handleDownload(key)}
              className="flex items-center gap-3 rounded-lg p-2 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            >
              <span className={`flex size-10 shrink-0 items-center justify-center rounded-lg ${color}`}>
                {busy === key ? <Loader2 className="size-5 animate-spin" /> : <Icon className="size-5" />}
              </span>
              <span>
                <span className="block font-semibold">{label}</span>
                <span className="block text-xs text-muted-foreground">{busy === key ? "Preparing the file..." : hint}</span>
              </span>
            </button>
          ))}
        </PopoverContent>
      </Popover>

      {open &&
        createPortal(
          <div aria-hidden style={{ position: "fixed", top: 0, left: "-10000px", zIndex: -1 }} ref={pagesRef}>
            <LedgerListPdf view={view} companyName={companyName} asOn={asOn} />
          </div>,
          document.body
        )}
    </>
  );
}
