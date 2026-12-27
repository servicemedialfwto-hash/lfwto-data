import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { fetchBuffer } from "./http.js";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const DOCS = {
  arbitrage: {
    id: "1NtCC56MEcglPr95LtM9__wHwDQM_mBxl",
    title: "Arbitrage",
  },
  dtw: {
    id: "1pkMEV6neLVoWQ3KIK82HGDQ0HFK3Qgy5",
    title: "DTW",
  },
  amendes: {
    id: "1Qjq6Aef7zG1cBfS2iuhxIxb5sBd8gB0_vI0dsCcCYa4",
    title: "Amendes des clubs",
  },
};

/**
 * Anciens documents Google, encore lus par la version 1.1.3st installée (Plus > Arbitrage).
 * @param refresh false : garde les pages déjà générées lorsqu'elles existent.
 */
export async function syncGoogleDocs({ refresh = true } = {}) {
  const manifests = {};

  for (const [key, doc] of Object.entries(DOCS)) {
    try {
      const existing = refresh ? null : await readManifest(key);
      if (existing) {
        manifests[key] = existing;
        continue;
      }
      manifests[key] = await syncDoc(key, doc);
      console.log(`Document ${key}: ${manifests[key].pageCount} pages`);
    } catch (error) {
      console.warn(`Document ${key} indisponible: ${error.message}`);
    }
  }

  return manifests;
}

async function readManifest(key) {
  const file = path.join(ROOT, "public", "data", key, "manifest.json");
  return fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);
}

async function syncDoc(key, doc) {
  const outDir = path.join(ROOT, "public", "data", key);
  const pagesDir = path.join(outDir, "pages");
  const pdfPath = path.join(ROOT, "cache", "docs", `${key}.pdf`);
  const pdfUrl = `https://docs.google.com/document/d/${doc.id}/export?format=pdf`;

  const pdf = await fetchBuffer(pdfUrl, { timeout: 120_000 });
  const hash = createHash("sha256").update(pdf).digest("hex");

  await fs.mkdir(pagesDir, { recursive: true });
  await fs.mkdir(path.dirname(pdfPath), { recursive: true });
  await fs.writeFile(pdfPath, pdf);

  for (const file of await fs.readdir(pagesDir)) {
    await fs.rm(path.join(pagesDir, file), { force: true });
  }

  await renderPages(pdfPath, pagesDir);

  const pages = (await fs.readdir(pagesDir))
    .filter((file) => file.endsWith(".png"))
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));

  if (pages.length === 0) {
    throw new Error("aucune page generee");
  }

  const manifest = {
    key,
    title: doc.title,
    generatedAt: new Date().toISOString(),
    hash,
    pageCount: pages.length,
    sourceUrl: `https://docs.google.com/document/d/${doc.id}/edit`,
    pages: pages.map((page) => `pages/${page}`),
  };

  await fs.writeFile(
    path.join(outDir, "manifest.json"),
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
