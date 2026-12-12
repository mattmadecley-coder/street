"use client";

import { useState } from "react";

export function ContactForm({ supportEmail }: { supportEmail: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setState("sending");
    setError("");
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(form.entries())),
      });
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        setError(data?.error ?? `Something went wrong. Please email ${supportEmail}.`);
        return setState("idle");
      }
      setState("sent");
    } catch {
      setError(`Something went wrong. Please email ${supportEmail}.`);
      setState("idle");
    }
  }

  if (state === "sent") return <p className="info-notice" data-tone="good" role="status">Thanks. We got your message and will reply by email.</p>;

  return (
    <form className="info-form" onSubmit={submit}>
      <label>
        Name
        <input name="name" autoComplete="name" maxLength={120} />
      </label>
      <label>
        Email
        <input name="email" type="email" inputMode="email" autoComplete="email" required maxLength={200} />
      </label>
      <label>
        Order number (if it is about an order)
        <input name="order" placeholder="ST-10001" maxLength={40} autoCapitalize="characters" />
      </label>
      <label>
        Message
        <textarea name="message" required minLength={5} maxLength={4000} />
      </label>
      <div className="info-hp" aria-hidden="true">
        <label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
      </div>
      {error ? <p className="info-notice" data-tone="bad" role="alert">{error}</p> : null}
      <button type="submit" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Send message"}</button>
    </form>
  );
}
