import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sendAdminNotification } from "./lib/notifications.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REQUESTS_DIR = path.join(ROOT, "content", "notification-requests");
const HISTORY_PATH = path.join(ROOT, "content", "notifications-history.json");

async function main() {
  let files = [];

  try {
    files = await fs.readdir(REQUESTS_DIR);
  } catch {
    files = [];
  }

  let history = { updatedAt: new Date().toISOString(), notifications: [] };

  try {
    history = JSON.parse(await fs.readFile(HISTORY_PATH, "utf8"));
    if (!Array.isArray(history.notifications)) history.notifications = [];
  } catch {
    // historique absent
  }

  let sent = 0;
  let failed = 0;

  for (const file of files.filter((name) => name.endsWith(".json"))) {
    const requestPath = path.join(REQUESTS_DIR, file);
    let request;

    try {
      request = JSON.parse(await fs.readFile(requestPath, "utf8"));
    } catch {
      continue;
    }

    if (request.status !== "pending") continue;

    const id = request.id ?? file.replace(/\.json$/, "");

    try {
      await sendAdminNotification(request.title, request.body, id);
      request.status = "sent";
      request.sentAt = new Date().toISOString();
      delete request.error;
      sent += 1;
    } catch (error) {
      request.status = "failed";
      request.error = error.message;
      failed += 1;
    }

    await fs.writeFile(requestPath, `${JSON.stringify(request, null, 2)}\n`);

    history.notifications.unshift({
      id,
      title: request.title,
      body: request.body,
      status: request.status,
      sentAt: request.sentAt ?? null,
      error: request.error ?? null,
      at: new Date().toISOString(),
    });
  }

  history.updatedAt = new Date().toISOString();
  history.notifications = history.notifications.slice(0, 200);

  await fs.writeFile(HISTORY_PATH, `${JSON.stringify(history, null, 2)}\n`);

  console.log(`Notifications: ${sent} envoyees, ${failed} echecs`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
