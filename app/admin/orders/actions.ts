"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { actorOf, requirePermission } from "@/lib/admin-guard";
import { recordAudit } from "@/lib/audit";
import { refundCapCents, type Permission } from "@/lib/admin-permissions";
import {
  brandOrderRefundCents, cancelBrandOrder, cancelPaidOrder, clearBrandOrderFlag, completeReturn, declineRequest, flagBrandOrder, markBrandOrderDelivered, markBrandOrderPlaced,
  orderRefundableCents, parseMoneyToCents, refundAmount, saveBrandTracking, saveInternalNote, sendDelayNote, type ActionResult,
} from "@/lib/admin-orders";

/** Only ever send the person back to an Orders page of ours. */
function safeReturn(raw: FormDataEntryValue | null): string {
  const value = typeof raw === "string" ? raw : "";
  return /^\/admin\/orders(\/[0-9a-f-]{36})?(\?[a-z0-9=&_%.\-]*)?$/i.test(value) ? value : "/admin/orders";
}

function finish(formData: FormData, result: ActionResult): never {
  const to = safeReturn(formData.get("return"));
  const [path, query = ""] = to.split("?");
  const params = new URLSearchParams(query);
  params.delete("notice");
  params.delete("error");
  params.set(result.ok ? "notice" : "error", result.message);
  revalidatePath("/admin/orders", "layout");
  redirect(`${path}?${params.toString()}`);
}

const text = (formData: FormData, key: string) => String(formData.get(key) ?? "");

/**
 * `refundCents` says how much money the action would send back, so a role with a refund limit
 * (Support) can be stopped before anything happens. Left out, it counts as unknown and a limited role is refused.
 */
async function run(permission: Permission, formData: FormData, action: string, summary: string, work: (actor: string) => Promise<ActionResult>, refundCents?: () => Promise<number | null>): Promise<never> {
  const principal = await requirePermission(permission);
  if (permission === "orders.refund") {
    const cap = refundCapCents(principal.role);
    if (cap !== null) {
      const cents = refundCents ? await refundCents() : null;
      if (cents === null || cents > cap) finish(formData, { ok: false, message: `Support can refund up to $${(cap / 100).toFixed(0)} at a time. Ask an admin to do this one.` });
    }
  }
  const actor = actorOf(principal);
  const result = await work(actor.label);
  await recordAudit(actor, {
    action: `order.${action}`,
    targetType: "order",
    targetId: text(formData, "orderId") || text(formData, "brandOrderId") || text(formData, "requestId") || undefined,
    summary: `${summary}${result.ok ? "" : " (did not go through)"}`,
    details: { result: result.message, brandOrderId: text(formData, "brandOrderId") || undefined, requestId: text(formData, "requestId") || undefined },
  });
  finish(formData, result);
}

export async function markPlacedAction(formData: FormData) {
  const paid = text(formData, "paid").trim();
  const cents = paid ? parseMoneyToCents(paid) : null;
  if (paid && cents === null) finish(formData, { ok: false, message: "Enter what you paid like 54.00, or leave it empty." });
  await run("orders.manage", formData, "placed", "Marked a brand order as bought", (actor) => markBrandOrderPlaced({ brandOrderId: text(formData, "brandOrderId"), brandOrderNumber: formData.get("brandOrderNumber"), actualCostCents: cents, actor }));
}

export async function saveTrackingAction(formData: FormData) {
  await run("orders.manage", formData, "tracking", "Saved tracking for a brand order", (actor) => saveBrandTracking({ brandOrderId: text(formData, "brandOrderId"), carrier: formData.get("carrier"), trackingNumber: formData.get("trackingNumber"), trackingUrl: formData.get("trackingUrl"), actor }));
}

export async function markDeliveredAction(formData: FormData) {
  await run("orders.manage", formData, "delivered", "Marked a brand order as delivered", (actor) => markBrandOrderDelivered({ brandOrderId: text(formData, "brandOrderId"), actor }));
}

export async function flagAction(formData: FormData) {
  await run("orders.manage", formData, "flagged", "Flagged a brand order", (actor) => flagBrandOrder({ brandOrderId: text(formData, "brandOrderId"), note: formData.get("note"), actor }));
}

export async function clearFlagAction(formData: FormData) {
  await run("orders.manage", formData, "flag_cleared", "Cleared a flag on a brand order", (actor) => clearBrandOrderFlag({ brandOrderId: text(formData, "brandOrderId"), actor }));
}

export async function sendDelayNoteAction(formData: FormData) {
  await run("orders.manage", formData, "delay_note", "Emailed the buyer about a delay", (actor) => sendDelayNote({ orderId: text(formData, "orderId"), message: formData.get("message"), actor }));
}

export async function saveNoteAction(formData: FormData) {
  await run("orders.manage", formData, "note", "Saved an internal note on an order", (actor) => saveInternalNote({ orderId: text(formData, "orderId"), note: formData.get("note"), actor }));
}

export async function cancelBrandOrderAction(formData: FormData) {
  await run("orders.refund", formData, "brand_cancelled", "Cancelled one brand's part of an order and refunded it", (actor) => cancelBrandOrder({ brandOrderId: text(formData, "brandOrderId"), reason: formData.get("reason"), actor }), () => brandOrderRefundCents(text(formData, "brandOrderId")));
}

export async function cancelOrderAction(formData: FormData) {
  await run("orders.refund", formData, "cancelled", "Cancelled an order and refunded it", (actor) => cancelPaidOrder({ orderId: text(formData, "orderId"), reason: formData.get("reason"), actor }), () => orderRefundableCents(text(formData, "orderId")));
}

export async function refundAction(formData: FormData) {
  const amount = parseMoneyToCents(text(formData, "amount"));
  await run("orders.refund", formData, "refunded", `Refunded ${amount === null ? "an order" : `$${(amount / 100).toFixed(2)}`}`, (actor) => refundAmount({ orderId: text(formData, "orderId"), amountCents: amount, reason: formData.get("reason"), actor }), async () => amount);
}

export async function declineRequestAction(formData: FormData) {
  await run("orders.refund", formData, "request_declined", "Declined a cancel or return request", (actor) => declineRequest({ requestId: text(formData, "requestId"), note: formData.get("note"), actor }), async () => 0);
}

export async function completeReturnAction(formData: FormData) {
  const amount = parseMoneyToCents(text(formData, "amount"));
  await run("orders.refund", formData, "return_completed", `Closed a return${amount === null ? "" : ` with a $${(amount / 100).toFixed(2)} refund`}`, (actor) => completeReturn({ requestId: text(formData, "requestId"), refundCents: amount, note: formData.get("note"), actor }), async () => amount);
}
