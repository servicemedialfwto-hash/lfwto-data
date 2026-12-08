import { sendTestNotification } from "./lib/notifications.js";

const title = process.argv[2] ?? "LFWTO";
const body = process.argv[3] ?? "Notification de test";

await sendTestNotification(title, body);
