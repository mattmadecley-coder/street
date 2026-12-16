/**
 * Works out whether a product ships now, is a pre-order, or is made to order, and how long the brand
 * says shipping takes, from public text only (title, tags, description, and optionally the brand's
 * shipping-policy page). It never invents a date: when nothing is stated the window stays null and
 * the product page shows "Shipping time not confirmed".
 *
 * Windows are stored in BUSINESS days. "N weeks" is converted at 5 business days per week, and a bare
 * "N days" is treated as business days (the safer, longer reading for customer-facing estimates).
 */
export type FulfillmentType = "in_stock" | "preorder" | "made_to_order" | "sold_out" | "unknown";
export type ShipWindowSource = "title" | "tag" | "description" | "policy_page" | "variants" | "manual" | "none";
export type ShipConfidence = "high" | "medium" | "low";

export type FulfillmentInput = {
  title: string;
  tags?: string[];
  description?: string;
  /** Per-variant availability from the brand feed. Undefined/empty means "not known". */
  variantAvailability?: boolean[];
  /** Plain text of the brand's shipping/FAQ page, used only as a fallback window. */
  policyText?: string;
};

export type FulfillmentInfo = {
  type: FulfillmentType;
  shipDaysMin: number | null;
  shipDaysMax: number | null;
  /** Free-text date the brand gave ("ships late January"), when there is no day count. */
  shipDateText: string | null;
  /** Customer-facing line, or null when nothing should be claimed. */
  note: string | null;
  source: ShipWindowSource;
  confidence: ShipConfidence;
  needsReview: boolean;
};

const PREORDER = /pre[\s-]?order|pre[\s-]?sale/i;
const MADE_TO_ORDER = /made[\s-]?to[\s-]?(?:order|measure)|made[\s-]?on[\s-]?demand|print[\s-]?on[\s-]?demand|produced?\s+(?:after|upon)\s+order|cut\s+(?:and|&)\s+sew\s+to\s+order/i;
const SHIP_CONTEXT = /\b(?:ship|ships|shipping|shipped|dispatch|dispatched|delivery|delivered|deliver|allow|ready|processing|production|produced|turnaround|lead\s*time|fulfil+ed?|arrive|arrives)\b/i;
const MONTHS = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const RANGE = /(\d{1,2})\s*(?:-|–|—|to)\s*(\d{1,2})\s*(business\s+days?|working\s+days?|weeks?|days?)/i;
const SINGLE = /(?:within|in|up\s+to|about|approximately|approx\.?|around|allow)?\s*(\d{1,2})\s*(business\s+days?|working\s+days?|weeks?|days?)/i;
const DATE_PHRASE = new RegExp(`\\bship(?:s|ping)?\\s+(?:on|by|in|around|starting|beginning)?\\s*((?:early|mid|late|end of)?\\s*-?\\s*${MONTHS}\\b(?:\\s+\\d{1,2}(?:st|nd|rd|th)?)?)`, "i");

const toBusinessDays = (n: number, unit: string) => (/week/i.test(unit) ? n * 5 : n);

function sentences(text: string): string[] {
  return text.replace(/\s+/g, " ").split(/(?<=[.!?])\s+|\s[|•·]\s|\n/).map((s) => s.trim()).filter(Boolean);
}

/** First shipping-related sentence that states a day/week count. Returns null when none does. */
export function parseShipWindow(text: string): { min: number; max: number } | null {
  for (const sentence of sentences(text)) {
    if (!SHIP_CONTEXT.test(sentence)) continue;
    const range = sentence.match(RANGE);
    if (range) {
      const a = toBusinessDays(Number(range[1]), range[3]);
      const b = toBusinessDays(Number(range[2]), range[3]);
      if (a > 0 && b >= a && b <= 260) return { min: a, max: b };
    }
    const single = sentence.match(SINGLE);
    if (single) {
      const n = toBusinessDays(Number(single[1]), single[2]);
      if (n > 0 && n <= 260) return { min: n, max: n };
    }
  }
  return null;
}

function parseShipDate(text: string): string | null {
  for (const sentence of sentences(text)) {
    if (!SHIP_CONTEXT.test(sentence)) continue;
    const match = sentence.match(DATE_PHRASE);
    if (match) return match[1].replace(/\s+/g, " ").trim();
  }
  return null;
}

export function windowNote(min: number, max: number): string {
  const label = (n: number) => (n % 5 === 0 && n >= 10 ? `${n / 5} week${n === 5 ? "" : "s"}` : `${n} business day${n === 1 ? "" : "s"}`);
  if (min === max) return `Ships in about ${label(max)}`;
  if (min % 5 === 0 && max % 5 === 0 && min >= 10) return `Ships in ${min / 5}-${max / 5} weeks`;
  return `Ships in ${min}-${max} business days`;
}

export function extractFulfillment(input: FulfillmentInput): FulfillmentInfo {
  const tags = input.tags ?? [];
  const description = input.description ?? "";
  const tagText = tags.join(" | ");
  const productText = `${input.title}\n${tagText}\n${description}`;
  const titlePreorder = PREORDER.test(input.title);
  const tagPreorder = PREORDER.test(tagText);
  const explicitPreorder = titlePreorder || PREORDER.test(description);
  const isMadeToOrder = MADE_TO_ORDER.test(productText);
  // Older catalog syncs used a generated "pre-order" tag for both kinds of
  // delayed fulfillment. If the product text clearly says made-to-order,
  // that stronger product-specific fact wins over the stale tag.
  const isPreorder = explicitPreorder || (tagPreorder && !isMadeToOrder);
  const flagSource: ShipWindowSource = titlePreorder || MADE_TO_ORDER.test(input.title) ? "title" : tagPreorder || MADE_TO_ORDER.test(tagText) ? "tag" : "description";
  const availability = input.variantAvailability ?? [];
  const allSoldOut = availability.length > 0 && availability.every((available) => !available);

  // Explicit statements about THIS product win over the brand-wide policy page.
  const own = parseShipWindow(`${input.title}. ${tagText}. ${description}`);
  const ownDate = parseShipDate(`${tagText}. ${description}`);
  const policy = !own && input.policyText ? parseShipWindow(input.policyText) : null;

  let type: FulfillmentType;
  if (isPreorder) type = "preorder";
  else if (isMadeToOrder) type = "made_to_order";
  else if (allSoldOut) type = "sold_out";
  else if (availability.length > 0) type = "in_stock";
  else type = "unknown";

  const window = own ?? policy;
  const source: ShipWindowSource = own ? (isPreorder || isMadeToOrder ? flagSource : "description") : policy ? "policy_page" : isPreorder || isMadeToOrder ? flagSource : availability.length > 0 ? "variants" : "none";

  let note: string | null = null;
  if (window) note = windowNote(window.min, window.max);
  else if (ownDate && (isPreorder || isMadeToOrder)) note = `Ships ${ownDate}`;
  else if (type === "preorder") note = "Pre-order — ship date not confirmed";
  else if (type === "made_to_order") note = "Made to order — production time not confirmed";

  let confidence: ShipConfidence = "low";
  if (own && (isPreorder || isMadeToOrder || type === "in_stock")) confidence = "high";
  else if (own || (isPreorder && ownDate)) confidence = "medium";
  else if (policy || isPreorder || isMadeToOrder) confidence = "medium";

  // A pre-order / made-to-order product with no stated timing is exactly what a human should look at.
  const needsReview = (type === "preorder" || type === "made_to_order") && !window && !ownDate;

  return {
    type,
    shipDaysMin: window?.min ?? null,
    shipDaysMax: window?.max ?? null,
    shipDateText: !window && ownDate && (isPreorder || isMadeToOrder) ? ownDate : null,
    note,
    source,
    confidence,
    needsReview,
  };
}

export type StoredShipping = {
  ship_manual_override?: boolean | null;
  fulfillment_type?: string | null;
  ship_days_min?: number | null;
  ship_days_max?: number | null;
  ship_note?: string | null;
};

/** What an admin set by hand for one item, or null when the item follows the automatic reading. */
export function manualFulfillment(row: StoredShipping): FulfillmentInfo | null {
  if (!row.ship_manual_override) return null;
  const type = row.fulfillment_type;
  if (type !== "in_stock" && type !== "preorder" && type !== "made_to_order") return null;
  const min = row.ship_days_min ?? null;
  const max = row.ship_days_max ?? null;
  const own = row.ship_note?.trim() || null;
  const fromDays = min !== null && max !== null && max >= min ? windowNote(min, max) : null;
  const fallback = type === "preorder" ? "Pre-order — ship date not confirmed" : type === "made_to_order" ? "Made to order — production time not confirmed" : null;
  return {
    type,
    shipDaysMin: min,
    shipDaysMax: max,
    shipDateText: null,
    note: own ?? fromDays ?? (type === "in_stock" ? null : fallback),
    source: "manual",
    confidence: "high",
    needsReview: false,
  };
}
