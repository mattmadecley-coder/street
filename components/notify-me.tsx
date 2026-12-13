"use client";

import { useState } from "react";

/** Sold-out box: leave an email and get one message when it is back. */
export function NotifyMe({ productId, variantId, label }: { productId: string; variantId?: string; label?: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setState("busy");
    setError("");
    try {
      const honeypot = (document.querySelector('input[name="website"]') as HTMLInputElement | null)?.value;
      const response = await fetch("/api/notify-me", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productId, variantId: variantId ?? "", email, website: honeypot }),
      });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !data?.ok) throw new Error(data?.error ?? "Something went wrong. Please try again.");
      setState("done");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Something went wrong. Please try again.");
      setState("idle");
    }
  }

  if (state === "done") return <p className="notify-me notify-me-done" role="status">Got it. We will email you once{label ? ` ${label} is` : " it is"} back.</p>;
  return (
    <form className="notify-me" onSubmit={submit}>
      <label htmlFor="notify-email">Email me when it is back{label ? ` (${label})` : ""}</label>
      <div className="notify-me-row">
        <input id="notify-email" type="email" inputMode="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
        <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: "absolute", left: -9999, width: 1, height: 1, opacity: 0 }} />
        <button type="submit" disabled={state === "busy"}>{state === "busy" ? "Saving" : "Notify me"}</button>
      </div>
      {error ? <p className="notify-me-error" role="alert">{error}</p> : null}
    </form>
  );
}