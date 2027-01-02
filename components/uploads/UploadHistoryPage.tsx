"use client";

import { useCallback, useEffect, useState } from "react";
import { FileUp, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import PageHeader from "@/components/ui/PageHeader";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import FormDialog from "@/components/ui/FormDialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth/AuthProvider";
import { getUserFacingError } from "@/lib/errors/getUserFacingError";
import { formatCreatedOn } from "@/lib/exportColumns";
import { getStaffUsers } from "@/components/services/appUser.service";
import {
  UPLOAD_MODULE_LABEL,
  getUndoBlockers,
  getUploadBatches,
  undoUpload,
  type UndoBlocker,
  type UploadBatch,
} from "@/components/services/uploadBatch.service";

const WHAT_UNDO_DOES: Record<UploadBatch["module"], string> = {
  lr: "The LRs this file added are removed.",
  pod: "The PODs this file added are removed, and those LRs go back to their earlier status.",
  financials: "The Financials this file added are removed, and those LRs get their earlier rates back.",
  billing: "The bills this file added are removed, and those LRs go back to their earlier status.",
  credit_notes: "The credit notes this file added are removed.",
  debit_notes: "The debit notes this file added are removed.",
};

function rowsText(batch: UploadBatch) {
  return `${UPLOAD_MODULE_LABEL[batch.module]}: ${batch.rowCount} ${batch.rowCount === 1 ? "row" : "rows"}`;
}

/** Every Excel upload, newest first. Undo is Creator-only (migration 138). */
export default function UploadHistoryPage() {
  const { isAdmin, isCreator } = useAuth();
  const [batches, setBatches] = useState<UploadBatch[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [checkingId, setCheckingId] = useState<number | null>(null);
  const [target, setTarget] = useState<UploadBatch | null>(null);
  const [blocked, setBlocked] = useState<{ batch: UploadBatch; blockers: UndoBlocker[] } | null>(null);
  const [undoing, setUndoing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [rows, staff] = await Promise.all([getUploadBatches(), getStaffUsers()]);
      setBatches(rows);
      setNames(new Map(staff.map((user) => [user.id, user.displayName || user.email])));
    } catch (error) {
      toast.error(getUserFacingError(error, "Could not load the uploads."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    const first = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(first);
  }, [isAdmin, load]);

  async function startUndo(batch: UploadBatch) {
    setCheckingId(batch.id);
    try {
      const blockers = await getUndoBlockers(batch.id);
      if (blockers.length > 0) setBlocked({ batch, blockers });
      else setTarget(batch);
    } catch (error) {
      toast.error(getUserFacingError(error, "Could not check this upload."));
    } finally {
      setCheckingId(null);
    }
  }

  async function confirmUndo() {
    if (!target) return;
    setUndoing(true);
    try {
      const { removed, restored } = await undoUpload(target.id);
      toast.success(`Upload undone. ${removed} removed${restored > 0 ? `, ${restored} LRs put back as before` : ""}.`);
      setTarget(null);
      await load();
    } catch (error) {
      toast.error(getUserFacingError(error, "Could not undo this upload. Nothing was changed."));
    } finally {
      setUndoing(false);
    }
  }

  if (!isAdmin) return <p className="text-sm text-muted-foreground">Only admins can see uploads.</p>;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Uploads"
        icon={FileUp}
        subtitle={isCreator
          ? "Every Excel file that was imported. You can undo a whole file."
          : "Every Excel file that was imported. Only the owner (Creator) can undo one."}
      />

      {loading ? <p className="text-sm text-muted-foreground">Loading uploads...</p> : null}
      {!loading && batches.length === 0 ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          No uploads yet. Files you import from now on will be listed here.
        </p>
      ) : null}

      <ul className="space-y-3">
        {batches.map((batch) => (
          <li key={batch.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4 text-sm">
            <div className="min-w-0 space-y-1">
              <p className="font-medium">{rowsText(batch)}</p>
              <p className="break-all text-muted-foreground">{batch.fileName || "No file name"}</p>
              <p className="text-xs text-muted-foreground">
                By {names.get(batch.createdBy) ?? "Unknown user"} on {formatCreatedOn(batch.createdAt)}
              </p>
              {batch.undoneAt ? (
                <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                  Undone by {names.get(batch.undoneBy ?? "") ?? "Unknown user"} on {formatCreatedOn(batch.undoneAt)}
                </p>
              ) : null}
            </div>
            {isCreator && !batch.undoneAt ? (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                disabled={checkingId !== null}
                onClick={() => void startUndo(batch)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                {checkingId === batch.id ? "Checking..." : "Undo upload"}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={target !== null}
        onOpenChange={(open) => { if (!open && !undoing) setTarget(null); }}
        title="Undo this upload?"
        description={target ? `${target.fileName || "This file"} (${rowsText(target)}). ${WHAT_UNDO_DOES[target.module]} Nothing else is changed.` : undefined}
        confirmLabel="Undo upload"
        loading={undoing}
        onConfirm={() => void confirmUndo()}
      />

      <FormDialog
        open={blocked !== null}
        onOpenChange={(open) => { if (!open) setBlocked(null); }}
        title="This upload cannot be undone yet"
        description="These records were used or changed after the upload. Nothing was changed."
        footer={<Button variant="outline" onClick={() => setBlocked(null)}>Close</Button>}
      >
        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            If they came from a later upload, undo that one first: bills, then Financials, then POD, then LR.
          </p>
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {blocked?.blockers.map((item) => (
              <li key={`${item.label}-${item.reason}`}><span className="font-medium">{item.label}</span> {item.reason}</li>
            ))}
          </ul>
        </div>
      </FormDialog>
    </div>
  );
}
