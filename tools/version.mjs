// Puts a version, taken from what is in the file, on every link in site/index.html. A file that
// changes gets a new address, so returning players never run old code from their browser's cache.
// Usage: node tools/version.mjs, after any change under site/ and before uploading.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const site = new URL("../site/", import.meta.url);

/** The page with every version brought up to date. */
export function versioned(page) {
  const link = (file) => `${file}?v=${createHash("sha256").update(readFileSync(new URL(file, site))).digest("hex").slice(0, 8)}`;
  // The import map covers what the scripts load themselves.
  const imports = Object.fromEntries(readdirSync(site).filter((file) => /\.(js|wasm)$/.test(file)).sort().map((file) => [`./${file}`, `./${link(file)}`]));
  return page
    .replace(/(<script type="importmap">).*?(<\/script>)/s, (_, open, close) => open + JSON.stringify({ imports }) + close)
    .replace(/((?:src|href)=")([\w-]+\.(?:js|css|webp))(?:\?v=\w+)?"/g, (_, open, file) => `${open}${link(file)}"`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = new URL("index.html", site);
  writeFileSync(file, versioned(readFileSync(file, "utf8")));
}
