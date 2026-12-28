import { readFileSync, writeFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// Everything goes into one index.html: the app then opens offline from a single saved page.
// The server allows only scripts written as a plain <script>, by their hash, so the bundle
// is made into one of those and moved below the elements it needs.
const plainScript = {
  name: "plain-script",
  closeBundle() {
    const file = new URL("./dist/index.html", import.meta.url);
    let html = readFileSync(file, "utf8"), code = "";
    html = html.replace(/<script type="module"[^>]*>([\s\S]*?)<\/script>/, (_, c) => { code = c; return ""; });
    if (!code || !html.includes("</body>")) throw new Error("The app's script was not found in the built page.");
    writeFileSync(file, html.replace("</body>", () => `<script>${code}</script>\n</body>`));
  },
};

export default defineConfig({
  plugins: [react(), viteSingleFile(), plainScript],
  build: { rollupOptions: { output: { format: "iife" } } },
  server: { fs: { allow: [".."] }, proxy: { "/api": "http://127.0.0.1:8787" } },   // `npm run dev` in the main folder
});
