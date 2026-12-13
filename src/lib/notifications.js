import { createSign } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const STATE_PATH = path.join(ROOT, "cache", "notifications.json");
const TOPIC = "all";

export async function sendNotifications(bundle) {
  const raw = process.env.FCM_SERVICE_ACCOUNT;
  if (!raw) {
    console.log("FCM: aucun compte de service fourni, notifications ignorees");
    return;
  }

  let serviceAccount;
  try {
    serviceAccount = JSON.parse(raw);
  } catch (error) {
    console.warn(`FCM: compte de service invalide: ${error.message}`);
    return;
  }

  let state = { initialized: false, sent: {} };
  try {
    state = { ...state, ...JSON.parse(await fs.readFile(STATE_PATH, "utf8")) };
  } catch {
    // premier passage
  }

  const events = collectEvents(bundle);

  if (!state.initialized) {
    const now = new Date().toISOString();
    for (const event of events) state.sent[event.key] = now;
    state.initialized = true;
    await saveState(state);
    console.log(`FCM: initialisation, ${events.length} evenements marques sans envoi`);
    return;
  }

  const pending = events.filter((event) => !state.sent[event.key]);
  if (pending.length === 0) {
    console.log("FCM: aucun nouvel evenement");
    return;
  }

  const token = await getAccessToken(serviceAccount);
  let sent = 0;

  for (const event of pending.slice(0, 20)) {
    try {
      await sendOne(token, serviceAccount.project_id, event);
      state.sent[event.key] = new Date().toISOString();
      sent += 1;
    } catch (error) {
      console.warn(`FCM: echec ${event.key}: ${error.message}`);
    }
  }

  await saveState(state);
  console.log(`FCM: ${sent} notification(s) envoyee(s), ${pending.length - sent} en attente`);
}

export async function sendAdminNotification(title, body, id) {
  const raw = process.env.FCM_SERVICE_ACCOUNT;
  if (!raw) throw new Error("FCM_SERVICE_ACCOUNT absent");

  const serviceAccount = JSON.parse(raw);
  const token = await getAccessToken(serviceAccount);

  await sendOne(token, serviceAccount.project_id, {
    key: `admin:${id}`,
    title,
    body,
    type: "admin",
    id: String(id),
  });
}

export async function sendTestNotification(title, body, type = "article", id = "1252") {
  const raw = process.env.FCM_SERVICE_ACCOUNT;
  if (!raw) throw new Error("FCM_SERVICE_ACCOUNT absent");

  const serviceAccount = JSON.parse(raw);
  const token = await getAccessToken(serviceAccount);

  await sendOne(token, serviceAccount.project_id, {
    key: `test:${Date.now()}`,
    title,
    body,
    type,
    id,
  });

  console.log("FCM: notification de test envoyee");
}

function collectEvents(bundle) {
  const events = [];

  for (const article of bundle.articles ?? []) {
    if (!article.title) continue;
    events.push({
      key: `article:${article.id}`,
      title: truncate(article.title, 120),
      body: "Nouvelle actualité · LFWTO",
      type: "article",
      id: String(article.id),
    });
  }

  const live = bundle.youtube?.live;
  if (live?.videoId) {
    events.push({
      key: `live:${live.videoId}`,
      title: "LFWTO est en direct",
      body: truncate(live.title || "Direct officiel", 160),
      type: "live",
      id: live.videoId,
    });
  }

  for (const video of bundle.youtube?.videos ?? []) {
    if (!video.id || !video.title) continue;
    events.push({
      key: `video:${video.id}`,
      title: truncate(video.title, 120),
      body: "Nouvelle vidéo · LFWTO",
      type: "video",
      id: video.id,
    });
  }

  for (const match of bundle.matches ?? []) {
    if (!match.kickoff) continue;

    const home = match.home?.shortName ?? match.home?.name ?? "?";
    const away = match.away?.shortName ?? match.away?.name ?? "?";
    const details = [match.dateLabel, match.timeLabel, match.stadium].filter(Boolean);

    events.push({
      key: `match:${match.id}:${match.kickoff}`,
      title: "Nouvelle programmation",
      body: truncate(`${home} – ${away} · ${details.join(" · ")}`, 160),
      type: "match",
      id: String(match.id),
    });
  }

  return events;
}

function truncate(value, max) {
  const text = String(value ?? "").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

async function getAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const payload = {
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  };

  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode(header)}.${encode(payload)}`;
  const signature = createSign("RSA-SHA256")
    .update(unsigned)
    .sign(serviceAccount.private_key, "base64url");

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    }),
  });

  if (!response.ok) {
    throw new Error(`OAuth ${response.status}: ${await response.text()}`);
  }

  const data = await response.json();
  if (!data.access_token) throw new Error("Jeton OAuth absent");
  return data.access_token;
}

async function sendOne(token, projectId, event) {
  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        message: {
          topic: TOPIC,
          notification: { title: event.title, body: event.body },
          data: { type: event.type, id: event.id },
          android: {
            priority: "high",
            notification: {
              channel_id: "lfwto",
              icon: "ic_notification",
              color: "#1F8F4E",
              sound: "default",
            },
          },
        },
      }),
    },
  );

  if (!response.ok) {
    throw new Error(`FCM ${response.status}: ${await response.text()}`);
  }
}

async function saveState(state) {
  await fs.mkdir(path.dirname(STATE_PATH), { recursive: true });
  await fs.writeFile(STATE_PATH, JSON.stringify(state));
}
