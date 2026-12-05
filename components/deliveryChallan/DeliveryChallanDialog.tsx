"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import FormDialog from "@/components/ui/FormDialog";
import FormField from "@/components/ui/FormField";
import FormDatePicker from "@/components/ui/FormDatePicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import BlankableNumberInput from "@/components/common/BlankableNumberInput";
import LRLookup from "@/components/lookup/LRLookup";
import type { LRRecord } from "@/components/services/lr.service";
import type { DeliveryChallanRecord } from "@/components/services/deliveryChallan.service";
import { validateDeliveryChallan, type DeliveryChallan } from "./deliveryChallan.schema";
import type { FieldErrors } from "@/lib/validation";
import { pickFields } from "@/lib/utils";

export type DeliveryChallanDialogMode = "create" | "edit" | "view";

interface DeliveryChallanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: DeliveryChallanDialogMode;
  challan?: DeliveryChallanRecord | null;
  loading?: boolean;
  onSubmit: (values: DeliveryChallan) => void | Promise<void>;
  focusKey?: string;
}

const emptyState: DeliveryChallan = {
  lrNumber: "",
  lrDate: "",
  consignor: "",
  consignorAddress: "",
  consignorGst: "",
  consignee: "",
  consigneeAddress: "",
  consigneeGst: "",
  byName: "",
  poNumber: "",
  poDate: "",
  description: "",
  qty: 0,
  vehicleNumber: "",
  hsn: "",
  dcNumber: "",
};

function toEditable(record: DeliveryChallanRecord): DeliveryChallan {
  return pickFields(record, Object.keys(emptyState) as (keyof DeliveryChallan)[]);
}

/** Snapshot LR → Delivery Challan auto fields. QTY ← Loading Weight;
 * PO Number ← LR PO Number; PO Date ← LR PO Date when the LR has one
 * (never invented — if the LR has no PO date, the DC keeps its current
 * value). Manual fields (By / HSN) are left untouched so independent
 * DC edits are never wiped. */
function applyLrSnapshot(current: DeliveryChallan, lr: LRRecord): DeliveryChallan {
  return {
    ...current,
    lrNumber: lr.lrNumber,
    lrDate: lr.lrDate,
    consignor: lr.consignor,
    consignorAddress: lr.consignorAddress,
    consignorGst: lr.consignorGST,
    consignee: lr.consignee,
    consigneeAddress: lr.consigneeAddress,
    consigneeGst: lr.consigneeGST,
    // LR Material Description; the Material name only when the LR has none
    // (same rule as the LR → DC sync, migration 127).
    description: lr.materialDescription?.trim() ? lr.materialDescription : lr.material,
    qty: lr.loadingWeight,
    vehicleNumber: lr.vehicleNumber,
    poNumber: lr.poNumber,
    poDate: lr.poDate && lr.poDate.trim() !== "" ? lr.poDate : current.poDate,
  };
}

export default function DeliveryChallanDialog({
  open,
  onOpenChange,
  mode,
  challan,
  loading = false,
  onSubmit,
  focusKey,
}: DeliveryChallanDialogProps) {
  const [values, setValues] = useState<DeliveryChallan>(emptyState);
  const [errors, setErrors] = useState<FieldErrors<DeliveryChallan>>({});
  const [lookupOpen, setLookupOpen] = useState(false);
  const [lrFetched, setLrFetched] = useState(false);

  const readOnly = mode === "view";
  const focusRecordId = challan?.id ?? "new";
  const lrLocked = mode !== "create" || lrFetched;

  // Focus/highlight handling for notification deep links.
  const focusTimeoutRef = useRef<number | null>(null);
  const highlightTimeoutRef = useRef<number | null>(null);
  const highlightedElementRef = useRef<{
    element: HTMLElement;
    transition: string;
    boxShadow: string;
    borderColor: string;
  } | null>(null);
  const handledFocusRef = useRef<string | null>(null);

  const clearFocusHighlight = useCallback(() => {
    if (focusTimeoutRef.current !== null) {
      clearTimeout(focusTimeoutRef.current);
      focusTimeoutRef.current = null;
    }
    if (highlightTimeoutRef.current !== null) {
      clearTimeout(highlightTimeoutRef.current);
      highlightTimeoutRef.current = null;
    }
    const highlighted = highlightedElementRef.current;
    if (highlighted) {
      highlighted.element.style.transition = highlighted.transition;
      highlighted.element.style.boxShadow = highlighted.boxShadow;
      highlighted.element.style.borderColor = highlighted.borderColor;
      highlightedElementRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      clearFocusHighlight();
      handledFocusRef.current = null;
      return;
    }
    if (!focusKey || !readOnly) return;

    const focusMap: Record<string, string> = {
      "by-name": "dc-by",
      "po-number": "dc-po-number",
      "po-date": "dc-po-date",
      hsn: "dc-hsn",
      "dc-number": "dc-dc-number",
    };
    const elementId = focusMap[focusKey];
    if (!elementId) return;

    const signature = `${focusRecordId}|${focusKey}`;
    if (handledFocusRef.current === signature) return;
    handledFocusRef.current = signature;
    clearFocusHighlight();

    focusTimeoutRef.current = window.setTimeout(() => {
      focusTimeoutRef.current = null;
      const element = document.getElementById(elementId);
      if (!element) return;

      element.scrollIntoView({ behavior: "smooth", block: "center" });
      highlightedElementRef.current = {
        element,
        transition: element.style.transition,
        boxShadow: element.style.boxShadow,
        borderColor: element.style.borderColor,
      };
      element.style.transition = "box-shadow 0.3s ease, border-color 0.3s ease";
      element.style.boxShadow = "0 0 0 3px rgb(59 130 246 / 0.5)";
      element.style.borderColor = "rgb(59 130 246)";
      highlightTimeoutRef.current = window.setTimeout(() => {
        highlightTimeoutRef.current = null;
        clearFocusHighlight();
      }, 3000);
    }, 100);

    return clearFocusHighlight;
  }, [open, focusKey, readOnly, focusRecordId, clearFocusHighlight]);

  useEffect(() => {
    if (!open) return;

    setErrors({});

    if (challan) {
      setValues(toEditable(challan));
      setLrFetched(true);
    } else {
      setValues(emptyState);
      setLrFetched(false);
    }
  }, [open, challan]);

  function update<K extends keyof DeliveryChallan>(key: K, value: DeliveryChallan[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  function handleSelectLR(lr: LRRecord) {
    setValues((current) => applyLrSnapshot(current, lr));
    setLrFetched(true);
    setLookupOpen(false);
  }

  function handleClearLR() {
    if (mode !== "create") return;
    setValues(emptyState);
    setLrFetched(false);
    setErrors({});
  }

  function handleSave() {
    const fieldErrors = validateDeliveryChallan(values);

    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      return;
    }

    setErrors({});
    onSubmit(values);
  }

  const title =
    mode === "create"
      ? "Create Delivery Challan"
      : mode === "edit"
        ? "Edit Delivery Challan"
        : "View Delivery Challan";

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description="Select an LR to auto-fill party, material, vehicle, actual weight and PO Number. Enter By, PO Date and HSN."
        loading={loading}
        loadingText="Saving Delivery Challan..."
        footer={
          readOnly ? (
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Close
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={loading}
              >
                Cancel
              </Button>
              <Button
                onClick={handleSave}
                disabled={loading || (mode === "create" && !lrFetched)}
              >
                {loading ? "Saving..." : "Save Delivery Challan"}
              </Button>
            </>
          )
        }
      >
        <div className="space-y-6">
          <section className="space-y-4">
            <h3 className="text-sm font-semibold">LR Selection</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                label="LR Number"
                htmlFor="dc-lr-number"
                required
                error={errors.lrNumber}
                hint={mode === "create" ? "Select an existing LR to auto-fill the challan." : undefined}
              >
                <div className="flex gap-2">
                  <Input
                    id="dc-lr-number"
                    readOnly
                    placeholder="Select LR"
                    value={values.lrNumber}
                  />
                  {mode === "create" && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setLookupOpen(true)}
                        disabled={loading}
                      >
                        Search
                      </Button>
                      {lrFetched && (
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={handleClearLR}
                          disabled={loading}
                        >
                          Clear
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </FormField>

              <FormField
                label="LR Date"
                htmlFor="dc-lr-date"
                hint="Auto-filled from LR"
              >
                <Input
                  id="dc-lr-date"
                  readOnly
                  value={values.lrDate}
                />
              </FormField>
            </div>
          </section>

          {lrLocked && (
            <>
              <section className="space-y-4">
                <h3 className="text-sm font-semibold">Dispatch From (auto-filled)</h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField
                    label="Consignor"
                    htmlFor="dc-consignor"
                  >
                    <Input
                      id="dc-consignor"
                      readOnly
                      value={values.consignor}
                    />
                  </FormField>
                  <FormField
                    label="Consignor GST"
                    htmlFor="dc-consignor-gst"
                  >
                    <Input
                      id="dc-consignor-gst"
                      readOnly
                      value={values.consignorGst}
                    />
                  </FormField>
                  <FormField
                    label="Consignor Address"
                    htmlFor="dc-consignor-address"
                    className="sm:col-span-2"
                  >
                    <Textarea
                      id="dc-consignor-address"
                      readOnly
                      value={values.consignorAddress}
                      rows={3}
                    />
                  </FormField>
                  <FormField
                    label="By"
                    htmlFor="dc-by"
                    required
                    error={errors.byName}
                    hint="Manual entry — prints under the consignor name"
                    className="sm:col-span-2"
                  >
                    <Input
                      id="dc-by"
                      readOnly={readOnly}
                      placeholder="e.g. TRANS-JIT EXPRESS"
                      value={values.byName}
                      onChange={(e) => update("byName", e.target.value)}
                    />
                  </FormField>
                </div>
              </section>

              <section className="space-y-4">
                <h3 className="text-sm font-semibold">Dispatch To (auto-filled)</h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField
                    label="Consignee"
                    htmlFor="dc-consignee"
                  >
                    <Input
                      id="dc-consignee"
                      readOnly
                      value={values.consignee}
                    />
                  </FormField>
                  <FormField
                    label="Consignee GST"
                    htmlFor="dc-consignee-gst"
                  >
                    <Input
                      id="dc-consignee-gst"
                      readOnly
                      value={values.consigneeGst}
                    />
                  </FormField>
                  <FormField
                    label="Consignee Address"
                    htmlFor="dc-consignee-address"
                    className="sm:col-span-2"
                  >
                    <Textarea
                      id="dc-consignee-address"
                      readOnly
                      value={values.consigneeAddress}
                      rows={3}
                    />
                  </FormField>
                </div>
              </section>

              <section className="space-y-4">
                <h3 className="text-sm font-semibold">Purchase Order (manual)</h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField
                    label="PO Number"
                    htmlFor="dc-po-number"
                    required
                    error={errors.poNumber}
                    hint="Auto-filled from LR"
                  >
                    <Input
                      id="dc-po-number"
                      readOnly={readOnly}
                      value={values.poNumber}
                      onChange={(e) => update("poNumber", e.target.value)}
                    />
                  </FormField>
                  <FormDatePicker
                    label="PO Date"
                    id="dc-po-date"
                    required
                    error={errors.poDate}
                    value={values.poDate}
                    onChange={(value) => update("poDate", value)}
                    disabled={readOnly}
                  />
                </div>
              </section>

              <section className="space-y-4">
                <h3 className="text-sm font-semibold">Item details</h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField
                    label="Description"
                    htmlFor="dc-description"
                    hint="Auto-filled from LR material"
                    className="sm:col-span-2"
                  >
                    <Textarea
                      id="dc-description"
                      readOnly
                      value={values.description}
                      rows={2}
                    />
                  </FormField>
                  <FormField
                    label="QTY (Actual Weight)"
                    htmlFor="dc-qty"
                    hint="Auto-filled from LR Actual / Loading Weight"
                    error={errors.qty}
                  >
                    <BlankableNumberInput
                      id="dc-qty"
                      min={0}
                      readOnly
                      blankWhenZero={false}
                      value={values.qty}
                      onChange={() => undefined}
                    />
                  </FormField>
                  <FormField
                    label="Vehicle No"
                    htmlFor="dc-vehicle"
                    hint="Auto-filled from LR"
                  >
                    <Input
                      id="dc-vehicle"
                      readOnly
                      value={values.vehicleNumber}
                    />
                  </FormField>
                  <FormField
                    label="HSN"
                    htmlFor="dc-hsn"
                    required
                    error={errors.hsn}
                    hint="Manual entry"
                  >
                    <Input
                      id="dc-hsn"
                      readOnly={readOnly}
                      value={values.hsn}
                      onChange={(e) => update("hsn", e.target.value)}
                    />
                  </FormField>
                  <FormField
                    label="DC No"
                    htmlFor="dc-dc-number"
                    error={errors.dcNumber}
                    hint="Optional. Printed on the DC only when filled"
                  >
                    <Input
                      id="dc-dc-number"
                      readOnly={readOnly}
                      value={values.dcNumber ?? ""}
                      onChange={(e) => update("dcNumber", e.target.value)}
                    />
                  </FormField>
                </div>
              </section>
            </>
          )}
        </div>
      </FormDialog>

      <LRLookup
        open={lookupOpen}
        onClose={() => setLookupOpen(false)}
        onSelect={handleSelectLR}
      />
    </>
  );
}
