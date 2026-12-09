import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dlg = readFileSync(new URL("../components/lorryExpense/PaymentReceiptShareDialog.tsx", import.meta.url), "utf8");

test("caption starts with every LR number on its first line", () => {
  assert.match(dlg, /const lrNumbers = Array\.from\(new Set\(receipt\.lines\.map\(\(l\) => l\.lrNumber\)\.filter\(Boolean\)\)\);/);
  assert.match(dlg, /const lines = \[lrNumbers\.length \? `LR: \$\{lrNumbers\.join\(", "\)\}` : "", head,/);
});

test("receipt is drawn once and only the receipt is copied", () => {
  assert.match(dlg, /ignoreElements: \(el\) => !\(el\.contains\(target\) \|\| target\.contains\(el\) \|\| el\.closest\("head"\)\)/);
  assert.match(dlg, /drawReceipt\(\)\s*\.then\(\(canvas\) => Promise\.all\(\[toBlob\(canvas, "image\/jpeg"\), toBlob\(canvas, "image\/png"\)\]\)\)/);
  assert.doesNotMatch(dlg, /render\("image\/png"\)/);
});
