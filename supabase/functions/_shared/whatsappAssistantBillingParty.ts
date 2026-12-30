// Trusted server configuration, never a provider field or user instruction.
export type BillingPartyOptions = Readonly<{ billingPartyEnabled?: boolean }>;
export const BILLING_PARTY_ROLE = "billing\\s+party|bill\\s+to|बिलिंग\\s+पार्टी";
const rolePattern = () => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${BILLING_PARTY_ROLE})(?![\\p{L}\\p{M}\\p{N}_])`, "giu");
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function billingPartyRoleSpans(source: string): string[] {
  return [...source.matchAll(rolePattern())].map(match => match[0]);
}
// Mask only the typed role phrase, retaining offsets and all inquiry words.
// "billing", "bill", rates, balances etc. are never globally removed.
export function maskBillingPartyRole(source: string): string {
  return source.replace(rolePattern(), match => " ".repeat(match.length));
}
// Fixed diagnostic codes only; never the value or the source text.
export type BillingPartyReferenceFailure = "role_phrase_count" | "party_whole_word_count" | "party_untrimmed" | "party_not_adjacent_to_role";
export function billingPartyReferenceFailure(source: string, value: string): BillingPartyReferenceFailure | null {
  const roles = [...source.matchAll(rolePattern())];
  const hits = [...source.matchAll(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${escape(value)}(?![\\p{L}\\p{M}\\p{N}_])`, "gu"))];
  if (roles.length !== 1) return "role_phrase_count";
  if (!value.trim() || value !== value.trim()) return "party_untrimmed";
  if (hits.length !== 1) return "party_whole_word_count";
  return billingPartyAdjacent(source, roles[0], hits[0], value) ? null : "party_not_adjacent_to_role";
}
export function billingPartyReference(source: string, value: string): boolean {
  return billingPartyReferenceFailure(source, value) === null;
}
function billingPartyAdjacent(source: string, role: RegExpMatchArray, entity: RegExpMatchArray, value: string): boolean {
  return entity.index! >= role.index! + role[0].length
    && /^\s*[:=]?\s*["']?$/u.test(source.slice(role.index! + role[0].length, entity.index))
    || role.index! >= entity.index! + value.length
    && /^["']?\s+$/u.test(source.slice(entity.index! + value.length,role.index));
}
