"use client";

import Image, { getImageProps, type ImageProps } from "next/image";
import { useMemo, useState, type ReactNode } from "react";
import { catalogImageCandidates, mobileCatalogSrcSet } from "@/lib/catalog-image";

type CatalogImageProps = Omit<ImageProps, "src" | "unoptimized" | "onError"> & {
  src: string;
  widthHint: number;
  mobileWidths?: readonly number[];
  fallbackSrcs?: Array<string | null | undefined>;
  fallback?: ReactNode;
};

// The browser can choose one sized mobile URL before hydration. Native markup
// also avoids Next/Image's deliberate img.src = img.src retry when onError is set.
function ResponsiveCatalogImage({ candidate, srcSet, retry, props }: {
  candidate: string; srcSet: string; retry: () => void; props: Omit<ImageProps, "src">;
}) {
  const [loaded, setLoaded] = useState(false);
  const { props: img } = getImageProps({ ...props, src: candidate, unoptimized: true,
    preload: false, loading: props.preload ? "eager" : props.loading,
    placeholder: loaded ? "empty" : props.placeholder });
  return <picture style={props.fill ? { position: "absolute", inset: 0 } : undefined}>
    <source media="(max-width: 840px)" sizes={props.sizes} srcSet={srcSet} />
    <img {...img} alt={props.alt} ref={(el) => {
      // A cached image (or a failed source) can settle before hydration.
      if (!el?.complete || !el.currentSrc) return;
      if (el.naturalWidth) setLoaded(true); else retry();
    }} onLoad={(event) => { setLoaded(true); props.onLoad?.(event); }} onError={retry} />
  </picture>;
}

export function CatalogImage(props: CatalogImageProps) {
  return <CatalogCandidates key={JSON.stringify([props.src, props.widthHint, ...(props.fallbackSrcs ?? [])])} {...props} />;
}

function CatalogCandidates({
  src,
  widthHint,
  mobileWidths,
  fallbackSrcs = [],
  fallback = null,
  ...imageProps
}: CatalogImageProps) {
  const sourceKey = [src, ...fallbackSrcs.filter(Boolean)].join("\n");
  const candidates = useMemo(() => {
    const unique = new Map<string, string>();
    for (const source of [src, ...fallbackSrcs]) {
      if (!source) continue;
      for (const candidate of catalogImageCandidates(source, widthHint)) {
        if (!unique.has(candidate)) unique.set(candidate, source);
      }
    }
    return [...unique.entries()];
  }, [src, fallbackSrcs, widthHint]);
  const [candidateIndex, setCandidateIndex] = useState(0);


  const entry = candidates[candidateIndex];
  const candidate = entry?.[0];
  if (!candidate) return <>{fallback}</>;

  const srcSet = mobileWidths && mobileCatalogSrcSet(entry[1], candidate, widthHint, mobileWidths);
  const retry = () => setCandidateIndex((index) => index === candidateIndex ? Math.min(index + 1, candidates.length) : index);
  const key = sourceKey + "-" + candidateIndex;
  if (srcSet) return <ResponsiveCatalogImage key={key} candidate={candidate} srcSet={srcSet} props={imageProps} retry={retry} />;
  return <Image {...imageProps} alt={imageProps.alt} key={key} src={candidate} unoptimized onError={retry} />;
}
