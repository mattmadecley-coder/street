/** A "change vs previous period" is only honest when both periods were read in full. When the raw-row read hit its cap (newest rows first), the previous period is the part that is cut off. */
export function shouldShowComparison(input: { truncated: boolean; usingRollup: boolean }): boolean {
  return input.usingRollup || !input.truncated;
}
