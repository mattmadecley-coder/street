import { NextResponse } from "next/server";
import { CUSTOMER_COOKIE } from "@/lib/customer-auth";
import { endSession } from "@/lib/customer-session";

export const dynamic = "force-dynamic";

export async function POST() {
  await endSession();
  const response = NextResponse.json({ ok: true });
  response.cookies.set(CUSTOMER_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  return response;
}
