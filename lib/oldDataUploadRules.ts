/**
 * TEMPORARY: old records are being uploaded in bulk and some details were
 * never written down. While this is true, the bulk uploads (only) accept the
 * blank cells listed below. The daily LR and POD screens are not affected.
 *
 * To bring the normal rules back, set this to false.
 */
export const OLD_DATA_UPLOAD = true;

/** LR upload: may be blank. A value that IS filled is still checked. */
export const OLD_LR_OPTIONAL_FIELDS = [
  "vehicleNumber",
  "driverName",
  "driverMobile",
  "material",
  "packageType",
] as const;

/** POD upload: may be blank, and is then saved empty (never as today). */
export const OLD_POD_OPTIONAL_FIELDS = ["podDate", "unloadingDate"] as const;

/** Drops the "required" errors of optional fields that were left blank. */
export function allowBlankFields<Errors extends object>(
  errors: Errors,
  values: object,
  optionalFields: readonly string[],
  enabled: boolean = OLD_DATA_UPLOAD,
): Errors {
  if (!enabled) return errors;
  return Object.fromEntries(
    Object.entries(errors).filter(([field]) => {
      const value = (values as Record<string, unknown>)[field];
      const isBlank = typeof value === "string" && value.trim() === "";
      return !(isBlank && optionalFields.includes(field));
    }),
  ) as Errors;
}
