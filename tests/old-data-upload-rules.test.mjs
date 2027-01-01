import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";

// Lets these tests run the real upload code ("@/..." and extensionless imports).
const root = new URL("../", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    const base = specifier.startsWith("@/")
      ? new URL(specifier.slice(2), root)
      : specifier.startsWith(".") && context.parentURL
        ? new URL(specifier, context.parentURL)
        : null;
    if (base && !/\.(ts|mjs|js|json)$/.test(base.pathname)) {
      const file = new URL(base.href + ".ts");
      if (existsSync(file)) return next(file.href, context);
    }
    return next(specifier, context);
  },
});

const { default: ExcelJS } = await import("exceljs");
const { allowBlankFields } = await import("../lib/oldDataUploadRules.ts");
const { parseAndValidateLRUpload, LR_TEMPLATE_HEADERS } = await import("../components/lr/lrBulkUpload.ts");
const { parseAndValidatePodUpload, POD_TEMPLATE_HEADERS } = await import("../components/pod/podBulkUpload.ts");
const { parseAndValidateLorryExpenseUpload, LORRY_EXPENSE_TEMPLATE_HEADERS } = await import("../components/lorryExpense/lorryExpenseBulkUpload.ts");
const { parseAndValidateBillingUpload, BILLING_TEMPLATE_HEADERS, BILLING_OPTIONAL_HEADERS } = await import("../components/billing/billingBulkUpload.ts");

async function sheet(headers, rows) {
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet("Upload Data");
  ws.addRow([...headers]);
  for (const row of rows) ws.addRow(headers.map((h) => row[h] ?? null));
  const buffer = await workbook.xlsx.writeBuffer();
  return { arrayBuffer: async () => buffer };
}
const messages = (result) => result.errors.flatMap((e) => e.messages);
const fmt = { prefix: "LR", prefixLength: 4 };
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const LR_ROW = {
  "LR Number": 101, "LR Date": new Date("2025-04-02"), "Booking Branch": "Visakhapatnam", "Billing Party": "Party A",
  Consignor: "Sender", Consignee: "Receiver", From: "X", To: "Y", "Loading Weight": 30.5,
};
const parseLr = async (row) =>
  parseAndValidateLRUpload(await sheet(LR_TEMPLATE_HEADERS, [row]), [{ id: 1, name: "Party A" }], [],
    [{ id: 2, name: "Sender" }, { id: 3, name: "Receiver" }], { ...fmt, runningNumber: 20000 }, []);

test("LR upload: driver, vehicle, material, package type and PO may be blank", async () => {
  const result = await parseLr(LR_ROW);
  assert.deepEqual(messages(result), []);
  const { values } = result.rows[0];
  for (const key of ["driverName", "driverMobile", "vehicleNumber", "material", "packageType", "poNumber"]) assert.equal(values[key], "");
  assert.equal(values.lrDate, "2025-04-02");
});

test("LR upload: what a bill needs stays mandatory", async () => {
  for (const column of ["LR Number", "LR Date", "Billing Party", "Consignor", "Consignee", "From", "To", "Loading Weight"]) {
    const result = await parseLr({ ...LR_ROW, [column]: null });
    assert.ok(messages(result).length > 0, column);
    assert.equal(result.rows.length, 0, column);
  }
  assert.match(messages(await parseLr({ ...LR_ROW, "Driver Mobile": "123" })).join(), /10-digit/);
});

test("switching the old-data rules off brings the normal rules back", () => {
  const errors = { driverName: "Driver name is required.", from: "'From' station is required." };
  const values = { driverName: "", from: "" };
  assert.deepEqual(allowBlankFields(errors, values, ["driverName"], false), errors);
  assert.deepEqual(Object.keys(allowBlankFields(errors, values, ["driverName"], true)), ["from"]);
});

const LRS = [
  { id: uuid(1), lrNumber: "LR0101", customer: "Party A", status: "Open", billRate: 0, billRateType: "Fixed", lorryHireRate: 0, lorryHireType: "Fixed", loadingWeight: 30 },
  { id: uuid(2), lrNumber: "LR0102", customer: "Party A", status: "Open", billRate: 900, billRateType: "Per Ton (Loading)", lorryHireRate: 700, lorryHireType: "Fixed", loadingWeight: 20 },
  { id: uuid(3), lrNumber: "LR0103", customer: "Party A", status: "Open", billRate: 100, billRateType: "Per Ton (Unloading)", lorryHireRate: 0, lorryHireType: "Fixed", loadingWeight: 20 },
];

test("POD upload: dates may be blank and stay blank; weight is required", async () => {
  const parse = async (rows, existing = []) => parseAndValidatePodUpload(await sheet(POD_TEMPLATE_HEADERS, rows), LRS, fmt, existing);
  const ok = await parse([{ "LR Number": 101, "Unloading Weight": 29.9 }]);
  assert.deepEqual(messages(ok), []);
  assert.equal(ok.rows[0].values.podDate, "");
  assert.equal(ok.rows[0].values.unloadingDate, "");
  assert.match(messages(await parse([{ "LR Number": 101 }])).join(), /Unloading weight is required/);
  assert.match(messages(await parse([{ "LR Number": 101, "Unloading Weight": 5 }], ["LR0101"])).join(), /already has a POD/);
  assert.match(messages(await parse([{ "LR Number": 101, "Unloading Weight": 5 }, { "LR Number": 101, "Unloading Weight": 5 }])).join(), /already used in row 2/);
});

const parseFin = async (row) =>
  parseAndValidateLorryExpenseUpload(await sheet(LORRY_EXPENSE_TEMPLATE_HEADERS, [row]), LRS, [], fmt);

test("Financials upload: rate and rate type are required; lorry hire is not", async () => {
  const base = { "LR Number": 101, "Bill Rate Type": "Per Ton (Loading)", "Bill Rate": 1000 };
  assert.deepEqual(messages(await parseFin(base)), []);
  assert.match(messages(await parseFin({ ...base, "Bill Rate": null })).join(), /Bill Rate is required/);
  assert.match(messages(await parseFin({ ...base, "Bill Rate": 0 })).join(), /more than 0/);
  assert.match(messages(await parseFin({ ...base, "Bill Rate Type": null })).join(), /Bill Rate Type is required/);
  assert.match(messages(await parseFin({ ...base, "Bill Rate Type": "Guaranteed Weight" })).join(), /Guaranteed Weight is required/);
});

test("Financials upload: real Excel dates are read", async () => {
  const result = await parseFin({ "LR Number": 101, "Bill Rate Type": "Fixed", "Bill Rate": 5000, "Balance Paid On": new Date("2025-05-06") });
  assert.equal(result.rows[0].values.balancePaidOn, "2025-05-06");
});

test("Financials upload never replaces a rate already saved on an LR", async () => {
  const same = { "LR Number": 102, "Bill Rate Type": "Per Ton (Loading)", "Bill Rate": 900, "Lorry Hire Type": "Fixed", "Lorry Hire Rate": 700 };
  assert.deepEqual(messages(await parseFin(same)), []);
  assert.match(messages(await parseFin({ ...same, "Bill Rate": 950 })).join(), /different Bill Rate/);
  assert.match(messages(await parseFin({ ...same, "Lorry Hire Rate": null })).join(), /different Lorry Hire/);
});

test("Bill upload: blank PO stays blank, old number kept, each LR's own rate type decides the weight", async () => {
  const bill = { "Bill Group": "A", "Bill Number": 1234, "Bill Date": "2025-06-01", "Billing Party Code": "BP1" };
  const result = await parseAndValidateBillingUpload(
    await sheet(BILLING_TEMPLATE_HEADERS, [{ ...bill, "LR Number": 102 }, { ...bill, "LR Number": 103 }]),
    [{ id: 7, code: "BP1", name: "Party A", poNumber: "CURRENT-PO" }], LRS, [{ lrNumber: "LR0103", unloadingWeight: 19.5 }],
    fmt, { prefix: "", prefixLength: 4 }, []);
  assert.deepEqual(messages(result), []);
  assert.equal(result.groups[0].values.poNumber, "");
  assert.equal(result.groups[0].values.billNumber, "1234");
  assert.deepEqual(result.groups[0].lines.map((l) => [l.weight, l.freight]), [[20, 18000], [19.5, 1950]]);
});

const parseBill = async (headers, rows, pods = []) => parseAndValidateBillingUpload(
  await sheet(headers, rows.map((row) => ({ "Bill Group": "A", "Bill Number": 1234, "Bill Date": "2025-06-01", "Billing Party Code": "BP1", ...row }))),
  [{ id: 7, code: "BP1", name: "Party A", poNumber: "" }], LRS, pods, fmt, { prefix: "", prefixLength: 4 }, []);
const ALL = [...BILLING_TEMPLATE_HEADERS, ...BILLING_OPTIONAL_HEADERS];

test("Bill upload: a rate in the sheet is billed, and a different or missing Financials rate is only a warning", async () => {
  const result = await parseBill(ALL, [
    { "LR Number": 101, "Bill Rate Type": "Guaranteed Weight", "Bill Rate": "1,460", "Guaranteed Weight": 25 },
    { "LR Number": 102, "Bill Rate Type": "per ton (loading)", "Bill Rate": 950 },
  ]);
  assert.deepEqual(messages(result), []);
  assert.deepEqual(result.groups[0].lines.map((l) => [l.weight, l.rate, l.freight]), [[25, 1460, 36500], [20, 950, 19000]]);
  assert.deepEqual(result.warnings, [
    { lrNumber: "LR0101", text: "no bill rate in Financials yet, this bill: ₹1,460 × 25 MT guaranteed" },
    { lrNumber: "LR0102", text: "Financials: ₹900 per MT on loading weight, this bill: ₹950 per MT on loading weight" },
  ]);
});

test("Bill upload: blank rate columns and the old template give exactly the same bill as before", async () => {
  const rows = [{ "LR Number": 102 }, { "LR Number": 103 }], pods = [{ lrNumber: "LR0103", unloadingWeight: 19.5 }];
  const old = await parseBill(BILLING_TEMPLATE_HEADERS, rows, pods), blank = await parseBill(ALL, rows, pods);
  assert.deepEqual(blank, old);
  assert.deepEqual(old.warnings, []);
  assert.match((await parseBill(BILLING_TEMPLATE_HEADERS, [{ "LR Number": 101 }])).warnings[0].text, /billed at ₹0/);
});

test("Bill upload: an unclear rate is an error, and unloading weight still needs the POD", async () => {
  const errors = async (row) => messages(await parseBill(ALL, [{ "LR Number": 102, ...row }])).join();
  assert.match(await errors({ "Bill Rate": 950 }), /Bill Rate Type must be one of/);
  assert.match(await errors({ "Bill Rate Type": "Per Ton", "Bill Rate": 950 }), /Bill Rate Type must be one of/);
  for (const rate of [null, 0, "abc", -5]) assert.match(await errors({ "Bill Rate Type": "Fixed", "Bill Rate": rate }), /number above 0/);
  assert.match(await errors({ "Bill Rate Type": "Guaranteed Weight", "Bill Rate": 950 }), /Guaranteed Weight must be/);
  assert.match(await errors({ "Bill Rate Type": "Fixed", "Bill Rate": 950, "Guaranteed Weight": 25 }), /only for the rate type/);
  assert.match(await errors({ "Bill Rate Type": "Per Ton (Unloading)", "Bill Rate": 950 }), /not ready to bill/);
});

test("bulk uploads never save a whole old copy of an LR or the company settings", () => {
  const read = (p) => readFileSync(new URL(p, root), "utf8");
  for (const file of ["components/pod/PodBulkUploadDialog.tsx", "components/billing/BillingBulkUploadDialog.tsx", "components/billing/BillingListPage.tsx"]) {
    assert.doesNotMatch(read(file), /saveCompany\(/, file);
  }
  assert.match(read("components/services/company.service.ts"), /\.update\(\{ invoice_running_number: value \}\)/);
});
