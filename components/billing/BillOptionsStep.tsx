"use client";

import FormDialog from "@/components/ui/FormDialog";
import { Button } from "@/components/ui/button";
import type { WeightBasis } from "@/lib/calculations/billingCalculations";
import { cn } from "@/lib/utils";
import BillRateFields from "./BillRateFields";
import { isBlankRateDraft, readRateDraft, type BillRateDraft } from "./billRates";

export const WEIGHT_BASIS_LABEL: Record<WeightBasis, string> = {
  loading: "Loading Weight",
  unloading: "Unloading Weight",
};

const WEIGHT_CHOICES: { value: WeightBasis; hint: string }[] = [
  { value: "loading", hint: "Weight on the LR when the truck was loaded." },
  { value: "unloading", hint: "Weight received at the plant, from the POD. LRs without a POD cannot be billed." },
];

interface WeightBasisChoiceProps {
  name: string;
  value: WeightBasis | null;
  onChange: (value: WeightBasis) => void;
}

/** Loading or unloading weight: also used when LRs are added to a bill. */
export function WeightBasisChoice({ name, value, onChange }: WeightBasisChoiceProps) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {WEIGHT_CHOICES.map((choice) => (
        <label
          key={choice.value}
          className={cn(
            "flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-4",
            value === choice.value && "border-primary ring-1 ring-primary"
          )}
        >
          <input
            type="radio"
            name={name}
            className="mt-1 h-4 w-4 shrink-0 accent-primary"
            checked={value === choice.value}
            onChange={() => onChange(choice.value)}
          />
          <span>
            <span className="block font-medium">{WEIGHT_BASIS_LABEL[choice.value]}</span>
            <span className="block text-sm text-muted-foreground">{choice.hint}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

interface BillOptionsStepProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  weightBasis: WeightBasis | null;
  onWeightBasisChange: (value: WeightBasis) => void;
  /** Rate for every LR on the bill; blank = typed per LR on the next screen. */
  rate: BillRateDraft;
  onRateChange: (value: BillRateDraft) => void;
  addCharges: boolean;
  onAddChargesChange: (value: boolean) => void;
  onNext: () => void;
}

/**
 * First screen of Create Bill: choices that apply to the whole bill. Nothing
 * is preselected, so the weight is always a deliberate choice. Add further
 * per-bill questions here as new blocks.
 */
export default function BillOptionsStep({ open, onOpenChange, weightBasis, onWeightBasisChange, rate, onRateChange, addCharges, onAddChargesChange, onNext }: BillOptionsStepProps) {
  const rateError = isBlankRateDraft(rate) ? null : readRateDraft(rate).error;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Create Bill"
      description="Choose how this bill should be made, then select the LRs."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={onNext} disabled={!weightBasis || rateError !== null}>Next</Button>
        </>
      }
    >
      <fieldset>
        <legend className="mb-3 text-base font-medium">Which weight should this bill use?</legend>
        <WeightBasisChoice name="bill-weight-basis" value={weightBasis} onChange={onWeightBasisChange} />
        <p className="mt-3 text-sm text-muted-foreground">
          Per-ton LRs are charged on this weight. Fixed-rate LRs keep their amount; only the weight shown changes.
        </p>
      </fieldset>

      <fieldset className="mt-6">
        <legend className="mb-3 text-base font-medium">What is the bill rate?</legend>
        <BillRateFields name="All LRs" value={rate} onChange={onRateChange} />
        {rateError ? (
          <p className="mt-2 text-sm font-medium text-destructive">{rateError}</p>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            Used for every LR on this bill. You can change any LR on the next screen. Leave it blank if each LR has a different rate.
          </p>
        )}
      </fieldset>

      <label className="mt-6 flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-4">
        <input
          type="checkbox"
          className="mt-1 h-4 w-4 shrink-0 accent-primary"
          checked={addCharges}
          onChange={(event) => onAddChargesChange(event.target.checked)}
        />
        <span>
          <span className="block font-medium">Add detention or other extra charges</span>
          <span className="block text-sm text-muted-foreground">
            You enter the amounts on the next screen. You can also add them later with Edit Bill.
          </span>
        </span>
      </label>
    </FormDialog>
  );
}
