import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createSender } from "./lib/fcm.js";
import { claim, deliver, loadState } from "./lib/notifications.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STATE_PATH = path.join(ROOT, "cache", "notifications.json");
const BUNDLE_PATH = path.join(ROOT, "public", "data", "bundle.json");

const command = process.argv[2];
const runId = process.env.RUN_ID;
if (!runId) throw new Error("RUN_ID absent");

const bundle = JSON.parse(await fs.readFile(BUNDLE_PATH, "utf8"));
const raw = await fs.readFile(STATE_PATH, "utf8").then(JSON.parse).catch(() => null);
const state = loadState(raw, bundle, Date.now());

if (command === "claim") {
  const claimed = claim(bundle, state, { now: Date.now(), runId });
  await save();
  console.log(`Notifications: ${claimed} réservée(s)`);
  if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `claimed=${claimed}\n`);
} else if (command === "send") {
  const serviceAccount = JSON.parse(process.env.FCM_SERVICE_ACCOUNT ?? "null");
  if (!serviceAccount) throw new Error("Secret FCM_SERVICE_ACCOUNT absent");
  const result = await deliver(state, { now: () => Date.now(), runId, send: createSender(serviceAccount) });
  await save();
  console.log(`Notifications: ${result.sent} envoyée(s), ${result.released} à réessayer`);
} else {
  throw new Error("Usage: node src/notify.js claim|send");
}

async function save() {
  await fs.mkdir(path.dirname(STATE_PATH), { recursive: true });
  await fs.writeFile(STATE_PATH, `${JSON.stringify(state, null, 1)}\n`);
}
