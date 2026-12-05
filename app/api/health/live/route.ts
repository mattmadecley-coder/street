import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Lightweight process liveness probe for Coolify/container health checks. */
export function GET() {
  return NextResponse.json({ ok: true }, {
    headers: { "Cache-Control": "no-store" },
  });
}
