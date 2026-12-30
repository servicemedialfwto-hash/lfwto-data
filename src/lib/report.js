const SERVER_URL = "https://lfwto-api.lfwto-api.workers.dev";
const AUDIENCE = "lfwto-api";

/**
 * Remet au serveur LFWTO le bilan d'une récupération : ADMIN l'affiche, le public ne le voit jamais.
 * GitHub signe l'identité de ce dépôt pour quelques minutes : il n'y a aucune clé à garder.
 */
export async function sendReport(report, { env = process.env, send = fetch } = {}) {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: token } = env;
  if (!url || !token) {
    console.log("Bilan non remis: hors de GitHub");
    return false;
  }
  const signed = await send(`${url}&audience=${AUDIENCE}`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
  if (!signed.ok) throw new Error(`Identite GitHub refusee: ${signed.status}`);
  const { value } = await signed.json();

  const response = await send(`${SERVER_URL}/collector/v1/official`, {
    method: "POST",
    headers: { authorization: `Bearer ${value}`, "content-type": "application/json", "user-agent": "lfwto-data" },
    body: JSON.stringify(report),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Bilan refuse par le serveur: ${response.status} ${await response.text()}`);
  return true;
}
