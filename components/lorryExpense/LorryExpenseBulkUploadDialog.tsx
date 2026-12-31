"use client";

import { useState } from "react";
import { toast } from "sonner";
import { getUserFacingError } from "@/lib/errors/getUserFacingError";
import { UploadCloud } from "lucide-react";

import FormDialog from "@/components/ui/FormDialog";
import { Button } from "@/components/ui/button";

import {
  parseAndValidateLorryExpenseUpload,
  type LorryExpenseUploadRow,
  type LorryExpenseUploadRowError,
} from "./lorryExpenseBulkUpload";
import { lorryExpenseToRow, type LorryExpenseRecord } from "@/components/services/lorryExpense.service";
import { importUpload } from "@/components/services/uploadBatch.service";
import { getCompany } from "@/components/services/company.service";
import type { LRRecord } from "@/components/services/lr.service";

interface LorryExpenseBulkUploadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Reuses the lists already loaded by LorryExpenseListPage — no extra fetch. */
  existingLRs: LRRecord[];
  existingLorryExpenses: LorryExpenseRecord[];
  onImported: () => void | Promise<void>;
}

export default function LorryExpenseBulkUploadDialog({
  open,
  onOpenChange,
  existingLRs,
  existingLorryExpenses,
  onImported,
}: LorryExpenseBulkUploadDialogProps) {
  const [fileName, setFileName] = useState("");
  const [parsing, setParsing] = useState(false);
  const [hasParsed, setHasParsed] = useState(false);
  const [rows, setRows] = useState<LorryExpenseUploadRow[]>([]);
  const [errors, setErrors] = useState<LorryExpenseUploadRowError[]>([]);
  const [importing, setImporting] = useState(false);

  function resetState() {
    setFileName("");
    setHasParsed(false);
    setRows([]);
    setErrors([]);
  }

  function handleOpenChange(next: boolean) {
    if (importing) return;
    if (!next) resetState();
    onOpenChange(next);
  }

  async function handleFileSelect(file: File) {
    setFileName(file.name);
    setHasParsed(false);
    setRows([]);
    setErrors([]);

    try {
      setParsing(true);
      const company = await getCompany();
      if (!company) {
        toast.error("Company settings are not configured. Configure LR prefix settings before bulk upload.");
        setHasParsed(true);
        setRows([]);
        setErrors([
          {
            excelRow: 1,
            messages: ["Company settings are not configured."],
          },
        ]);
        return;
      }

      const result = await parseAndValidateLorryExpenseUpload(
        file,
        existingLRs,
        existingLorryExpenses,
        {
          prefix: company.lrPrefix || "LR",
          prefixLength: company.lrPrefixLength || 4,
        },
      );
      setRows(result.rows);
      setErrors(result.errors);
      setHasParsed(true);
    } catch (error) {
      console.error(error);
      toast.error("Unable to read this file. Confirm it's a valid .xlsx file based on the downloaded template.");
    } finally {
      setParsing(false);
    }
  }

  async function handleImport() {
    if (rows.length === 0) return;

    try {
      setImporting(true);

      // Saved in one step: all rows or none (migration 138).
      const count = await importUpload("financials", fileName, rows.map(({ values, commercial }) => ({
        bill_rate: commercial.billRate,
        bill_rate_type: commercial.billRateType,
        guaranteed_weight: commercial.guaranteedWeight,
        lorry_hire_rate: commercial.lorryHireRate,
        lorry_hire_type: commercial.lorryHireType,
        lorry_hire_guaranteed_weight: commercial.lorryHireGuaranteedWeight,
        expense: lorryExpenseToRow(values),
      })));

      toast.success(`${count} ${count === 1 ? "Lorry Expense record" : "Lorry Expense records"} imported successfully.`);
      resetState();
      onOpenChange(false);
      await onImported();
    } catch (error) {
      console.error(error);
      toast.error(getUserFacingError(error, "Import failed. Nothing was saved. Please try again."));
    } finally {
      setImporting(false);
    }
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Bulk Upload Lorry Expenses"
      description="Upload a completed template to import multiple Lorry Expenses records. Enter numeric LR numbers only (e.g. 19305)."
      loading={importing}
      loadingText="Importing Lorry Expenses..."
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={importing}
          >
            Cancel
          </Button>

          <Button
            onClick={handleImport}
            disabled={importing || parsing || rows.length === 0}
          >
            {importing
              ? "Importing..."
              : `Import ${rows.length > 0 ? rows.length : ""} Record${rows.length === 1 ? "" : "s"}`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={parsing || importing}
            onClick={() => document.getElementById("lorry-expense-bulk-upload-input")?.click()}
          >
            <UploadCloud className="mr-2 h-4 w-4" />
            Choose File
          </Button>

          <input
            id="lorry-expense-bulk-upload-input"
            type="file"
            accept=".xlsx"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFileSelect(file);
              e.target.value = "";
            }}
          />

          <span className="truncate text-sm text-muted-foreground">
            {fileName || "No file selected"}
          </span>
        </div>

        {parsing && (
          <p className="text-sm text-muted-foreground">Reading and validating the file...</p>
        )}

        {!parsing && hasParsed && errors.length > 0 && (
          <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-4">
            <p className="text-sm font-medium text-destructive">
              {errors.length} row{errors.length === 1 ? "" : "s"} failed validation. Nothing was imported — fix
              these in the Excel file and upload it again.
            </p>

            <ul className="max-h-64 space-y-1 overflow-y-auto text-sm text-destructive">
              {errors.flatMap((error) =>
                error.messages.map((message, index) => (
                  <li key={`${error.excelRow}-${index}`}>
                    Row {error.excelRow}: {message}
                  </li>
                ))
              )}
            </ul>
          </div>
        )}

        {!parsing && hasParsed && errors.length === 0 && rows.length > 0 && (
          <p className="text-sm font-medium text-success">
            {rows.length} record{rows.length === 1 ? "" : "s"} passed validation and{" "}
            {rows.length === 1 ? "is" : "are"} ready to import.
          </p>
        )}

        {!parsing && hasParsed && errors.length === 0 && rows.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No data rows were found in the &quot;Upload Data&quot; sheet.
          </p>
        )}
      </div>
    </FormDialog>
  );
}
