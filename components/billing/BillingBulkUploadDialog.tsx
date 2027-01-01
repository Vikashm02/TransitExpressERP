"use client";

import { useState } from "react";
import { toast } from "sonner";
import { getUserFacingError } from "@/lib/errors/getUserFacingError";
import { UploadCloud } from "lucide-react";

import FormDialog from "@/components/ui/FormDialog";
import { Button } from "@/components/ui/button";

import { formatInvoiceNumber, invoiceNumberValue } from "@/lib/invoiceNumber";
import {
  parseAndValidateBillingUpload,
  type BillingUploadGroup,
  type BillingUploadRowError,
} from "./billingBulkUpload";
import RateCheckDialog, { type RateWarning } from "./RateCheckDialog";
import { getBills } from "@/components/services/billing.service";
import { importUpload } from "@/components/services/uploadBatch.service";
import { getCompany } from "@/components/services/company.service";
import { getBillingParties } from "@/components/services/billingParty.service";
import { getLRs } from "@/components/services/lr.service";
import { getPods } from "@/components/services/pod.service";

interface BillingBulkUploadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void | Promise<void>;
}

export default function BillingBulkUploadDialog({
  open,
  onOpenChange,
  onImported,
}: BillingBulkUploadDialogProps) {
  const [fileName, setFileName] = useState("");
  const [parsing, setParsing] = useState(false);
  const [hasParsed, setHasParsed] = useState(false);
  const [groups, setGroups] = useState<BillingUploadGroup[]>([]);
  const [errors, setErrors] = useState<BillingUploadRowError[]>([]);
  const [warnings, setWarnings] = useState<RateWarning[]>([]);
  const [askRates, setAskRates] = useState(false);
  const [importing, setImporting] = useState(false);

  function resetState() {
    setFileName("");
    setHasParsed(false);
    setGroups([]);
    setErrors([]);
    setWarnings([]);
    setAskRates(false);
  }

  function handleOpenChange(next: boolean) {
    if (importing) return;
    if (!next) resetState();
    onOpenChange(next);
  }

  async function handleFileSelect(file: File) {
    setFileName(file.name);
    setHasParsed(false);
    setGroups([]);
    setErrors([]);
    setWarnings([]);

    try {
      setParsing(true);
      const [billingParties, lrs, pods, company] = await Promise.all([
        getBillingParties(),
        getLRs(),
        getPods(),
        getCompany(),
      ]);

      if (!company) {
        toast.error("Company settings are not configured. Configure LR prefix settings before bulk upload.");
        setHasParsed(true);
        setGroups([]);
        setErrors([
          {
            excelRow: 1,
            messages: ["Company settings are not configured."],
          },
        ]);
        return;
      }

      const existingBills = await getBills();
      const result = await parseAndValidateBillingUpload(
        file,
        billingParties,
        lrs,
        pods,
        { prefix: company.lrPrefix || "LR", prefixLength: company.lrPrefixLength || 4 },
        { prefix: company.invoicePrefix ?? "", prefixLength: company.invoicePrefixLength || 4 },
        existingBills.map((bill) => bill.billNumber),
      );
      setGroups(result.groups);
      setErrors(result.errors);
      setWarnings(result.warnings ?? []);
      setHasParsed(true);
    } catch (error) {
      console.error(error);
      toast.error("Unable to read this file. Confirm it's a valid .xlsx file based on the downloaded template.");
    } finally {
      setParsing(false);
    }
  }

  async function handleImport() {
    if (groups.length === 0) return;

    try {
      setImporting(true);

      const company = await getCompany();
      if (!company) {
        toast.error("Configure Company Settings (Invoice Prefix) before creating a Bill.");
        return;
      }

      const invoiceFormat = { prefix: company.invoicePrefix ?? "", prefixLength: company.invoicePrefixLength || 4 };
      // Old bills keep the Bill Number from the sheet. Bills left blank get
      // the next running number, starting after the highest uploaded one so
      // they can never clash; the running number ends past both.
      const highestUploaded = Math.max(
        0,
        ...groups.map((group) => invoiceNumberValue(group.values.billNumber, invoiceFormat) ?? 0)
      );
      let nextRunningNumber = Math.max(company.invoiceRunningNumber ?? 0, highestUploaded);

      const bills = groups.map((group) => {
        let billNumber = group.values.billNumber;
        if (!billNumber) {
          nextRunningNumber += 1;
          billNumber = formatInvoiceNumber(nextRunningNumber, invoiceFormat);
        }
        return {
          bill_number: billNumber,
          bill_date: group.values.billDate,
          billing_party_id: group.values.billingPartyId,
          po_number: group.values.poNumber,
          lines: group.lines.map((line) => ({ lr_id: line.lrId, weight: line.weight, rate: line.rate, freight: line.freight })),
        };
      });

      // Saved in one step: all bills or none (migration 138).
      const count = await importUpload("billing", fileName, bills, nextRunningNumber);

      toast.success(`${count} bill${count === 1 ? "" : "s"} imported successfully.`);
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

  const lrCount = groups.reduce((sum, group) => sum + group.lines.length, 0);

  return (
    <FormDialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Bulk Upload Bills"
      description="Upload a completed template to import multiple bills. Enter numeric LR numbers only (e.g. 19305)."
      loading={importing}
      loadingText="Importing bills..."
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
            onClick={() => (warnings.length > 0 ? setAskRates(true) : handleImport())}
            disabled={importing || parsing || groups.length === 0}
          >
            {importing
              ? "Importing..."
              : `Import ${groups.length > 0 ? groups.length : ""} Bill${groups.length === 1 ? "" : "s"}`}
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
            onClick={() => document.getElementById("billing-bulk-upload-input")?.click()}
          >
            <UploadCloud className="mr-2 h-4 w-4" />
            Choose File
          </Button>

          <input
            id="billing-bulk-upload-input"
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

        <p className="text-xs text-muted-foreground">
          Multiple rows sharing the same &quot;Bill Group&quot; value are combined into one Bill with multiple LRs.
          Bill Rate Type, Bill Rate and Guaranteed Weight are optional: leave them blank to use the rate in Financials.
        </p>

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

        {!parsing && hasParsed && errors.length === 0 && groups.length > 0 && (
          <p className="text-sm font-medium text-success">
            {groups.length} bill{groups.length === 1 ? "" : "s"} ({lrCount} LR{lrCount === 1 ? "" : "s"}) passed
            validation and {groups.length === 1 ? "is" : "are"} ready to import.
            {warnings.length > 0 && ` ${warnings.length} LR${warnings.length === 1 ? " has" : "s have"} a rate to check; you will be asked before the import.`}
          </p>
        )}

        {!parsing && hasParsed && errors.length === 0 && groups.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No data rows were found in the &quot;Upload Data&quot; sheet.
          </p>
        )}
      </div>

      <RateCheckDialog
        open={askRates}
        warnings={warnings}
        onCancel={() => setAskRates(false)}
        onProceed={() => {
          setAskRates(false);
          handleImport();
        }}
      />
    </FormDialog>
  );
}
