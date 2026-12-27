import { createSign } from "node:crypto";

const TOPIC = "all";
const RETRYABLE = new Set([429, 500, 503]);

export class FcmRejected extends Error {
  rejected = true;
}

/** Prépare un envoi FCM ; le jeton d'accès n'est demandé qu'au premier message. */
export function createSender(
  serviceAccount,
  { fetchImpl = fetch, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {},
) {
  let token = null;

  return async function send(message) {
    token ??= await getAccessToken(serviceAccount, fetchImpl);

    for (let attempt = 1; ; attempt += 1) {
      const response = await fetchImpl(
        `https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`,
        {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ message: buildMessage(message) }),
        },
      );

      if (response.ok) return;
      if (!RETRYABLE.has(response.status) || attempt >= 3) {
        throw new FcmRejected(`FCM ${response.status}: ${await response.text()}`);
      }
      await wait(2_000 * attempt);
    }
  };
}

export function buildMessage({ title, body, type, id, tag, ttl }) {
  return {
    topic: TOPIC,
    notification: { title, body },
    data: { type, id: String(id) },
    android: {
      priority: "high",
      ttl: `${Math.round(ttl / 1000)}s`,
      notification: {
        channel_id: "lfwto",
        icon: "ic_notification",
        color: "#1F8F4E",
        sound: "default",
        tag,
      },
    },
  };
}

async function getAccessToken(serviceAccount, fetchImpl) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(serviceAccount.private_key, "base64url");

  const response = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    }),
  });

  if (!response.ok) throw new FcmRejected(`OAuth ${response.status}: ${await response.text()}`);
  const data = await response.json();
  if (!data.access_token) throw new FcmRejected("Jeton OAuth absent");
  return data.access_token;
}
