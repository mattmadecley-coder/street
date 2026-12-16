/** Currency conversion used when a brand storefront reports a non-USD cart. */
const DEFAULT_RATES: Record<string, number> = { USD: 1, EUR: 1.0733 };

function envRate(currency: string): number | null {
  const raw = process.env[`STREET_${currency}_USD_RATE`];
  if (raw == null || raw.trim() === "") return DEFAULT_RATES[currency] ?? null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 && value < 1000 ? value : null;
}

export function currencyRateToUsd(currency: string | null | undefined): number | null {
  const code = String(currency ?? "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? envRate(code) : null;
}

export function convertMinorToUsd(minor: number, currency: string | null | undefined): number | null {
  const rate = currencyRateToUsd(currency);
  if (rate == null || !Number.isSafeInteger(minor) || minor < 0) return null;
  const converted = Math.round(minor * rate);
  return Number.isSafeInteger(converted) ? converted : null;
}

export function convertMajorToUsd(amount: number, currency: string | null | undefined): number | null {
  if (!Number.isFinite(amount) || amount < 0) return null;
  const converted = convertMinorToUsd(Math.round(amount * 100), currency);
  return converted == null ? null : converted / 100;
}
