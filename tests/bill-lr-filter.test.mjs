import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lrSearchNumbers, matchesLrSearch, matchesPodFilter } from "../lib/billLrFilter.ts";

const find = (text, numbers) => numbers.filter((number) => matchesLrSearch(lrSearchNumbers(text), number));
const LRS = ["LR20238", "LR20239", "LR20240", "LR1938"];

test("one LR is found with or without LR, in any case", () => {
  for (const text of ["20238", "LR20238", "lr20238", "LR 20238", "lr-20238"]) assert.deepEqual(find(text, LRS), ["LR20238"]);
});

test("many LRs are found at once, separated by space, comma or new line", () => {
  for (const text of ["20238 20240", "20238,20240", "LR20238, LR20240", "20238\n20240", "LR 20238; LR 20240"]) {
    assert.deepEqual(find(text, LRS), ["LR20238", "LR20240"]);
  }
});

test("an empty search shows everything; an unknown number shows nothing", () => {
  for (const text of ["", "  ", ",", "lr"]) assert.deepEqual(find(text, LRS), LRS);
  assert.deepEqual(find("99999", LRS), []);
});

test("POD filter", () => {
  assert.deepEqual([true, false].map((pod) => matchesPodFilter("all", pod)), [true, true]);
  assert.deepEqual([true, false].map((pod) => matchesPodFilter("made", pod)), [true, false]);
  assert.deepEqual([true, false].map((pod) => matchesPodFilter("pending", pod)), [false, true]);
});

test("filters change only the list: the bill is still made from every ticked LR", () => {
  const read = (file) => readFileSync(new URL(`../components/billing/${file}`, import.meta.url), "utf8");
  const source = read("BillDialog.tsx");
  assert.match(read("useUnbilledLrs.ts"), /selectedRows = useMemo\(\s*\(\) => selectableRows\.filter\(\(row\) => row\.ready && selectedLrIds\.has/);
  const save = source.slice(source.indexOf("function handleSave"), source.indexOf("function handleCancel"));
  assert.doesNotMatch(save, /shownRows|podFilter|lrSearch/);
});
