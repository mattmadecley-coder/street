import { STREET_TAXONOMY, categoriesForGroup, typesForCategory } from "@/lib/street-taxonomy";
import { isKeptOutOfStore } from "@/lib/store-rules";

export type TaxonomySuggestion = { label: string; hint: string; href: string };

type Entry = { name: string; hint: string; href: string };

let entries: Entry[] | null = null;

function allEntries(): Entry[] {
  if (entries) return entries;
  const list: Entry[] = [];
  for (const group of Object.keys(STREET_TAXONOMY)) {
    for (const category of categoriesForGroup(group)) {
      if (isKeptOutOfStore(category)) continue;
      list.push({ name: category, hint: group, href: `/catalog?group=${encodeURIComponent(group)}&category=${encodeURIComponent(category)}` });
      for (const type of typesForCategory(group, category)) {
        list.push({ name: type, hint: category, href: `/catalog?group=${encodeURIComponent(group)}&category=${encodeURIComponent(category)}&type=${encodeURIComponent(type)}` });
      }
    }
  }
  entries = list;
  return list;
}

// "hoodie" should find "Hoodies" and the other way round.
function stem(value: string) {
  const lower = value.trim().toLowerCase();
  return lower.length > 3 && lower.endsWith("s") ? lower.slice(0, -1) : lower;
}

/** Categories and types that match what the shopper has typed so far, best match first. */
export function taxonomySuggestions(query: string, limit = 3): TaxonomySuggestion[] {
  const needle = stem(query);
  if (needle.length < 2) return [];
  const seen = new Set<string>();
  const scored: Array<{ entry: Entry; tier: number }> = [];
  for (const entry of allEntries()) {
    const name = stem(entry.name);
    let tier = -1;
    if (name === needle) tier = 0;
    else if (name.startsWith(needle)) tier = 1;
    else if (name.includes(needle)) tier = 2;
    if (tier < 0 || seen.has(entry.href)) continue;
    seen.add(entry.href);
    scored.push({ entry, tier });
  }
  scored.sort((a, b) => a.tier - b.tier);
  return scored.slice(0, limit).map(({ entry }) => ({ label: entry.name, hint: `in ${entry.hint}`, href: entry.href }));
}
