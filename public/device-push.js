const button = document.querySelector("#sender-push-enable");
const status = document.querySelector("#sender-push-status");

function decodeVapidKey(value) {
  const base64 = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(raw, char => char.charCodeAt(0));
}

async function enableDevicePush() {
  const token = localStorage.getItem("gps_device_token") || "";
  if (!token) throw new Error("Najpierw dołącz telefon do grupy.");
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    throw new Error("Ta przeglądarka nie obsługuje powiadomień.");
  }

  const configResponse = await fetch("/.netlify/functions/push-subscriptions", {
    headers: { Authorization: "Bearer " + token }, cache: "no-store"
  });
  const config = await configResponse.json();
  if (!configResponse.ok || !config.publicKey) throw new Error("Powiadomienia nie są skonfigurowane na serwerze.");

  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Nie udzielono zgody na powiadomienia.");

  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeVapidKey(config.publicKey)
    });
  }

  const saved = await fetch("/.netlify/functions/push-subscriptions", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ subscription })
  });
  const result = await saved.json().catch(() => ({}));
  if (!saved.ok) throw new Error(result.error || "Nie udało się zapisać powiadomień.");
  status.textContent = "Powiadomienia o spotkaniu są włączone na tym telefonie.";
  button.textContent = "Powiadomienia o spotkaniu włączone";
}

if (button && status) {
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "Włączam powiadomienia…";
    try {
      await enableDevicePush();
    } catch (error) {
      status.textContent = error.message || "Nie udało się włączyć powiadomień.";
    } finally {
      button.disabled = false;
    }
  });
  if (!localStorage.getItem("gps_device_token")) {
    button.hidden = true;
    status.hidden = true;
  }
}
