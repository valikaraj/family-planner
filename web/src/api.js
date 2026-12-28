import { DEMO, demoApi } from "./demo.js";

let loggedOut = () => {};
export const onLoggedOut = f => { loggedOut = f; };

export async function api(path, body, method) {
  if (DEMO) return demoApi(path, body);
  const r = await fetch(path, {
    method: method || (body ? "POST" : "GET"),
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.error === "login" && !path.startsWith("/api/family/")) { loggedOut(); throw new Error("login"); }
  if (!r.ok) throw new Error(j.error || "Something went wrong");
  return j;
}
