"use client";

import TypeSearchInput, { type TypeSearchBoxProps } from "./TypeSearchInput";
import { getLicenseStatus } from "@/components/driver/driver.schema";
import { getBillingParties, type BillingPartyRecord } from "@/components/services/billingParty.service";
import { getCustomers, type CustomerRecord } from "@/components/services/customer.service";
import { getDrivers, type DriverRecord } from "@/components/services/driver.service";
import { getLRs, type LRRecord } from "@/components/services/lr.service";
import { getLrMaterialLookup, type LrMaterialLookupRow } from "@/components/services/material.service";
import { getTransporters, type TransporterRecord } from "@/components/services/transporter.service";

/* One type-to-search box per record type. The functions live outside the
   components so they keep one identity between renders. */

const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");
const idOf = (row: { id: string | number }) => row.id;

const partyName = (row: { name: string }) => row.name;
const partyInfo = (row: { city: string; gst: string }) => join(row.city, row.gst);
const partyOther = (row: { code: string; city: string; gst: string }) => join(row.code, row.city, row.gst);

/** Searches the Billing Party's name first; code, city and GST only if no name matches. */
export function BillingPartySearchBox(props: TypeSearchBoxProps<BillingPartyRecord>) {
  return (
    <TypeSearchInput
      placeholder="Type billing party name..."
      {...props}
      load={getBillingParties}
      getKey={idOf}
      getLabel={partyName}
      getDescription={partyInfo}
      secondary={partyOther}
    />
  );
}

export function CustomerSearchBox(props: TypeSearchBoxProps<CustomerRecord>) {
  return (
    <TypeSearchInput
      placeholder="Type consignee name..."
      {...props}
      load={getCustomers}
      getKey={idOf}
      getLabel={partyName}
      getDescription={partyInfo}
      secondary={partyOther}
    />
  );
}

const lrLabel = (lr: LRRecord) => lr.lrNumber;
const lrInfo = (lr: LRRecord) => join(lr.vehicleNumber, lr.consignor, lr.consignee);
const lrText = (lr: LRRecord) => join(lr.lrNumber, lr.vehicleNumber, lr.consignor, lr.consignee);

export function LRSearchBox(props: TypeSearchBoxProps<LRRecord>) {
  return (
    <TypeSearchInput
      placeholder="Type LR number, vehicle or party..."
      {...props}
      load={getLRs}
      getKey={idOf}
      getLabel={lrLabel}
      getDescription={lrInfo}
      primary={lrText}
    />
  );
}

const materialLabel = (row: LrMaterialLookupRow) => row.materialName;
const materialInfo = (row: LrMaterialLookupRow) => join(row.code, row.category, row.unit);
const materialOther = (row: LrMaterialLookupRow) => join(row.code, row.category);

/** Uses the LR-only material list (see getLrMaterialLookup). */
export function LrMaterialSearchBox(props: TypeSearchBoxProps<LrMaterialLookupRow>) {
  return (
    <TypeSearchInput
      placeholder="Type material name..."
      {...props}
      load={getLrMaterialLookup}
      getKey={idOf}
      getLabel={materialLabel}
      getDescription={materialInfo}
      secondary={materialOther}
    />
  );
}

type FreeTextProps<T> = TypeSearchBoxProps<T> & { onTextChange: (text: string) => void };

const transporterLabel = (row: TransporterRecord) => row.transporterName;
const transporterInfo = (row: TransporterRecord) => join(row.contactPerson, row.mobile);

/** Any name can be typed; Transporter Master records are suggested. */
export function TransporterSearchBox(props: FreeTextProps<TransporterRecord>) {
  return (
    <TypeSearchInput
      placeholder="Transporter Name"
      {...props}
      load={getTransporters}
      getKey={idOf}
      getLabel={transporterLabel}
      getDescription={transporterInfo}
      secondary={transporterInfo}
    />
  );
}

const driverLabel = (row: DriverRecord) => row.driverName;
const driverInfo = (row: DriverRecord) => join(row.mobile, row.licenseNumber, `Licence: ${getLicenseStatus(row)}`);
const driverOther = (row: DriverRecord) => join(row.mobile, row.licenseNumber);

/** Any name can be typed; Driver Master records are suggested. */
export function DriverSearchBox(props: FreeTextProps<DriverRecord>) {
  return (
    <TypeSearchInput
      placeholder="Driver Name"
      {...props}
      load={getDrivers}
      getKey={idOf}
      getLabel={driverLabel}
      getDescription={driverInfo}
      secondary={driverOther}
    />
  );
}
