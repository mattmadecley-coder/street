/**
 * Tidies product names and descriptions that brands write for their own sites. Applied when a product is shown,
 * never written back, so the brand's original text stays in the database.
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", bull: "•", copy: "©", reg: "®", trade: "™",
  eacute: "é", egrave: "è", agrave: "à", aacute: "á", uuml: "ü", ouml: "ö", auml: "ä", ntilde: "ñ", ccedil: "ç",
};

/** Turns "&amp;", "&#39;" and "&#x27;" back into the characters they stand for. Unknown entities are left alone. */
export function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 32 || code > 0x10ffff) return whole;
      try { return String.fromCodePoint(code); } catch { return whole; }
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

const squash = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();

const SEPARATOR_EDGE = /^[\s\-–—|:·/]+|[\s\-–—|:·/]+$/g;

/** Splits on " - ", " | " and similar, so "Tee - BRAND" becomes ["Tee", "BRAND"]. */
function segments(title: string): string[] {
  return title.split(/\s+[-–—|]\s+/).map((part) => part.replace(SEPARATOR_EDGE, "")).filter(Boolean);
}

const SMALL_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "w", "x", "with"]);

function titleCaseWord(word: string, first: boolean): string {
  const lower = word.toLowerCase();
  if (!first && SMALL_WORDS.has(lower)) return lower;
  return lower.replace(/(^|[-/'(])(\p{L})/gu, (_m, edge: string, letter: string) => `${edge}${letter.toUpperCase()}`);
}

/** ALL CAPS and all-lowercase names become Title Case. Names that already mix cases are left as the brand wrote them. */
export function fixCase(title: string): string {
  const letters = title.replace(/[^\p{L}]/gu, "");
  if (letters.length < 4) return title;
  const hasLower = /\p{Ll}/u.test(title);
  const hasUpper = /\p{Lu}/u.test(title);
  if (hasLower && hasUpper) return title;
  return title.split(/(\s+)/).map((part, index) => (/^\s+$/.test(part) ? part : titleCaseWord(part, index === 0))).join("");
}

/**
 * Product name as shown on cards and pages: entities decoded, spaces tidied, the brand's own name dropped when the
 * title only repeats it ("Roxie Tank - REVICE DENIM"), and shouting turned into Title Case. Never returns an empty string.
 */
export function cleanTitle(rawTitle: string, brandName = ""): string {
  const decoded = decodeEntities(String(rawTitle ?? "")).replace(/\s+/g, " ").trim();
  if (!decoded) return "";
  const brand = squash(brandName);
  let parts = segments(decoded);
  if (!parts.length) return decoded;
  if (brand) {
    const kept = parts.filter((part) => squash(part) !== brand && !(squash(part).length > 3 && brand.includes(squash(part)) && squash(part).length >= brand.length - 1));
    if (kept.length) parts = kept;
    else parts = [parts[0]];
  }
  const deduped = parts.filter((part, index) => parts.findIndex((other) => squash(other) === squash(part)) === index);
  const joined = deduped.join(" - ");
  // A name that is just the brand keeps the brand's own styling.
  return (brand && squash(joined) === brand ? joined : fixCase(joined)).trim() || decoded;
}

/** Plain readable description: tags and entities removed, spacing tidied, "Studios's" fixed to "Studios'". */
export function cleanDescription(raw: string): string {
  let text = String(raw ?? "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  text = decodeEntities(text)
    .replace(/ /g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.replace(/\b(\p{L}+s)['’]s\b/gu, "$1’");
}
