"use client";

import { useEffect, useMemo, useState } from "react";
import type { ProductVariantSummary } from "@/lib/catalog";
import { useProductVariantFocus } from "@/components/product-variant-context";
import { autoSelections, missingOptionMessage } from "@/lib/variant-selection";

type OptionGroup = { index: 0 | 1 | 2; label: string; values: string[] };

function normalized(values: string[]) {
  return new Set(values.map((value) => value.trim().toLowerCase()).filter(Boolean));
}

export function VariantPicker({ variants, colors = [], sizes = [] }: { variants: ProductVariantSummary[]; colors?: string[]; sizes?: string[] }) {
  const { setFocusImage, setSelectedVariant } = useProductVariantFocus();
  const [selected, setSelected] = useState<Record<number, string>>({});
  const [needsSelection, setNeedsSelection] = useState(false);

  useEffect(() => {
    const show = () => setNeedsSelection(true);
    window.addEventListener("street:cart-needs-variant", show);
    return () => window.removeEventListener("street:cart-needs-variant", show);
  }, []);

  const groups = useMemo<OptionGroup[]>(() => {
    const colorSet = normalized(colors);
    const sizeSet = normalized(sizes);
    return ([0, 1, 2] as const).flatMap((index) => {
      const values = [...new Set(variants.map((variant) => [variant.option1, variant.option2, variant.option3][index]).filter((value): value is string => Boolean(value && value !== "Default Title")))];
      if (!values.length) return [];
      const colorMatches = values.filter((value) => colorSet.has(value.toLowerCase())).length;
      const sizeMatches = values.filter((value) => sizeSet.has(value.toLowerCase())).length;
      const label = colorMatches >= Math.max(1, values.length / 2) ? "Color" : sizeMatches >= Math.max(1, values.length / 2) ? "Size" : index === 0 ? "Style" : `Option ${index + 1}`;
      return [{ index, label, values }];
    });
  }, [variants, colors, sizes]);

  // Single-value options (Style: Black) are chosen for the shopper; derived, not stored.
  const effective = useMemo(() => ({ ...autoSelections(groups), ...selected }), [groups, selected]);
  const autoKey = JSON.stringify(autoSelections(groups));
  useEffect(() => {
    const auto = JSON.parse(autoKey) as Record<number, string>;
    if (Object.keys(auto).length) resolveSelection(auto);
    // resolveSelection only reads props and context setters that do not change between renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoKey]);

  if (variants.length < 2) return null;

  function optionValue(variant: ProductVariantSummary, index: number) {
    return [variant.option1, variant.option2, variant.option3][index];
  }

  function isPossible(index: number, value: string) {
    return variants.some((variant) => variant.available && groups.every((group) => {
      if (group.index === index) return optionValue(variant, group.index) === value;
      const chosen = effective[group.index];
      return !chosen || optionValue(variant, group.index) === chosen;
    }));
  }

  function resolveSelection(next: Record<number, string>, changedIndex?: number, changedValue?: string) {
    const exact = variants.find((variant) => groups.every((group) => optionValue(variant, group.index) === next[group.index]));
    if (!exact) {
      setSelectedVariant(undefined);
      if (changedIndex !== undefined) {
        const imageMatch = variants.find((variant) => optionValue(variant, changedIndex) === changedValue && variant.imageUrl);
        setFocusImage(imageMatch?.imageUrl);
      }
      return;
    }
    const label = groups.map((group) => next[group.index]).filter(Boolean).join(" / ") || exact.title || "Selected option";
    setFocusImage(exact.imageUrl);
    setSelectedVariant({ externalId: exact.externalId, label, price: exact.price, available: exact.available, imageUrl: exact.imageUrl });
    window.dispatchEvent(new CustomEvent("street:variant-selected", { detail: { label, available: exact.available } }));
  }

  function choose(index: number, value: string) {
    setSelected({ ...selected, [index]: value });
    setNeedsSelection(false);
    resolveSelection({ ...effective, [index]: value }, index, value);
  }

  const missing = missingOptionMessage(groups, effective);

  return (
    <div className={`product-option-block${needsSelection ? " variant-selection-needed" : ""}`} id="product-option-select" tabIndex={-1}>
      {groups.map((group) => (
        <fieldset className="product-option-group" key={group.index}>
          <legend>{group.label}{effective[group.index] ? <span>{effective[group.index]}</span> : null}</legend>
          <div className="variant-list">
            {group.values.map((value) => {
              const possible = isPossible(group.index, value);
              const active = effective[group.index] === value;
              return <button key={value} type="button" className={`variant-chip${active ? " variant-chip-selected" : ""}${!possible ? " variant-chip-sold-out" : ""}`} aria-pressed={active} disabled={!possible} onClick={() => choose(group.index, value)}>{value}</button>;
            })}
          </div>
        </fieldset>
      ))}
      <p className="variant-help" role="status" aria-live="polite">{needsSelection && missing ? missing : ""}</p>
    </div>
  );
}
