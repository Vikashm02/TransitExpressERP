import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dlg = readFileSync(new URL("../components/lorryExpense/PaymentReceiptShareDialog.tsx", import.meta.url), "utf8");

test("caption: LR numbers only once (one line per LR), no extra LR summary line", () => {
  assert.doesNotMatch(dlg, /`LR: \$\{/);
  assert.match(dlg, /lines\.push\(`\$\{l\.lrNumber\} \| /);
});

test("receipt is drawn once and only the receipt is copied", () => {
  assert.match(dlg, /ignoreElements: \(el\) => !\(el\.contains\(target\) \|\| target\.contains\(el\) \|\| el\.closest\("head"\)\)/);
  assert.match(dlg, /drawReceipt\(\)\s*\.then\(\(canvas\) => Promise\.all\(\[toBlob\(canvas, "image\/jpeg"\), toBlob\(canvas, "image\/png"\)\]\)\)/);
  assert.doesNotMatch(dlg, /render\("image\/png"\)/);
});

test("phones: receipt preview fits the width; Pay lists and history use cards, not wide tables", () => {
  const pay = readFileSync(new URL("../components/lorryExpense/PayAdvancesDialog.tsx", import.meta.url), "utf8");
  const hist = readFileSync(new URL("../components/lorryExpense/PaymentHistoryList.tsx", import.meta.url), "utf8");
  assert.match(dlg, /<FitToWidth width=\{720\} maxScale=\{0\.85\}>/);
  assert.match(dlg, /const scale = Math\.min\(maxScale, outer\.clientWidth \/ width\);/);
  assert.equal((pay.match(/className="hidden max-h-\[\d+vh\] overflow-auto rounded-lg border sm:block"/g) ?? []).length, 2);
  assert.equal((pay.match(/overflow-y-auto sm:hidden/g) ?? []).length, 2);
  assert.match(hist, /<ul className="max-h-\[55vh\] space-y-2 overflow-y-auto sm:hidden">/);
  assert.match(hist, /className="hidden max-h-\[50vh\] overflow-auto rounded-lg border sm:block"/);
});
