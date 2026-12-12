"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Kind = "cancel" | "return";

/** Cancel or return buttons. The server already decided which are allowed; this just asks and shows the answer. */
export function OrderActions({ orderNumber, token, canCancel, canReturn, returnDays }: { orderNumber: string; token: string; canCancel: boolean; canReturn: boolean; returnDays: number }) {
  const router = useRouter();
  const [open, setOpen] = useState<Kind | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  if (!canCancel && !canReturn) return null;

  async function submit(kind: Kind) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/orders/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ order: orderNumber, token, kind, reason }) });
      const data = (await response.json().catch(() => null)) as { error?: string; message?: string } | null;
      if (!response.ok) return setError(data?.error ?? "Something went wrong. Please try again.");
      setMessage(data?.message ?? "Done.");
      setOpen(null);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  if (message) return <p className="co-test" role="status">{message}</p>;

  return (
    <div className="co-done-card">
      <h2>Need to change something?</h2>
      {open ? (
        <>
          <p className="co-muted">
            {open === "cancel"
              ? "If we have not ordered it from the brand yet, you are refunded right away. Otherwise we ask the brand to cancel and email you."
              : `Unused items can be returned within ${returnDays} days. You cover return shipping. We email you the next steps.`}
          </p>
          <label className="co-field">
            <span className="co-sr">Reason (optional)</span>
            <textarea rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason (optional)" />
          </label>
          {error ? <p className="co-alert" role="alert">{error}</p> : null}
          <div className="co-code-row">
            <button type="button" className="co-small-button" disabled={busy} onClick={() => void submit(open)}>{busy ? "Sending…" : open === "cancel" ? "Cancel this order" : "Request a return"}</button>
            <button type="button" className="co-link-button" disabled={busy} onClick={() => setOpen(null)}>Never mind</button>
          </div>
        </>
      ) : (
        <div className="co-code-row">
          {canCancel ? <button type="button" className="co-small-button" onClick={() => setOpen("cancel")}>Cancel order</button> : null}
          {canReturn ? <button type="button" className="co-small-button" onClick={() => setOpen("return")}>Return items</button> : null}
        </div>
      )}
    </div>
  );
}
