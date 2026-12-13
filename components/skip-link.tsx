"use client";

import type { MouseEvent } from "react";

/** First thing a keyboard or screen-reader visitor reaches: jumps past the header straight to the page's content. */
export function SkipLink() {
  const jump = (event: MouseEvent<HTMLAnchorElement>) => {
    const main = document.querySelector<HTMLElement>("main");
    if (!main) return;
    event.preventDefault();
    if (!main.id) main.id = "main-content";
    if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
    main.focus({ preventScroll: false });
    main.scrollIntoView({ block: "start" });
  };
  return (
    <a className="skip-link" href="#main-content" onClick={jump}>
      Skip to content
    </a>
  );
}
