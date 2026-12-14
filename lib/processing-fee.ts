/**
 * Customer-visible estimate for Stripe's payment-processing cost.
 *
 * Stripe charges the fee on the entire payment, including this fee line, so the
 * calculation gross-ups the base amount instead of simply taking a percentage
 * of it. The actual fee reported by Stripe after settlement remains the source
 * of truth for admin reconciliation.
 */
export type ProcessingFeeConfig = {
  domesticPercent: number;
  internationalExtraPercent: number;
  fixedCents: number;
};

export const DEFAULT_PROCESSING_FEE: ProcessingFeeConfig = {
  domesticPercent: 2.9,
  internationalExtraPercent: 1.5,
  fixedCents: 30,
};

function numberEnv(name: string, fallback: number, min: number, max: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function processingFeeConfig(): ProcessingFeeConfig {
  return {
    domesticPercent: numberEnv("STRIPE_PROCESSING_FEE_PERCENT", DEFAULT_PROCESSING_FEE.domesticPercent, 0, 20),
    internationalExtraPercent: numberEnv("STRIPE_PROCESSING_FEE_INTERNATIONAL_EXTRA_PERCENT", DEFAULT_PROCESSING_FEE.internationalExtraPercent, 0, 20),
    fixedCents: Math.round(numberEnv("STRIPE_PROCESSING_FEE_FIXED_CENTS", DEFAULT_PROCESSING_FEE.fixedCents, 0, 10_000)),
  };
}

/** Returns the estimated fee needed to cover the configured Stripe rate. */
export function processingFeeFor(baseCents: number, country: string, config = processingFeeConfig()): number {
  if (!Number.isFinite(baseCents) || baseCents <= 0) return 0;
  const percent = (config.domesticPercent + (country.toUpperCase() === "US" ? 0 : config.internationalExtraPercent)) / 100;
  const grossCents = Math.ceil((Math.round(baseCents) + config.fixedCents) / Math.max(0.01, 1 - percent));
  return Math.max(0, grossCents - Math.round(baseCents));
}
