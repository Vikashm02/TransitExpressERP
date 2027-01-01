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

/** "M/S ABC LIMITED" → "AL": the M/S most names start with is skipped. */
export function partyInitials(name: string): string {
  const words = name.replace(/^\s*m\s*\/\s*s\b[\s.:]*/i, "").replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/);
  return ((words[0]?.[0] ?? "?") + (words[1]?.[0] ?? "")).toUpperCase();
}
