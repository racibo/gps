const controls = [
  { button: document.querySelector("#sender-push-enable"), status: document.querySelector("#sender-push-status") },
  { button: document.querySelector("#owntracks-push-enable"), status: document.querySelector("#owntracks-push-status") },
  { button: document.querySelector("#profile-push-enable"), status: document.querySelector("#profile-push-status") }
].filter(item => item.button && item.status);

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

  let permission = Notification.permission;
  if (permission === "default") permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error(permission === "denied" ? "Powiadomienia są zablokowane w ustawieniach przeglądarki." : "Nie udzielono zgody na powiadomienia.");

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
  return "Powiadomienia o spotkaniu są włączone na tym telefonie.";
}

async function restoreDevicePushStatus(button, status) {
  if (!("Notification" in window)) return;
  if (Notification.permission === "denied") {
    status.textContent = "Powiadomienia są zablokowane w ustawieniach przeglądarki.";
    return;
  }
  if (Notification.permission !== "granted") {
    status.textContent = "Możesz włączyć powiadomienia o spotkaniu na tym telefonie.";
    return;
  }
  try {
    const token = localStorage.getItem("gps_device_token") || "";
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      status.textContent = "Zgoda jest już udzielona. Dokończ konfigurację powiadomień.";
      button.textContent = "Dokończ konfigurację";
      return;
    }
    const response = await fetch("/.netlify/functions/push-subscriptions", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ subscription })
    });
    if (!response.ok) throw new Error("Nie udało się potwierdzić zapisanej subskrypcji.");
    status.textContent = "Powiadomienia o spotkaniu są już włączone na tym telefonie.";
    button.textContent = "Powiadomienia o spotkaniu włączone";
  } catch (error) {
    status.textContent = error.message || "Nie udało się sprawdzić powiadomień.";
  }
}

for (const { button, status } of controls) {
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "Włączam powiadomienia…";
    try {
      status.textContent = await enableDevicePush();
      button.textContent = "Powiadomienia o spotkaniu włączone";
    } catch (error) {
      status.textContent = error.message || "Nie udało się włączyć powiadomień.";
    } finally {
      button.disabled = false;
    }
  });
  restoreDevicePushStatus(button, status);
}
