import { supabase } from "@/lib/supabase";

/**
 * Excel uploads (migration 138). The whole file is saved by the database in
 * one step, or not at all, together with a list of what it added or changed.
 * Undo (Creator only) reverses exactly that list.
 */
export type UploadModule = "lr" | "pod" | "financials" | "billing" | "credit_notes" | "debit_notes";

export const UPLOAD_MODULE_LABEL: Record<UploadModule, string> = {
  lr: "LR",
  pod: "POD",
  financials: "Financials",
  billing: "Bills",
  credit_notes: "Credit Notes",
  debit_notes: "Debit Notes",
};

export interface UploadBatch {
  id: number;
  module: UploadModule;
  fileName: string;
  rowCount: number;
  createdBy: string;
  createdAt: string;
  undoneBy: string | null;
  undoneAt: string | null;
}

export interface UndoBlocker {
  label: string;
  reason: string;
}

export async function importUpload(
  module: UploadModule,
  fileName: string,
  rows: Record<string, unknown>[],
  invoiceRunningNumber?: number,
): Promise<number> {
  const { data, error } = await supabase.rpc("import_upload", {
    p_module: module,
    p_file_name: fileName,
    p_rows: rows,
    p_invoice_running: invoiceRunningNumber ?? null,
  });
  if (error) throw error;
  return Number((data as { count?: unknown })?.count ?? rows.length);
}

export async function getUploadBatches(): Promise<UploadBatch[]> {
  const { data, error } = await supabase
    .from("upload_batches")
    .select("id, module, file_name, row_count, created_by, created_at, undone_by, undone_at")
    .order("id", { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id as number,
    module: row.module as UploadModule,
    fileName: row.file_name as string,
    rowCount: row.row_count as number,
    createdBy: row.created_by as string,
    createdAt: row.created_at as string,
    undoneBy: (row.undone_by as string | null) ?? null,
    undoneAt: (row.undone_at as string | null) ?? null,
  }));
}

export async function getUndoBlockers(batchId: number): Promise<UndoBlocker[]> {
  const { data, error } = await supabase.rpc("preview_upload_undo", { p_batch: batchId });
  if (error) throw error;
  return ((data as { blockers?: UndoBlocker[] })?.blockers ?? []);
}

export async function undoUpload(batchId: number): Promise<{ removed: number; restored: number }> {
  const { data, error } = await supabase.rpc("undo_upload", { p_batch: batchId });
  if (error) throw error;
  const result = data as { removed?: number; restored?: number };
  return { removed: result?.removed ?? 0, restored: result?.restored ?? 0 };
}
