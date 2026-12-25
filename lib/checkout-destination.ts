/**
 * Shared checkout-only destination rules. Validate the format, not the existence
 * of the address. The carrier/provider still determines delivery availability.
 * Countries without a reliably supported postal-code format are not offered
 * by this postal-based checkout yet; the shop can help them separately.
 */
const numericCountries: Readonly<Record<number, string>> = {
  3: "IS",
  4: "AU AT BE BG CH CY DK HU LU NO NZ PH SI ZA",
  5: "DE DZ EG ES FI FR GR HR ID IT KE KH KR KW MA MX MY PK SA SK TH TN TR UA VN",
  6: "BY CN IN KZ NG RO RU SG",
  7: "CL IL",
};
const postalPatterns: Record<string, RegExp> = {};
for (const [length, countries] of Object.entries(numericCountries)) {
  for (const code of countries.split(" ")) postalPatterns[code] = new RegExp("^\\d{" + length + "}$");
}
Object.assign(postalPatterns, {
  US: /^\d{5}(-\d{4})?$/,
  CA: /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z] \d[ABCEGHJ-NPRSTV-Z]\d$/,
  GB: /^(GIR 0AA|[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2})$/,
  IE: /^[A-Z]\d[A-Z\d] [A-Z\d]{4}$/,
  JP: /^\d{3}-\d{4}$/,
  NL: /^\d{4} [A-Z]{2}$/,
  PT: /^\d{4}-\d{3}$/,
  PL: /^\d{2}-\d{3}$/,
  BR: /^\d{5}-\d{3}$/,
  CZ: /^\d{3} \d{2}$/,
  SE: /^\d{3} \d{2}$/,
  TW: /^\d{3}(\d{2,3})?$/,
  AR: /^(?:\d{4}|[A-Z]\d{4}[A-Z]{3})$/,
  BD: /^\d{4}$/,
  LK: /^\d{5}$/,
  CO: /^\d{6}$/,
  PE: /^\d{5}$/,
  EC: /^\d{6}$/,
  UY: /^\d{5}$/,
  PY: /^\d{4,6}$/,
  CR: /^\d{5}$/,
  GT: /^\d{5}$/,
  DO: /^\d{5}$/,
  LT: /^\d{5}$/,
  LV: /^(?:LV-)?\d{4}$/,
  EE: /^\d{5}$/,
  MT: /^[A-Z]{3} \d{4}$/,
  MD: /^(?:MD-)?\d{4}$/,
  RS: /^\d{5,6}$/,
  BA: /^\d{5}$/,
  ME: /^\d{5}$/,
  MK: /^\d{4}$/,
  GE: /^\d{4}$/,
  AM: /^\d{4}$/,
  AZ: /^(?:AZ)?\d{4}$/,
  JO: /^\d{5}$/,
  OM: /^\d{3}$/,
  NP: /^\d{5}$/,
  MM: /^\d{5}$/,
});
export const checkoutCountryCodes: readonly string[] = Object.freeze(Object.keys(postalPatterns).sort());
const countrySet = new Set(checkoutCountryCodes);
const stateCountries = new Set(["US", "CA", "AU", "BR", "IN", "MX"]);
export const isCheckoutCountry = (country: string) => countrySet.has(country);
export const isStateRequired = (country: string) => stateCountries.has(country);
export const postalLabel = (country: string) => country === "US" ? "ZIP code" : "Postal code";

/** Spaces/hyphens are normalized only where they form a valid known format. */
export function normalizePostalCode(country: string, postal: string): string | null {
  if (!isCheckoutCountry(country) || typeof postal !== "string") return null;
  let code = postal.trim().toUpperCase();
  if (!code || code.length > 20 || !/^[A-Z0-9 -]+$/.test(code)) return null;
  if (country === "US" && /^\d{5}[ -]?\d{4}$/.test(code)) code = code.replace(/[ -]/g, "").replace(/^(\d{5})(\d{4})$/, "$1-$2");
  if (country === "CA" || country === "GB" || country === "IE" || country === "NL" || country === "CZ" || country === "SE" || country === "MT") {
    code = code.replace(/ +/g, "");
    const suffix = country === "IE" || country === "MT" ? 4 : country === "NL" || country === "CZ" || country === "SE" ? 2 : 3;
    if (code.length > suffix) code = code.slice(0, -suffix) + " " + code.slice(-suffix);
  }
  if (["JP", "PT", "PL", "BR"].includes(country)) {
    const prefix = country === "JP" ? 3 : country === "PT" ? 4 : country === "PL" ? 2 : 5;
    const suffix = country === "JP" ? 4 : 3;
    const pattern = new RegExp("^(\\d{" + prefix + "})[ -]?(\\d{" + suffix + "})$");
    code = code.replace(pattern, "$1-$2");
  }
  return postalPatterns[country].test(code) ? code : null;
}
export const isPostalValid = (country: string, postal: string): boolean => normalizePostalCode(country, postal) !== null;

type AddressFields = { name: string; line1: string; city: string; state: string; postalCode: string; country: string };
export function isAddressComplete(address: AddressFields): boolean {
  return Boolean(address.name.trim() && address.line1.trim() && address.city.trim()
    && (!isStateRequired(address.country) || address.state.trim())
    && isPostalValid(address.country, address.postalCode));
}
