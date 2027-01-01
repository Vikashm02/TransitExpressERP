"use client";

import ConfirmDialog from "@/components/ui/ConfirmDialog";

export interface RateWarning {
  lrNumber: string;
  text: string;
}

interface RateCheckDialogProps {
  open: boolean;
  warnings: RateWarning[];
  onCancel: () => void;
  onProceed: () => void;
}

/** Bill rate not the same as in Financials: a question, never a block. */
export default function RateCheckDialog({ open, warnings, onCancel, onProceed }: RateCheckDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => { if (!next) onCancel(); }}
      title="Bill rate does not match Financials"
      description={`Check ${warnings.length === 1 ? "this LR" : `these ${warnings.length} LRs`}. If you proceed, the bill is saved with the rate on the bill. Financials will not change.`}
      confirmLabel="Proceed anyway"
      cancelLabel="Go back"
      variant="default"
      onConfirm={onProceed}
    >
      <ul className="max-h-64 space-y-2 overflow-y-auto rounded-lg border bg-muted/40 p-3 text-left text-sm">
        {warnings.map((warning) => (
          <li key={warning.lrNumber}>
            <span className="font-semibold">{warning.lrNumber}</span>: {warning.text}
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}
