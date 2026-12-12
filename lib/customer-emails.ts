import { esc, sendEmail } from "@/lib/order-emails";

export { sendEmail };

/** The sign-in code email. Short, no links to click: the shopper types the code back on the site. */
export function renderCodeEmail(code: string, supportEmail: string): { subject: string; html: string; text: string } {
  const html = `<!doctype html><html><body style="margin:0;background:#f5f5f3;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#111"><div style="max-width:480px;margin:0 auto;padding:28px 18px"><div style="font-size:22px;font-weight:800;letter-spacing:.04em;margin-bottom:18px">STREET</div><div style="background:#fff;border:1px solid #e4e4e0;border-radius:10px;padding:22px"><h1 style="font-size:20px;margin:0 0 12px">Your sign-in code</h1><p style="margin:0 0 14px;color:#444">Enter this code on Street to sign in. It works for 10 minutes.</p><p style="font-size:34px;letter-spacing:.3em;font-weight:800;margin:10px 0 16px">${esc(code)}</p><p style="color:#777;font-size:13px;margin:0">Did not ask for this? You can ignore this email.${supportEmail ? ` Questions: ${esc(supportEmail)}.` : ""}</p></div></div></body></html>`;
  return { subject: `${code} is your Street sign-in code`, html, text: `Your Street sign-in code is ${code}. It works for 10 minutes.\nDid not ask for this? You can ignore this email.\n` };
}
