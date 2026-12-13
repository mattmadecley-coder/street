import { NextResponse } from "next/server";
import { consentRequiredFor } from "@/lib/consent";

export const dynamic = "force-dynamic";

/** Tells the browser whether this visitor has to be asked before being measured. Never cached. */
export function GET(request: Request) {
  const country = request.headers.get("cf-ipcountry") ?? request.headers.get("x-vercel-ip-country");
  return NextResponse.json({ required: consentRequiredFor(country) }, { headers: { "Cache-Control": "private, no-store" } });
}
