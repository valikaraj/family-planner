// Email through Brevo's free plan (300 emails/day).
import type { Person } from "./schedule.ts";

export interface MailEnv { BREVO_API_KEY?: string; SENDER_EMAIL?: string; DEV_PRINT_EMAILS?: string; }

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export async function sendMail(env: MailEnv, to: Pick<Person, "name" | "email">, subject: string, html: string, text: string) {
  if (env.DEV_PRINT_EMAILS === "1") { console.log(`DEV EMAIL to ${to.email}: ${subject} :: ${text.replace(/\s+/g, " ")}`); return; }  // local testing only (.dev.vars)
  if (!env.BREVO_API_KEY || !env.SENDER_EMAIL) throw new Error("Email is not set up yet (BREVO_API_KEY / SENDER_EMAIL).");
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: "Family Planner", email: env.SENDER_EMAIL },
      to: [{ email: to.email, name: to.name }],
      subject, htmlContent: html, textContent: text,
    }),
  });
  if (!r.ok) throw new Error(`Brevo ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

export function layout(title: string, bodyHtml: string, appUrl: string, unsubUrl?: string, button = "Open the planner") {
  return `<!doctype html><html><body style="margin:0;background:#fbf6f1;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#2d2a32">
<div style="max-width:520px;margin:0 auto;padding:24px 16px">
<div style="background:#fff;border-radius:18px;padding:24px;box-shadow:0 4px 18px rgba(0,0,0,.06)">
<div style="font-size:13px;color:#8a7f8f;letter-spacing:.04em;text-transform:uppercase">Family Planner</div>
<h1 style="font-size:22px;margin:6px 0 16px">${esc(title)}</h1>
${bodyHtml}
<p style="margin:22px 0 0"><a href="${appUrl}" style="background:#d4695d;color:#fff;text-decoration:none;padding:10px 18px;border-radius:99px;font-weight:600;display:inline-block">${esc(button)}</a></p>
</div><p style="font-size:12px;color:#a59aa8;text-align:center;margin-top:14px">You get this because someone added you to their Family Planner.${unsubUrl ? ` <a href="${unsubUrl}" style="color:#a59aa8">Stop these emails</a>.` : ""}</p></div></body></html>`;
}

export const row = (time: string, title: string, sub: string) =>
  `<div style="display:flex;gap:12px;padding:10px 0;border-top:1px solid #f0e8e2"><div style="min-width:72px;font-weight:700;color:#d4695d">${esc(time)}</div><div><div style="font-weight:600">${esc(title)}</div>${sub ? `<div style="font-size:13px;color:#8a7f8f">${esc(sub)}</div>` : ""}</div></div>`;

export { esc };
