import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sendReport } from "./lib/report.js";

const REPORT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../report.json");

/** Seules une collecte complète ou une panne laissent un bilan. */
const report = await fs.readFile(REPORT_PATH, "utf8").then(JSON.parse).catch(() => null);
if (!report) console.log("Aucun bilan pour cette collecte");
else if (await sendReport(report)) console.log(`Bilan remis: ${report.result}`);
