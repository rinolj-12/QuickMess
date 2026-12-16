const UPPER_ACRONYMS = new Set([
  'BBQ',
  'IST',
  'QR',
  'VIT',
  'ID',
  'USB',
  'MRP',
  'KG',
  'ML',
  'NOS',
  'PCS',
  'GM',
]);

const LOWER_JOINERS = new Set(['and', 'or', 'of', 'in', 'with', 'to', 'for']);

/**
 * Converts raw ALL-CAPS API strings (e.g. "CHICKEN BURGER", "BAKES & BREADS")
 * into clean Title Case for display without mutating underlying payloads.
 */
export function toDisplayTitleCase(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';

  // Only reformat if the string is predominantly uppercase (to preserve mixed-case names).
  const letters = trimmed.replace(/[^a-zA-Z]/g, '');
  if (letters.length === 0) return trimmed;
  const upperCount = (letters.match(/[A-Z]/g) ?? []).length;
  if (upperCount / letters.length < 0.7) {
    return trimmed;
  }

  return trimmed
    .split(/\s+/)
    .map((word, idx) => {
      if (!word) return word;
      const bare = word.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      if (UPPER_ACRONYMS.has(bare)) {
        return word.toUpperCase();
      }
      const lower = word.toLowerCase();
      if (idx > 0 && LOWER_JOINERS.has(lower)) {
        return lower;
      }
      return lower.replace(/[a-z]/i, (ch) => ch.toUpperCase());
    })
    .join(' ');
}
