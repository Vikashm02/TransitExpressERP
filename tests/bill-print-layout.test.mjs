import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { groupBillLines, printedBillNumber, rupees, plainNumber, defaultBillFormat, defaultShowBank, partyPrintName, rateHeading, weightText, pageBreaks } from "../components/billing/billPrintLayout.ts";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("page 1 groups same From + Destination + Consignor + Rate and adds weight and freight", () => {
  const line = (over) => ({ from: "NIZAMABAD", to: "CHANDA", consignor: "CUBE BIO ENERGY PVT LTD", weight: 0, rate: 1000, freight: 0, ...over });
  const rows = groupBillLines([
    line({ weight: 32.75, freight: 32750 }),
    line({ weight: 33.02, freight: 33020, consignor: "cube bio energy pvt ltd " }),
    line({ weight: 10, rate: 1200, freight: 12000 }),
    line({ weight: 5, to: "WADI", freight: 5000 }),
  ]);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { from: "NIZAMABAD", to: "CHANDA", consignor: "CUBE BIO ENERGY PVT LTD", rate: 1000, weight: 65.77, freight: 65770, lrCount: 2 });
  assert.equal(rows[1].rate, 1200);
  assert.equal(rows[2].to, "WADI");
});

test("grouped totals equal the bill lines (nothing recalculated)", () => {
  const lines = [0.1, 0.2, 0.3].map((w, i) => ({ from: "A", to: "B", consignor: "C", weight: w, rate: 100, freight: 10.1 * (i + 1) }));
  const [row] = groupBillLines(lines);
  assert.equal(row.weight, 0.6);
  assert.equal(row.freight, 60.6);
});

test("printed bill number gets TEL/ once; amounts print like the approved bill", () => {
  assert.equal(printedBillNumber("2475"), "TEL/2475");
  assert.equal(printedBillNumber("TEL/2475"), "TEL/2475");
  assert.equal(printedBillNumber(""), "");
  assert.equal(rupees(65770), "65770/-");
  assert.equal(rupees(65770.5), "65770.50/-");
  assert.equal(plainNumber(1000), "1000");
});

test("bill print is landscape with an invoice page and an LR details page", () => {
  const css = read("components/billing/BillPrint.module.css");
  const tsx = read("components/billing/BillPrint.tsx");
  const share = read("components/billing/ShareBillDialog.tsx");
  assert.match(css, /size: A4 landscape;/);
  assert.match(tsx, /rateHeading\(lines\)/);
  assert.match(tsx, /DETAILS OF BILL NO\./);
  assert.equal((tsx.match(/data-bill-sheet=""/g) ?? []).length, 2);
  assert.match(tsx, /billingParty\?\.vendorCode \?/);
  assert.match(share, /orientation: "landscape"/);
  assert.match(share, /useCORS: true/);
});

test("each billing party gets the format its hand-made bills use", () => {
  const to = (consignee) => [{ consignee }];
  assert.equal(defaultBillFormat("M/S ACC LIMITED - CHANDA", to("M/S ACC LIMITED- CHANDA CEMENT")), "summary");
  assert.equal(defaultBillFormat("M/S AMBUJA CEMENT LIMITED - MARATHA CEMENT", to("M/S AMBUJA CEMENT LIMITED")), "summary");
  assert.equal(defaultBillFormat("M/S ACC LIMITED - WADI", to("M/S ACC LIMITED - WADI")), "list-consignor");
  assert.equal(defaultBillFormat("M/S: AMBUJA CEMENT LTD - BHATAPARA", to("M/S AMBUJA CEMENT LIMITED - BHATAPARA")), "list-consignor");
  assert.equal(defaultBillFormat("M/S SHREE CEMENT LIMITED - UNIT KARNATAKA CEMENT", to("M/S SHREE CEMENT LIMITED - KODLA")), "list-consignor");
  assert.equal(defaultBillFormat("M/S ZIGMA GLOBAL ENVIRON SOLUTION PVT LTD", to("M/S ACC LIMITED - WADI")), "list-consignee");
  assert.equal(defaultBillFormat("M/S: RE SUSTAINABILITY SERVICE PVT LTD", to("M/S SHREE CEMENT LIMITED")), "list-both");
  assert.equal(defaultShowBank("M/S ZIGMA GLOBAL"), true);
  assert.equal(defaultShowBank("M/S ACC LIMITED - WADI"), false);
});

test("M/S is printed once", () => {
  assert.equal(partyPrintName("M/S ACC LIMITED - CHANDA"), "ACC LIMITED - CHANDA");
  assert.equal(partyPrintName("M/S: REXON RESOURCES"), "REXON RESOURCES");
  assert.equal(partyPrintName("MSP STEEL"), "MSP STEEL");
});

test("rate heading follows how the freight was billed", () => {
  assert.equal(rateHeading([{ weight: 30, rate: 2200, freight: 66000 }]), "RATE PER MT");
  assert.equal(rateHeading([{ weight: 22, rate: 35900, freight: 35900 }]), "RATE PER TRIP");
  assert.equal(rateHeading([{ weight: 30, rate: 2200, freight: 66000 }, { weight: 22, rate: 35900, freight: 35900 }]), "RATE");
  assert.equal(weightText(30.03), "30.03");
  assert.equal(weightText(33.515), "33.515");
});

test("shared PDF never cuts a row and leaves no blank last page", () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ top: 100 + i * 30, bottom: 130 + i * 30 }));
  const pages = pageBreaks(1040, 500, 20, rows);
  for (const [, end] of pages.slice(0, -1)) assert.ok(rows.every((r) => !(r.top < end && r.bottom > end)), `cut at ${end}`);
  assert.equal(pages[0][0], 0);
  pages.slice(1).forEach(([start], i) => assert.equal(start, pages[i][1]));
  assert.ok(pages.at(-1)[1] >= 1000);
  assert.deepEqual(pageBreaks(505, 500, 20, [{ top: 10, bottom: 480 }]), [[0, 500]]);
});

test("amount in words carries the paise, like the figures", async () => {
  const { amountInWordsWithPaise } = await import("../lib/numberToWords.ts");
  assert.equal(amountInWordsWithPaise(112700.7), "One Lakh Twelve Thousand Seven Hundred And Seventy Paise Only.");
  assert.equal(amountInWordsWithPaise(66066), "Sixty-Six Thousand Sixty-Six Only.");
  assert.equal(amountInWordsWithPaise(99.999), "One Hundred Only.");
});
