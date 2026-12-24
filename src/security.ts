// Browser protections added to every response.

const LOCAL = new Set(["localhost", "127.0.0.1"]);

/** Where to send a request that arrived without encryption, or null if it is fine. */
export function httpsRedirect(url: URL): string | null {
  if (url.protocol !== "http:" || LOCAL.has(url.hostname)) return null;
  const to = new URL(url); to.protocol = "https:";
  return to.href;
}

/** CSP hashes of the page's own inline scripts, so no other script can run. */
export async function scriptHashes(html: string): Promise<string[]> {
  const out: string[] = [];
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    const bytes = new TextEncoder().encode(m[1].replace(/\r\n?/g, "\n"));   // browsers normalise line ends before hashing
    out.push(`'sha256-${btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))))}'`);
  }
  return out;
}

export async function secure(res: Response): Promise<Response> {
  const h = new Headers(res.headers);
  h.set("strict-transport-security", "max-age=31536000");
  h.set("x-content-type-options", "nosniff");
  h.set("x-frame-options", "DENY");
  h.set("referrer-policy", "no-referrer");                 // email links carry a secret in the address
  h.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=()");
  let body: BodyInit | null = res.body;
  if (res.status === 200 && res.body && (h.get("content-type") || "").includes("text/html")) {
    const html = await res.text(); body = html;
    h.set("content-security-policy", [
      "default-src 'none'", `script-src ${(await scriptHashes(html)).join(" ") || "'none'"}`,
      "style-src 'unsafe-inline' https://fonts.googleapis.com", "font-src https://fonts.gstatic.com",
      "img-src 'self' data:", "connect-src 'self'", "manifest-src 'self'", "worker-src 'self'",
      "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'",
    ].join("; "));
  }
  return new Response(body, { status: res.status, statusText: res.statusText, headers: h });
}
