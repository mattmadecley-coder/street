"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  CONSENT_EVENT, TRACKER_COOKIES, TRACKER_STORAGE_KEYS, needsPrompt, readConsent, readRegion, writeConsent, writeRegion, type ConsentChoice,
} from "@/lib/consent";

type GoogleTag = (command: string, action: string, settings: Record<string, string>) => void;

/** Tells Google's tag what the visitor chose. Does nothing when the tag is not on the page. */
function updateGoogle(choice: ConsentChoice) {
  const gtag = (window as unknown as { gtag?: GoogleTag }).gtag;
  gtag?.("consent", "update", { analytics_storage: choice });
}

function forgetVisitor() {
  for (const key of TRACKER_STORAGE_KEYS) window.localStorage.removeItem(key);
  for (const name of TRACKER_COOKIES) document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax`;
}

/**
 * A small bar at the bottom for visitors who must be asked (Europe, UK, Switzerland). Everyone else never sees it.
 * It is left off checkout so it can never cover the Pay button.
 */
export function ConsentBanner() {
  const pathname = usePathname();
  const [show, setShow] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const store = window.localStorage;
        const saved = readConsent(store);
        if (saved) {
          updateGoogle(saved);
          return;
        }
        let region = readRegion(store, Date.now());
        if (!region) {
          const response = await fetch("/api/consent-region", { cache: "no-store" });
          const body = (await response.json()) as { required?: boolean };
          writeRegion(store, body.required !== false, Date.now());
          region = body.required === false ? "not_required" : "required";
        }
        if (cancelled) return;
        if (region === "not_required") updateGoogle("granted");
        window.dispatchEvent(new Event(CONSENT_EVENT));
        setShow(needsPrompt(store, Date.now()));
      } catch {
        if (!cancelled) setShow(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const choose = (choice: ConsentChoice) => {
    try {
      writeConsent(window.localStorage, choice);
      if (choice === "denied") forgetVisitor();
    } catch {}
    updateGoogle(choice);
    window.dispatchEvent(new Event(CONSENT_EVENT));
    setShow(false);
  };

  if (!show || pathname.startsWith("/checkout") || pathname.startsWith("/admin")) return null;
  return (
    <div className="consent-bar" role="region" aria-label="Cookies">
      <p>We use cookies to see how the site is used and make it better. No ads. <Link href="/privacy">Privacy</Link></p>
      <div className="consent-actions">
        <button type="button" className="consent-accept" onClick={() => choose("granted")}>Accept</button>
        <button type="button" className="consent-decline" onClick={() => choose("denied")}>No thanks</button>
      </div>
    </div>
  );
}
