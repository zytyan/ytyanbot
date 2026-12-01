import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL(".", import.meta.url));
const out = fileURLToPath(new URL("../src/assets/admin/", import.meta.url));
await mkdir(out, { recursive: true });
await build({
  absWorkingDir: web,
  entryPoints: { app: "app.jsx" },
  outdir: out,
  bundle: true,
  loader: { ".webp": "file" },
  assetNames: "[name]",
  minify: true,
  jsx: "automatic",
  target: ["es2020", "safari15"],
  define: { "process.env.NODE_ENV": '"production"' },
  legalComments: "eof",
  logLevel: "info",
});
await copyFile(
  new URL("index.html", import.meta.url),
  new URL("../src/assets/admin/index.html", import.meta.url),
);
