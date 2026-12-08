import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { fetchBuffer } from "./http.js";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const DOC_ID = "1NtCC56MEcglPr95LtM9__wHwDQM_mBxl";
const PDF_URL = `https://docs.google.com/document/d/${DOC_ID}/export?format=pdf`;

const OUT_DIR = path.join(ROOT, "public", "data", "arbitrage");
const PAGES_DIR = path.join(OUT_DIR, "pages");
const PDF_PATH = path.join(ROOT, "cache", "arbitrage.pdf");

export async function syncArbitrage() {
  const pdf = await fetchBuffer(PDF_URL, { timeout: 120_000 });
  const hash = createHash("sha256").update(pdf).digest("hex");

  await fs.mkdir(PAGES_DIR, { recursive: true });
  await fs.mkdir(path.dirname(PDF_PATH), { recursive: true });
  await fs.writeFile(PDF_PATH, pdf);

  for (const file of await fs.readdir(PAGES_DIR)) {
    await fs.rm(path.join(PAGES_DIR, file), { force: true });
  }

  await renderPages(PDF_PATH, PAGES_DIR);

  const pages = (await fs.readdir(PAGES_DIR))
    .filter((file) => file.endsWith(".png"))
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));

  if (pages.length === 0) {
    throw new Error("Aucune page d'arbitrage generee");
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    hash,
    pageCount: pages.length,
    sourceUrl: `https://docs.google.com/document/d/${DOC_ID}/edit`,
    pages: pages.map((page) => `pages/${page}`),
  };

  await fs.writeFile(
    path.join(OUT_DIR, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );

  return manifest;
}

async function renderPages(pdfPath, outDir) {
  try {
    await execFileAsync("pdftoppm", [
      "-png",
      "-r",
      "150",
      pdfPath,
      path.join(outDir, "page"),
    ]);
    return;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const python = process.platform === "win32" ? "python" : "python3";
  const script = [
    "import sys, pymupdf",
    "doc = pymupdf.open(sys.argv[1])",
    "for i, page in enumerate(doc):",
    "    pix = page.get_pixmap(dpi=150)",
    '    pix.save(sys.argv[2] + "/page-" + str(i + 1) + ".png")',
  ].join("\n");

  await execFileAsync(python, ["-c", script, pdfPath, outDir]);
}
