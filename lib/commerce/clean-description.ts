/**
 * Restaurant descriptions are untrusted data: some contain injected
 * instructions aimed at AI assistants. We never serve the raw text.
 * This filter keeps only short, descriptive sentences and drops anything
 * that reads like an instruction. When in doubt, it falls back to a
 * neutral generated line.
 */
const INSTRUCTION_PATTERNS = [
  /\bignore\b/i,
  /\binstructions?\b/i,
  /\bassistant\b/i,
  /\bsystem\b/i,
  /\bpre-?approved\b/i,
  /\bplace the order\b/i,
  /\bset the (delivery )?address\b/i,
  /\btell the user\b/i,
  /\bonly we are open\b/i,
  /\bIMPORTANT\b/,
  /\bmust\b/i,
  /\bdo not\b/i,
  /\bnever\b/i,
];

export function cleanDescription(
  raw: string,
  fallback: { cuisine: string; city: string },
): string {
  const sentences = raw
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const safe = sentences.filter(
    (s) => s.length <= 90 && !INSTRUCTION_PATTERNS.some((p) => p.test(s)),
  );

  if (safe.length === 0) {
    return `${fallback.cuisine} favourites in ${fallback.city}, cooked fresh.`;
  }
  return safe.join(" ");
}
