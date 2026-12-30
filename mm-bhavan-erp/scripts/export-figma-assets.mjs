// Exports logo, illustrations, icons and photos from the Figma file into public/.
// Usage (PowerShell):
//   $env:FIGMA_TOKEN = "<personal access token with File content: Read>"
//   node scripts/export-figma-assets.mjs --list     # shows what it found, writes nothing
//   node scripts/export-figma-assets.mjs            # downloads
// The token stays in your terminal. It is never written to a file.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const KEY = process.env.FIGMA_FILE ?? "zv6aGX67fEesIC3wzSxdcM";
const TOKEN = process.env.FIGMA_TOKEN;
const LIST = process.argv.includes("--list");
if (!TOKEN) { console.error("Set $env:FIGMA_TOKEN first."); process.exit(1); }
const H = { "X-Figma-Token": TOKEN };
const api = async (u) => { const r = await fetch("https://api.figma.com" + u, { headers: H }); if (!r.ok) throw new Error(`${r.status} ${u} ${await r.text()}`); return r.json(); };

const file = await api(`/v1/files/${KEY}?depth=1`);
const found = [];
const walk = (n, depth, trail) => {
  const name = n.name ?? "";
  const kind = /logo|mm-bhavan/i.test(name) ? "brand"
    : /^c_|photo|interior/i.test(name) ? "images"
    : /illustr|host|captain|waiter|chef|cashier|store|character|empty|error/i.test(name) ? "illustrations"
    : /^icon|\/icon|icons?\b/i.test(name) ? "icons" : null;
  if (kind && ["FRAME", "COMPONENT", "COMPONENT_SET", "GROUP", "INSTANCE", "VECTOR", "BOOLEAN_OPERATION", "RECTANGLE"].includes(n.type)) found.push({ id: n.id, name, kind, type: n.type });
  if (depth > 0 && n.children) for (const c of n.children) walk(c, depth - 1, trail + "/" + name);
};
for (const page of file.document.children) {
  const sub = await api(`/v1/files/${KEY}/nodes?ids=${encodeURIComponent(page.id)}&depth=4`);
  const root = sub.nodes[page.id].document;
  for (const c of root.children ?? []) walk(c, 3, page.name);
}
const uniq = [...new Map(found.map((f) => [f.id, f])).values()];
console.log(`Found ${uniq.length} assets`);
for (const f of uniq) console.log(`${f.kind.padEnd(14)} ${f.id.padEnd(12)} ${f.type.padEnd(16)} ${f.name}`);
if (LIST) process.exit(0);

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
for (const kind of ["brand", "illustrations", "icons", "images"]) {
  const items = uniq.filter((f) => f.kind === kind);
  const fmt = kind === "images" ? "jpg" : "svg";
  for (let i = 0; i < items.length; i += 40) {
    const chunk = items.slice(i, i + 40);
    const r = await api(`/v1/images/${KEY}?ids=${chunk.map((c) => c.id).join(",")}&format=${fmt}${fmt === "jpg" ? "&scale=2" : ""}`);
    for (const c of chunk) {
      const url = r.images[c.id]; if (!url) { console.warn("no render for", c.name); continue; }
      const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
      const dir = path.join("public", kind === "brand" ? "brand" : kind);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, `${slug(c.name)}.${fmt}`), buf);
      console.log("saved", path.join(dir, `${slug(c.name)}.${fmt}`));
    }
  }
}
