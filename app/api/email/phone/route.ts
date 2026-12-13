import { supabaseRest } from "@/lib/supabase-rest";
import { clean, clientIp, getLivePopupConfig, normalizePhone, rateLimited } from "@/lib/email-marketing";
import { smsConsentText } from "@/lib/email-popup-config";

export const dynamic = "force-dynamic";

// Step 2 of the popup: attaches a phone number to the contact created in step 1.
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "Bad request" }, { status: 400 });
  }
  if (rateLimited(`phone:${clientIp(request)}`)) return Response.json({ ok: false, error: "Too many tries. Wait a minute." }, { status: 429 });

  if (!body || typeof body !== "object") return Response.json({ ok: false, error: "Bad request" }, { status: 400 });
  const token = clean(body.token, 60);
  if (!token || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(token)) return Response.json({ ok: false, error: "Missing signup. Start again." }, { status: 400 });
  const phone = normalizePhone(body.phone);
  if (!phone) return Response.json({ ok: false, error: "Enter a valid phone number." }, { status: 400 });

  try {
    const shown = smsConsentText((await getLivePopupConfig()).smsFineprint);
    if (body.consentText !== shown) {
      return Response.json({ ok: false, error: "The signup wording changed. Refresh the page and try again." }, { status: 409 });
    }
    const saved = await supabaseRest<boolean>("rpc/record_popup_sms_consent", {
      method: "POST",
      body: { p_token: token, p_phone: phone, p_meta: {
        sms_consent_text: shown,
        sms_consent_page: clean(body.page, 200),
        sms_consent_ip: clientIp(request),
        sms_consent_user_agent: clean(request.headers.get("user-agent"), 300),
      } },
    });
    if (!saved) return Response.json({ ok: false, error: "Signup not found." }, { status: 404 });
    return Response.json({ ok: true });
  } catch {
    console.error("Phone consent could not be saved.");
    return Response.json({ ok: false, error: "Something went wrong. Try again." }, { status: 500 });
  }
}
