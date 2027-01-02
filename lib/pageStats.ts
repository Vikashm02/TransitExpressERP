/** Small figures for the page banners, from the list already on the page. */
export interface PageStat {
  label: string;
  value: number;
}

/** Total / Active / Inactive; "Inactive" is every other status. */
export function statusStats(label: string, rows: { status?: string | null }[]): PageStat[] {
  const active = rows.filter((row) => row.status === "Active").length;
  return [
    { label, value: rows.length },
    { label: "Active", value: active },
    { label: "Inactive", value: rows.length - active },
  ];
}

/** Total / made this month / made today, by the time the record was created. */
export function createdStats(label: string, rows: { created_at?: string }[], now: Date): PageStat[] {
  const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const since = (start: number) => rows.filter((row) => row.created_at && Date.parse(row.created_at) >= start).length;
  return [
    { label, value: rows.length },
    { label: "Added this month", value: since(month) },
    { label: "Added today", value: since(today) },
  ];
}
