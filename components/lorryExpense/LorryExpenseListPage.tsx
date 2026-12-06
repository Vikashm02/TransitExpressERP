"use client";

import { useEffect, useMemo, useState } from "react";
import { createdOnColumn, exportCsv, type ExportColumn } from "@/lib/exportColumns";
import { matchesListSearch } from "@/lib/listSearch";
import { toast } from "sonner";
import { getUserFacingError } from "@/lib/errors/getUserFacingError";
import { Banknote, FileDown, HandCoins, IndianRupee, Upload, Wallet } from "lucide-react";
import PayAdvancesDialog, { type PayMode } from "./PayAdvancesDialog";
import PaymentReceiptShareDialog from "./PaymentReceiptShareDialog";

import PageHeader from "@/components/ui/PageHeader";
import LearningPageChrome from "@/components/help/LearningPageChrome";
import { financialsPageHelp } from "@/lib/help";
import SearchToolbar from "@/components/common/SearchToolbar";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import StatCard from "@/components/ui/StatCard";
import FormField from "@/components/ui/FormField";
import FormDatePicker from "@/components/ui/FormDatePicker";
import FormSelect from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import LorryExpenseDialog from "./LorryExpenseDialog";
import LorryExpenseBulkUploadDialog from "./LorryExpenseBulkUploadDialog";
import LorryExpenseTable, { type LorryExpenseListRow } from "./LorryExpenseTable";
import type { FinancialsLrCommercial, LorryExpense } from "./lorryExpense.schema";
import { LORRY_EXPENSE_STATUS_SELECT_OPTIONS } from "./lorryExpense.schema";
import { downloadLorryExpenseUploadTemplate } from "./lorryExpenseBulkUpload";

import {
  createLorryExpense,
  deleteLorryExpense,
  getBeneficiaryNameSuggestions,
  getCreditUsedByBeneficiary,
  type PaymentReceipt,
  getBrokerNameSuggestions,
  getLorryExpenses,
  updateLorryExpense,
  type LorryExpenseRecord,
} from "@/components/services/lorryExpense.service";
import { getLRs, updateLRFinancials, type LRRecord } from "@/components/services/lr.service";
import { syncVehicleOwnerFromBroker } from "@/components/services/vehicle.service";
import { calculateLR } from "@/lib/calculations/lrCalculations";
import { estimateAdvance, withPodUnloadingWeight } from "@/lib/calculations/financialsWeights";
import { getPods } from "@/components/services/pod.service";
import {
  calculateFinancialProfitLoss,
  pendingAdvances,
  calculateLorrySettlement,
} from "@/lib/calculations/lorrySettlement";
import { useAuth } from "@/lib/auth/AuthProvider";
import { isDraftEntry } from "@/lib/entryStatus";
import {
  STAFF_EDIT_WINDOW_EXPIRED_MESSAGE,
  canStaffEditRecord,
  isWithinEditWindow,
} from "@/lib/editWindow";

/** Supabase / RPC authorization failures for Financials writes. */
function isFinancialsPermissionError(error: unknown): boolean {
  const err = error as { code?: string; message?: string; details?: string } | null;
  const text = `${err?.message ?? ""} ${err?.details ?? ""}`.toLowerCase();
  if (text.includes("not permitted to edit financials")) return true;
  // Postgres RLS denial on lorry_expenses insert/update
  if (err?.code === "42501") return true;
  if (text.includes("row-level security")) return true;
  return false;
}

const PAGE_SIZE = 10;

function money(value: number): string {
  return `₹ ${value.toFixed(2)}`;
}

/**
 * Financials landing (formerly Lorry Expenses). Filters by LR Date,
 * Broker, and Beneficiary. Permission key remains `lorry_expenses`.
 */
/** Local calendar day (YYYY-MM-DD) of a timestamp. */
function localDay(value: string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function LorryExpenseListPage() {
  const { isCreator, isAdmin, hasPermission, hasAction } = useAuth();
  const canCreate = hasPermission("lorry_expenses", "create_view");
  const canEdit =
    hasPermission("lorry_expenses", "edit") || hasAction("lorry_expenses", "edit");
  const canContinueDraft = canCreate || canEdit;
  const canDelete = isCreator;

  const [expenses, setExpenses] = useState<LorryExpenseRecord[]>([]);
  const [lrs, setLrs] = useState<LRRecord[]>([]);
  /** POD unloading weight by LR number — present means the POD is created. */
  const [podWeightByLr, setPodWeightByLr] = useState<Map<string, number>>(new Map());
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [brokerFilter, setBrokerFilter] = useState("");
  const [beneficiaryFilter, setBeneficiaryFilter] = useState("");
  const [expenseStatusFilter, setExpenseStatusFilter] = useState<"all" | "pending" | "completed">(
    "all"
  );
  /** Pending advance = advance amount entered without a date (planned, not paid). */
  const [advanceFilter, setAdvanceFilter] = useState<"all" | "pending">("all");
  const [advanceEnteredOn, setAdvanceEnteredOn] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [payMode, setPayMode] = useState<PayMode>("advance");
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);
  // A just-saved payment's receipt is emailed automatically; history ones on request.
  const [receiptAutoEmail, setReceiptAutoEmail] = useState(false);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [creditUsedByBeneficiary, setCreditUsedByBeneficiary] = useState<Map<string, number>>(new Map());
  const [payKey, setPayKey] = useState(0);
  const [brokerSuggestions, setBrokerSuggestions] = useState<string[]>([]);
  const [beneficiarySuggestions, setBeneficiarySuggestions] = useState<string[]>([]);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<LorryExpenseRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [bulkUploadOpen, setBulkUploadOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<LorryExpenseListRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    try {
      setLoading(true);
      const [expenseData, lrData, brokers, beneficiaries, podData] = await Promise.all([
        getLorryExpenses(),
        getLRs(),
        getBrokerNameSuggestions(),
        getBeneficiaryNameSuggestions(),
        getPods(),
      ]);
      setExpenses(expenseData);
      setLrs(lrData);
      setPodWeightByLr(new Map(podData.map((pod) => [pod.lrNumber, Number(pod.unloadingWeight) || 0])));
      // Credit already used in earlier receipts (empty before migration 131).
      setCreditUsedByBeneficiary(await getCreditUsedByBeneficiary().catch(() => new Map<string, number>()));
      setBrokerSuggestions(brokers);
      setBeneficiarySuggestions(beneficiaries);
    } catch (error) {
      console.error(error);
      toast.error("Unable to load Financials.");
    } finally {
      setLoading(false);
    }
  }

  const rows: LorryExpenseListRow[] = useMemo(
    () =>
      expenses
        .map((expense) => {
          const lr = lrs.find((record) => String(record.id) === String(expense.lrId));
          const podWeight = lr ? podWeightByLr.get(lr.lrNumber) : undefined;
          // Hire/bill on the POD's unloading weight (the LR's own field stays 0).
          const calc = lr ? calculateLR(withPodUnloadingWeight(lr, podWeight)) : null;
          const settlement = calculateLorrySettlement({
            lorryHireAmount: calc?.lorryHireAmount ?? 0,
            driverAdvance: expense.driverAdvance,
            driverAdvance1Date: expense.driverAdvance1Date,
            driverAdvance2: expense.driverAdvance2,
            driverAdvance2Date: expense.driverAdvance2Date,
            dieselAdvance: expense.dieselAdvance,
            loadingCharges: expense.loadingCharges,
            unloadingCharges: expense.unloadingCharges,
            detentionCharges: expense.detentionCharges,
            hamali: expense.hamali,
            commission: expense.commission,
            otherExpense: expense.otherExpense,
            stChalan: expense.stChalan,
            otherDeduction: expense.otherDeduction,
            finalAmountPaid: expense.finalAmountPaid,
            tdsPercentage: expense.tdsPercentage,
          });
          const billAmount = calc?.billAmount ?? 0;
          const profitLoss = calculateFinancialProfitLoss(billAmount, settlement.totalExpenses);

          return {
            ...expense,
            lrNumber: lr?.lrNumber ?? "",
            lrDate: lr?.lrDate ?? "",
            consignor: lr?.consignor ?? "",
            consignee: lr?.consignee ?? "",
            vehicleNumber: lr?.vehicleNumber ?? "",
            billAmount,
            lorryHireAmount: calc?.lorryHireAmount ?? 0,
            totalExpenses: settlement.totalExpenses,
            balancePayable: settlement.balancePayable,
            profitLoss,
            // Only dated (paid) advances are paid; undated ones are pending.
            totalPaid:
              (expense.driverAdvance1Date ? expense.driverAdvance : 0) +
              (expense.driverAdvance2Date ? expense.driverAdvance2 : 0) +
              expense.finalAmountPaid,
            pendingAdvance: pendingAdvances(expense).reduce((sum, p) => sum + p.amount, 0),
            hasPod: podWeight !== undefined,
          };
        })
        .filter((row) => Boolean(row.lrNumber)),
    [expenses, lrs, podWeightByLr]
  );

  const filteredRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    const brokerQ = brokerFilter.trim().toLowerCase();
    const beneficiaryQ = beneficiaryFilter.trim().toLowerCase();

    return rows.filter((row) => {
      if (fromDate && (!row.lrDate || row.lrDate < fromDate)) return false;
      if (toDate && (!row.lrDate || row.lrDate > toDate)) return false;
      if (brokerQ && !row.brokerName.toLowerCase().includes(brokerQ)) return false;
      if (beneficiaryQ && !row.beneficiaryName.toLowerCase().includes(beneficiaryQ)) {
        return false;
      }
      if (expenseStatusFilter !== "all" && row.expenseStatus !== expenseStatusFilter) {
        return false;
      }
      if (advanceFilter === "pending" && !(row.pendingAdvance > 0 && row.entryStatus !== "draft")) return false;
      // "Advance entered on" = the day the Financials entry was saved.
      if (advanceEnteredOn && localDay(row.created_at) !== advanceEnteredOn) return false;
      if (!query) return true;
      return matchesListSearch(query, [row.lrNumber, row.lrDate, row.consignor, row.consignee, row.vehicleNumber, row.brokerName, row.beneficiaryName, row.expenseStatus, row.lorryHireAmount, row.totalExpenses, row.balancePayable]);
    });
  }, [rows, search, fromDate, toDate, brokerFilter, beneficiaryFilter, expenseStatusFilter, advanceFilter, advanceEnteredOn]);

  const pendingSummary = useMemo(() => {
    if (advanceFilter !== "pending") return null;
    const withPending = filteredRows.filter((row) => row.pendingAdvance > 0);
    return {
      lrs: withPending.length,
      advances: withPending.reduce((n, row) => n + pendingAdvances(row).length, 0),
      total: withPending.reduce((sum, row) => sum + row.pendingAdvance, 0),
    };
  }, [filteredRows, advanceFilter]);

  const stats = useMemo(() => {
    const totalExpenses = filteredRows.reduce((sum, row) => sum + row.totalExpenses, 0);
    const totalBalancePayable = filteredRows.reduce((sum, row) => sum + row.balancePayable, 0);
    return { totalExpenses, totalBalancePayable, count: filteredRows.length };
  }, [filteredRows]);

  const partySummary = useMemo(() => {
    const brokerActive = brokerFilter.trim().length > 0;
    const beneficiaryActive = beneficiaryFilter.trim().length > 0;
    if (!brokerActive && !beneficiaryActive) return null;

    return {
      label: brokerActive && beneficiaryActive
        ? "Broker + Beneficiary"
        : brokerActive
          ? "Broker"
          : "Beneficiary",
      totalLrs: filteredRows.length,
      totalLorryHire: filteredRows.reduce((sum, row) => sum + row.lorryHireAmount, 0),
      totalPaid: filteredRows.reduce((sum, row) => sum + row.totalPaid, 0),
      totalPending: filteredRows.reduce((sum, row) => sum + row.balancePayable, 0),
    };
  }, [filteredRows, brokerFilter, beneficiaryFilter]);

  function handleAdd() {
    setEditingExpense(null);
    setDialogOpen(true);
  }

  function handleEdit(row: LorryExpenseListRow) {
    if (isDraftEntry(row.entryStatus)) return;
    if (!canStaffEditRecord(isAdmin, canEdit, row)) {
      toast.error(
        canEdit
          ? STAFF_EDIT_WINDOW_EXPIRED_MESSAGE
          : "You do not have permission to edit finalized Financials."
      );
      return;
    }
    const expense = expenses.find((item) => item.id === row.id) ?? null;
    setEditingExpense(expense);
    setDialogOpen(true);
  }

  function handleContinueDraft(row: LorryExpenseListRow) {
    if (!isDraftEntry(row.entryStatus)) return;
    if (!canStaffEditRecord(isAdmin, canContinueDraft, row)) {
      toast.error(
        canContinueDraft
          ? STAFF_EDIT_WINDOW_EXPIRED_MESSAGE
          : "You do not have permission to continue this draft."
      );
      return;
    }
    const expense = expenses.find((item) => item.id === row.id) ?? null;
    setEditingExpense(expense);
    setDialogOpen(true);
  }

  function handleDialogOpenChange(open: boolean) {
    setDialogOpen(open);
    if (!open) setEditingExpense(null);
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;

    try {
      setDeleting(true);
      await deleteLorryExpense(deleteTarget.id);
      toast.success("Financials entry deleted successfully.");
      setDeleteTarget(null);
      await loadData();
    } catch (error) {
      console.error(error);
      toast.error(getUserFacingError(error, "Unable to delete Financials entry."));
    } finally {
      setDeleting(false);
    }
  }

  async function handleAutosave(
    values: LorryExpense,
    existingId: number | null
  ): Promise<number | null> {
    const draftValues = { ...values, entryStatus: "draft" as const };
    if (existingId) {
      // Stale-dialog guard: an autosave is still an UPDATE (DB RLS authoritative).
      const autosaveTarget =
        expenses.find((item) => item.id === existingId) ?? editingExpense;
      if (autosaveTarget && !canStaffEditRecord(isAdmin, canContinueDraft, autosaveTarget)) {
        toast.error(STAFF_EDIT_WINDOW_EXPIRED_MESSAGE);
        return null;
      }
      const updated = await updateLorryExpense(existingId, draftValues);
      setEditingExpense(updated);
      return updated.id;
    }
    const created = await createLorryExpense(draftValues);
    setEditingExpense(created);
    await loadData();
    return created.id;
  }

  async function handleSubmit(
    values: LorryExpense,
    existingId: number | null,
    commercial: FinancialsLrCommercial
  ) {
    try {
      setSaving(true);

      const linkedLr = lrs.find((record) => String(record.id) === String(values.lrId));
      if (!linkedLr) {
        toast.error("Linked LR was not found.");
        return;
      }

      // Staff 48h window applies to the linked LR's ORIGINAL created_at
      // for the commercial RPC as well (DB RPC check authoritative).
      if (!isAdmin && !isWithinEditWindow(linkedLr)) {
        toast.error(STAFF_EDIT_WINDOW_EXPIRED_MESSAGE);
        return;
      }

      // Narrow Financials RPC — does not use updateLR() / lr.edit.
      await updateLRFinancials(String(linkedLr.id), {
        billRate: commercial.billRate,
        billRateType: commercial.billRateType,
        guaranteedWeight: commercial.guaranteedWeight,
        lorryHireRate: commercial.lorryHireRate,
        lorryHireType: commercial.lorryHireType,
        lorryHireGuaranteedWeight: commercial.lorryHireGuaranteedWeight,
      });

      if (existingId) {
        const submitTarget =
          expenses.find((item) => item.id === existingId) ?? editingExpense;
        if (editingExpense && isDraftEntry(editingExpense.entryStatus)) {
          if (!canStaffEditRecord(isAdmin, canContinueDraft, submitTarget)) {
            toast.error(
              canContinueDraft
                ? STAFF_EDIT_WINDOW_EXPIRED_MESSAGE
                : "You do not have permission to continue this draft."
            );
            return;
          }
        } else if (!canStaffEditRecord(isAdmin, canEdit, submitTarget)) {
          toast.error(
            canEdit
              ? STAFF_EDIT_WINDOW_EXPIRED_MESSAGE
              : "You do not have permission to edit finalized Financials."
          );
          return;
        }
        await updateLorryExpense(existingId, { ...values, entryStatus: "final" });
      } else {
        await createLorryExpense({ ...values, entryStatus: "final" });
      }

      // Broker → Vehicle Master owner_name only after Financials save succeeds.
      try {
        await syncVehicleOwnerFromBroker({
          vehicleNumber: linkedLr.vehicleNumber,
          brokerName: values.brokerName,
        });
        toast.success(
          existingId
            ? "Financials updated successfully."
            : "Financials saved successfully."
        );
      } catch (syncError) {
        console.error(syncError);
        toast.error(
          "Financials save हो गया, लेकिन Vehicle Master Owner update नहीं हुआ।"
        );
      }

      setDialogOpen(false);
      setEditingExpense(null);
      await loadData();
    } catch (error) {
      console.error(error);
      const errorText = error instanceof Error ? error.message.toLowerCase() : "";
      if (errorText.includes("edit window has expired")) {
        toast.error(STAFF_EDIT_WINDOW_EXPIRED_MESSAGE);
      } else if (isFinancialsPermissionError(error)) {
        toast.error("You do not have permission to edit Financials for this LR.");
      } else {
        toast.error(getUserFacingError(error, "Unable to save Financials."));
      }
    } finally {
      setSaving(false);
    }
  }

  const editingLR = editingExpense
    ? lrs.find((lr) => String(lr.id) === String(editingExpense.lrId)) ?? null
    : null;

  async function handleDownloadTemplate() {
    try {
      await downloadLorryExpenseUploadTemplate();
    } catch (error) {
      console.error(error);
      toast.error("Unable to generate the upload template.");
    }
  }

  function openPay(mode: PayMode) {
    setPayMode(mode);
    setPayKey((k) => k + 1);
    setPayOpen(true);
  }

  function clearFilters() {
    setFromDate("");
    setToDate("");
    setBrokerFilter("");
    setBeneficiaryFilter("");
    setExpenseStatusFilter("all");
    setAdvanceFilter("all");
    setAdvanceEnteredOn("");
  }

  return (
    <div className="space-y-6">
      <LearningPageChrome content={financialsPageHelp} className="-mb-2" />
      <PageHeader
        title="Financials"
        buttonText="Add Financials"
        onAdd={handleAdd}
        showAddButton={canCreate}
        extraActions={
          canCreate || canEdit ? (
            <Button
              variant="outline"
              size="lg"
              className="w-full min-h-10 sm:w-auto"
              onClick={() => openPay("advance")}
            >
              <HandCoins className="mr-2 h-4 w-4" />
              Pay advances
            </Button>
          ) : null
        }
        secondaryActions={
          canCreate || canEdit ? (
            <Button variant="outline" size="lg" className="w-full min-h-10 sm:w-auto" onClick={() => openPay("balance")}>
              <Banknote className="mr-2 h-4 w-4" />
              Pay balance
            </Button>
          ) : null
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard icon={Wallet} title="LRs with Financials" value={stats.count} />
        <StatCard
          icon={IndianRupee}
          title="Total Expenses"
          value={money(stats.totalExpenses)}
        />
        <StatCard
          icon={IndianRupee}
          title="Total Balance Payable"
          value={money(stats.totalBalancePayable)}
        />
      </div>

      <div className="rounded-xl border border-orange-200/70 bg-orange-50/40 p-4 dark:bg-orange-950/20">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-orange-900 dark:text-orange-200">
            Filters
          </h3>
          <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
            Clear
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <FormDatePicker
            label="From Date (LR Date)"
            id="fin-from-date"
            value={fromDate}
            onChange={setFromDate}
          />
          <FormDatePicker
            label="To Date (LR Date)"
            id="fin-to-date"
            value={toDate}
            onChange={setToDate}
          />
          <FormField label="Broker Name" htmlFor="fin-filter-broker">
            <Input
              id="fin-filter-broker"
              list="fin-filter-broker-list"
              value={brokerFilter}
              onChange={(e) => setBrokerFilter(e.target.value)}
              placeholder="All brokers"
              autoComplete="off"
            />
            <datalist id="fin-filter-broker-list">
              {brokerSuggestions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </FormField>
          <FormField label="Beneficiary Name" htmlFor="fin-filter-beneficiary">
            <Input
              id="fin-filter-beneficiary"
              list="fin-filter-beneficiary-list"
              value={beneficiaryFilter}
              onChange={(e) => setBeneficiaryFilter(e.target.value)}
              placeholder="All beneficiaries"
              autoComplete="off"
            />
            <datalist id="fin-filter-beneficiary-list">
              {beneficiarySuggestions.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </FormField>
          <FormSelect
            label="Expense Status"
            id="fin-filter-expense-status"
            value={expenseStatusFilter}
            onValueChange={(value) =>
              setExpenseStatusFilter(value as "all" | "pending" | "completed")
            }
            options={[
              { value: "all", label: "All" },
              ...LORRY_EXPENSE_STATUS_SELECT_OPTIONS.map((option) => ({
                value: option.value,
                label: option.label,
              })),
            ]}
          />
          <FormSelect
            label="Advance"
            id="fin-filter-advance"
            value={advanceFilter}
            onValueChange={(value) => setAdvanceFilter(value as "all" | "pending")}
            options={[
              { value: "all", label: "All" },
              { value: "pending", label: "Pending advances (no date)" },
            ]}
          />
          <FormDatePicker
            label="Advance entered on"
            id="fin-advance-entered-on"
            value={advanceEnteredOn}
            onChange={setAdvanceEnteredOn}
          />
        </div>

        {pendingSummary && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-orange-200 bg-card p-4">
            <div className="grid grid-cols-2 gap-x-8 gap-y-1 sm:grid-cols-3">
              <div>
                <p className="text-xs text-muted-foreground">Pending advances</p>
                <p className="text-base font-semibold">{pendingSummary.advances} on {pendingSummary.lrs} LR{pendingSummary.lrs === 1 ? "" : "s"}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Total pending advance{beneficiaryFilter.trim() ? ` (${beneficiaryFilter.trim()})` : ""}</p>
                <p className="text-base font-semibold text-orange-700 dark:text-orange-400">{money(pendingSummary.total)}</p>
              </div>
            </div>
            {(canCreate || canEdit) && pendingSummary.advances > 0 ? (
              <Button
                variant="outline"
                onClick={() => openPay("advance")}
              >
                <HandCoins className="mr-2 h-4 w-4" />
                Pay these advances
              </Button>
            ) : null}
          </div>
        )}

        {partySummary && (
          <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-orange-200 bg-card p-4 sm:grid-cols-4">
            <div>
              <p className="text-xs text-muted-foreground">{partySummary.label} — Total LRs</p>
              <p className="text-base font-semibold">{partySummary.totalLrs}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Lorry Hire</p>
              <p className="text-base font-semibold">{money(partySummary.totalLorryHire)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Paid</p>
              <p className="text-base font-semibold">{money(partySummary.totalPaid)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Total Pending</p>
              <p className="text-base font-semibold text-orange-700 dark:text-orange-400">
                {money(partySummary.totalPending)}
              </p>
            </div>
          </div>
        )}
      </div>

      <SearchToolbar
        search={search}
        onSearchChange={setSearch}
        placeholder="Search LR no., date, party, vehicle, broker, beneficiary, amount..."
        onRefresh={loadData}
        onExport={() => {
          // Driver, weights and rates shown in the Financials form come from the LR.
          const lrById = new Map(lrs.map((lr) => [String(lr.id), lr]));
          const lrOf = (r: LorryExpenseListRow) => lrById.get(String(r.lrId));
          exportCsv("financials", [
            { header: "LR Number", value: (r) => r.lrNumber },
            { header: "LR Date", value: (r) => r.lrDate },
            { header: "Consignor", value: (r) => r.consignor },
            { header: "Consignee", value: (r) => r.consignee },
            { header: "Vehicle Number", value: (r) => r.vehicleNumber },
            { header: "Driver Name", value: (r) => lrOf(r)?.driverName },
            { header: "Loading Weight", value: (r) => lrOf(r)?.loadingWeight },
            { header: "Unloading Weight (POD)", value: (r) => podWeightByLr.get(r.lrNumber) ?? "" },
            { header: "Expense Status", value: (r) => r.expenseStatus },
            { header: "Bill Rate", value: (r) => lrOf(r)?.billRate },
            { header: "Bill Rate Type", value: (r) => lrOf(r)?.billRateType },
            { header: "Guaranteed Weight", value: (r) => lrOf(r)?.guaranteedWeight },
            { header: "Bill Amount", value: (r) => r.billAmount },
            { header: "Hire Rate", value: (r) => lrOf(r)?.lorryHireRate },
            { header: "Hire Type", value: (r) => lrOf(r)?.lorryHireType },
            { header: "Hire Guaranteed Weight", value: (r) => lrOf(r)?.lorryHireGuaranteedWeight },
            { header: "Hire Amount", value: (r) => r.lorryHireAmount },
            { header: "Hire type for advance", value: (r) => r.advanceHireType },
            {
              header: "Advance amount (estimate)",
              value: (r) => {
                const lr = lrOf(r);
                return lr ? estimateAdvance(lr, r.advanceHireType ?? "Per Ton (Loading)", podWeightByLr.get(r.lrNumber)) : "";
              },
            },
            { header: "Driver Advance 1", value: (r) => r.driverAdvance },
            { header: "Driver Advance 1 Date", value: (r) => r.driverAdvance1Date },
            { header: "Driver Advance 2", value: (r) => r.driverAdvance2 },
            { header: "Driver Advance 2 Date", value: (r) => r.driverAdvance2Date },
            { header: "Diesel Advance (older entries)", value: (r) => r.dieselAdvance || "" },
            { header: "Loading Charges", value: (r) => r.loadingCharges },
            { header: "Unloading Charges", value: (r) => r.unloadingCharges },
            { header: "Detention Charges", value: (r) => r.detentionCharges },
            { header: "Hamali", value: (r) => r.hamali },
            { header: "Commission", value: (r) => r.commission },
            { header: "Other Expense", value: (r) => r.otherExpense },
            { header: "Broker Name", value: (r) => r.brokerName },
            { header: "Beneficiary Name", value: (r) => r.beneficiaryName },
            { header: "ST Chalan", value: (r) => r.stChalan },
            { header: "TDS (%)", value: (r) => r.tdsPercentage },
            { header: "Any Other Deduction", value: (r) => r.otherDeduction },
            { header: "Final Amount Paid", value: (r) => r.finalAmountPaid },
            { header: "Balance Paid On", value: (r) => r.balancePaidOn },
            { header: "Remarks / Notes", value: (r) => r.remarks },
            { header: "Total Expenses", value: (r) => r.totalExpenses },
            { header: "Total Paid", value: (r) => r.totalPaid },
            { header: "Balance Payable", value: (r) => r.balancePayable },
            { header: "Profit / Loss", value: (r) => r.profitLoss },
            createdOnColumn<LorryExpenseListRow>((r) => r.created_at),
          ] satisfies ExportColumn<LorryExpenseListRow>[], filteredRows);
        }}
        actions={[
          {
            key: "download-template",
            label: "Download Template",
            icon: FileDown,
            onClick: handleDownloadTemplate,
          },
          {
            key: "bulk-upload",
            label: "Bulk Upload",
            icon: Upload,
            onClick: () => setBulkUploadOpen(true),
          },
        ]}
      />

      <PayAdvancesDialog
        key={`${payMode}-${payKey}`}
        open={payOpen}
        onOpenChange={setPayOpen}
        mode={payMode}
        rows={rows}
        creditUsedByBeneficiary={creditUsedByBeneficiary}
        initialBeneficiary={beneficiaryFilter}
        onPaid={async (saved) => {
          setReceiptAutoEmail(true);
          setReceipt(saved);
          await loadData();
        }}
        onShareReceipt={(r, autoEmail) => { setReceiptAutoEmail(Boolean(autoEmail)); setReceipt(r); }}
        historyRefreshKey={historyRefreshKey}
      />
      {/* Keyed per receipt so its picture is always made fresh for that receipt. */}
      <PaymentReceiptShareDialog
        key={receipt?.receiptNo ?? "none"}
        receipt={receipt}
        autoEmail={receiptAutoEmail}
        onOpenChange={(o) => { if (!o) { setReceipt(null); setHistoryRefreshKey((k) => k + 1); } }}
      />

      <LorryExpenseTable
        rows={filteredRows}
        loading={loading}
        pageSize={PAGE_SIZE}
        onEdit={handleEdit}
        onContinueDraft={handleContinueDraft}
        onDelete={setDeleteTarget}
        canEdit={canEdit}
        canContinueDraft={canContinueDraft}
        canDelete={canDelete}
        isAdmin={isAdmin}
      />

      <LorryExpenseDialog
        open={dialogOpen}
        onOpenChange={handleDialogOpenChange}
        lorryExpense={editingExpense}
        lr={editingLR}
        loading={saving}
        onSubmit={handleSubmit}
        // Autosave only for new Financials or a draft — never for an existing
        // final entry, or opening Edit would turn it back into a draft.
        onAutosave={
          canContinueDraft && (!editingExpense || isDraftEntry(editingExpense.entryStatus))
            ? handleAutosave
            : undefined
        }
      />

      <LorryExpenseBulkUploadDialog
        open={bulkUploadOpen}
        onOpenChange={setBulkUploadOpen}
        existingLRs={lrs}
        existingLorryExpenses={expenses}
        onImported={loadData}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Financials entry"
        description={
          deleteTarget
            ? `Are you sure you want to delete Financials for LR "${deleteTarget.lrNumber}"? This action cannot be undone.`
            : undefined
        }
        confirmLabel="Delete"
        variant="destructive"
        loading={deleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
