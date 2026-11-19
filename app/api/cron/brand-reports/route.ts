import { NextRequest, NextResponse } from "next/server";
import { runMonthlyBrandReports } from "@/lib/brand-report";
import { hasCronSecretAccess } from "@/lib/cron-auth";

export const maxDuration = 60;

/**
 * Weekly (Mondays ≈9 AM Eastern, via GitHub Actions): builds last week's (Monday to Sunday) brand
 * report emails. Drafts wait in /admin/reports unless BRAND_REPORTS_AUTO_SEND=1. Brands whose address
 * bounced are skipped. Optional ?date=YYYY-MM-DD (the Sunday the week ends on) to (re)build a specific week.
 */
export async function GET(request: NextRequest) {
  if (!hasCronSecretAccess(request.headers.get("authorization"))) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const date = request.nextUrl.searchParams.get("date") ?? undefined;
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ ok: false, error: "date must be YYYY-MM-DD" }, { status: 400 });
  }
  try {
    const result = await runMonthlyBrandReports(date);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("Street brand reports failed", error);
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "failed" }, { status: 500 });
  }
}
