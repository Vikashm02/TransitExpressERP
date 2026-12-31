"use client";

import { Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CHARGE_SUGGESTIONS, newChargeDraft, type BillChargeDraft } from "./billCharges";

interface BillChargesEditorProps {
  drafts: BillChargeDraft[];
  onChange: (drafts: BillChargeDraft[]) => void;
  /** The LRs on this bill. */
  lrs: { id: string; lrNumber: string }[];
  disabled?: boolean;
}

/** Rows of LR + description + amount, used when making and when editing a bill. */
export default function BillChargesEditor({ drafts, onChange, lrs, disabled = false }: BillChargesEditorProps) {
  const update = (key: number, patch: Partial<BillChargeDraft>) =>
    onChange(drafts.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)));

  return (
    <section className="space-y-3" aria-label="Extra charges">
      <div>
        <h3 className="text-base font-medium">Extra charges</h3>
        <p className="text-sm text-muted-foreground">
          Detention, loading expense and so on. They are added to the freight and printed on the bill.
        </p>
      </div>

      <datalist id="bill-charge-suggestions">
        {CHARGE_SUGGESTIONS.map((text) => <option key={text} value={text} />)}
      </datalist>

      {drafts.map((draft, index) => (
        <div key={draft.key} className="grid grid-cols-[1fr_auto] gap-3 rounded-xl border bg-card p-3 sm:grid-cols-[11rem_1fr_9rem_auto] sm:items-center">
          <select
            aria-label={`Charge ${index + 1}: LR`}
            className="col-span-2 h-9 rounded-md border border-input bg-background px-3 text-sm sm:col-span-1"
            value={draft.lrId}
            disabled={disabled}
            onChange={(event) => update(draft.key, { lrId: event.target.value })}
          >
            <option value="">Whole bill</option>
            {draft.lrId && !lrs.some((lr) => lr.id === draft.lrId) ? <option value={draft.lrId}>LR not selected</option> : null}
            {lrs.map((lr) => <option key={lr.id} value={lr.id}>{lr.lrNumber}</option>)}
          </select>
          <Input
            aria-label={`Charge ${index + 1}: description`}
            className="col-span-2 sm:col-span-1"
            list="bill-charge-suggestions"
            placeholder="Detention at Kodla, 3 days"
            maxLength={200}
            value={draft.description}
            disabled={disabled}
            onChange={(event) => update(draft.key, { description: event.target.value })}
          />
          <Input
            aria-label={`Charge ${index + 1}: amount`}
            inputMode="decimal"
            placeholder="Amount ₹"
            value={draft.amount}
            disabled={disabled}
            onChange={(event) => update(draft.key, { amount: event.target.value })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove charge ${index + 1}`}
            disabled={disabled}
            onClick={() => onChange(drafts.filter((item) => item.key !== draft.key))}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      ))}

      <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={disabled} onClick={() => onChange([...drafts, newChargeDraft()])}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add charge
      </Button>
    </section>
  );
}
