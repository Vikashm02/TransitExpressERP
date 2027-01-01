const AVATAR_COLORS = [
  "bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-200",
  "bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-200",
  "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200",
  "bg-teal-100 text-teal-800 dark:bg-teal-500/20 dark:text-teal-200",
  "bg-pink-100 text-pink-800 dark:bg-pink-500/20 dark:text-pink-200",
  "bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200",
];

/** The same party gets the same colour on every page. */
export function partyColor(partyId: number): string {
  return AVATAR_COLORS[Math.abs(partyId || 0) % AVATAR_COLORS.length];
}

/** The same colours as plain hex, in the same order, for PDF pages. */
const AVATAR_HEX = [
  { background: "#e0f2fe", color: "#075985" },
  { background: "#ede9fe", color: "#5b21b6" },
  { background: "#fef3c7", color: "#78350f" },
  { background: "#ccfbf1", color: "#115e59" },
  { background: "#fce7f3", color: "#9d174d" },
  { background: "#e0e7ff", color: "#3730a3" },
];

export function partyHexColor(partyId: number) {
  return AVATAR_HEX[Math.abs(partyId || 0) % AVATAR_HEX.length];
}

/** "M/S ABC LIMITED" → "AL": the M/S most names start with is skipped. */
export function partyInitials(name: string): string {
  const words = name.replace(/^\s*m\s*\/\s*s\b[\s.:]*/i, "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/);
  return ((words[0]?.[0] ?? "?") + (words[1]?.[0] ?? "")).toUpperCase();
}
