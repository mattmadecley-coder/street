// Option-selection rules for the product page (components/variant-picker.tsx).
export type OptionGroupLike = { index: number; label: string; values: string[] };

/** An option with only one value (for example Style: Black) has nothing to choose, so it is selected for the shopper. */
export function autoSelections(groups: OptionGroupLike[]): Record<number, string> {
  const result: Record<number, string> = {};
  for (const group of groups) if (group.values.length === 1) result[group.index] = group.values[0];
  return result;
}

/** What is still missing, in the shopper's words: "Choose a size to add this item." Null when everything is chosen. */
export function missingOptionMessage(groups: OptionGroupLike[], selected: Record<number, string>): string | null {
  const names = groups.filter((group) => !selected[group.index]).map((group) => group.label.toLowerCase());
  if (!names.length) return null;
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Choose ${/^[aeiou]/.test(list) ? "an" : "a"} ${list} to add this item.`;
}
