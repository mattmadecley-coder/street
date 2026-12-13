"use client";

import { accountChanged } from "@/components/use-synced-cart";

import Link from "next/link";
import { useState } from "react";

/** Shown after an order: one tap to email a code, one box to type it, done. No password to invent. */
export function AccountPrompt({ email, orderNumber, token }: { email: string; orderNumber: string; token: string }) {
  const [step, setStep] = useState<"offer" | "code" | "done">("offer");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [devCode, setDevCode] = useState("");

  async function send() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/request-code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, order: orderNumber, token }) });
      const data = (await response.json().catch(() => null)) as { error?: string; devCode?: string } | null;
      if (!response.ok) return setError(data?.error ?? "We could not send a code. Try again.");
      setDevCode(data?.devCode ?? "");
      setStep("code");
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/verify-code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, code: code.trim() }) });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) return setError(data?.error ?? "That code did not work.");
      accountChanged();
      setStep("done");
    } finally {
      setBusy(false);
    }
  }

  if (step === "done") {
    return (
      <div className="co-done-card" role="status">
        <h2>You&apos;re signed in</h2>
        <p className="co-muted">Your orders are saved to {email}. <Link href="/account">See your orders</Link></p>
      </div>
    );
  }

  return (
    <div className="co-done-card">
      <h2>Save your details for next time</h2>
      {step === "offer" ? (
        <>
          <p className="co-muted">Track this order and check out faster. We email you a 6-digit code, so there is no password to remember.</p>
          <button type="button" className="co-small-button" onClick={() => void send()} disabled={busy}>{busy ? "Sending…" : "Email me a code"}</button>
        </>
      ) : (
        <>
          <p className="co-muted">We sent a code to {email}. It lasts 10 minutes.</p>
          {devCode ? <p className="co-test" role="note">Test mode: your code is {devCode}.</p> : null}
          <div className="co-code-row">
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} placeholder="123456" aria-label="6-digit code" />
            <button type="button" className="co-small-button" onClick={() => void verify()} disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Confirm"}</button>
          </div>
        </>
      )}
      {error ? <p className="co-alert" role="alert">{error}</p> : null}
    </div>
  );
}
