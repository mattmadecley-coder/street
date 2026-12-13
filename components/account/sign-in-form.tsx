"use client";

import { accountChanged } from "@/components/use-synced-cart";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Email, then the 6-digit code from that email. No password to make up or forget. */
export function SignInForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [devCode, setDevCode] = useState("");

  async function send() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/account/request-code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      const data = (await response.json().catch(() => null)) as { error?: string; email?: string; devCode?: string } | null;
      if (!response.ok) return setError(data?.error ?? "We could not send a code. Try again.");
      if (data?.email) setEmail(data.email);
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
      const response = await fetch("/api/account/verify-code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, code }) });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) return setError(data?.error ?? "That code did not work.");
      accountChanged(); router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="co-done-card" onSubmit={(event) => { event.preventDefault(); void (step === "email" ? send() : verify()); }}>
      {step === "email" ? (
        <>
          <label className="co-field">
            <span>Email</span>
            <input type="email" autoComplete="email" inputMode="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required />
          </label>
          <button type="submit" className="co-small-button" disabled={busy || !email.includes("@")}>{busy ? "Sending…" : "Email me a code"}</button>
        </>
      ) : (
        <>
          <p className="co-muted">We sent a 6-digit code to {email}. It lasts 10 minutes.</p>
          {devCode ? <p className="co-test" role="note">Test mode: your code is {devCode}.</p> : null}
          <div className="co-code-row">
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} placeholder="123456" aria-label="6-digit code" />
            <button type="submit" className="co-small-button" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Sign in"}</button>
          </div>
          <button type="button" className="co-link-button" onClick={() => { setStep("email"); setCode(""); setError(""); }}>Use a different email</button>
        </>
      )}
      {error ? <p className="co-alert" role="alert">{error}</p> : null}
    </form>
  );
}

export function SignOutButton() {
  const router = useRouter();
  return (
    <button type="button" className="co-link-button" onClick={async () => { await fetch("/api/account/logout", { method: "POST" }); accountChanged(); router.refresh(); }}>
      Sign out
    </button>
  );
}
