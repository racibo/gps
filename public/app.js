const login = document.querySelector("#login");
const app = document.querySelector("#app");
const form = document.querySelector("#login-form");
const tokenInput = document.querySelector("#token");
const loginError = document.querySelector("#login-error");
const statusEl = document.querySelector("#status");
const updatedEl = document.querySelector("#updated");
const peopleEl = document.querySelector("#people");
const proximityStatus = document.querySelector("#proximity-status");
const proximityButton = document.querySelector("#proximity-enable");
const proximityRadius = document.querySelector("#proximity-radius");
const ignoreDevice = document.querySelector("#ignore-device");

let token = sessionStorage.getItem("gps_viewer_token") || "";
let map;
let markers = new Map();
let pollHandle;
let geoWatchId = null;
let myPosition = null;
let latestLocations = [];
let proximityEnabled = localStorage.getItem("gps_proximity_enabled") === "true";
let alertedDevices = new Set();
let serviceWorkerRegistration = null;

const savedRadius = Number(localStorage.getItem("gps_proximity_radius"));
const savedIgnore = localStorage.getItem("gps_proximity_ignore") || "";
proximityRadius.value = [250, 500, 1000, 2000, 5000].includes(savedRadius) ? String(savedRadius) : "1000";

function showLogin(message = "") {
  clearInterval(pollHandle);
  stopGeolocation();
  app.hidden = true;
  login.hidden = false;
  loginError.textContent = message;
  tokenInput.value = "";
}

function showApp() {
  login.hidden = true;
  app.hidden = false;
  if (!map) {
    map = L.map("map").setView([54.35, 18.65], 10);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
  }
  setTimeout(() => map.invalidateSize(), 100);
}

function formatDate(value) {
  if (!value) return "brak daty";
  return new Intl.DateTimeFormat("pl-PL", { dateStyle: "short", timeStyle: "medium" }).format(new Date(value));
}

function distanceMeters(a, b) {
  const rad = (degrees) => degrees * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const lat1 = rad(a.lat);
  const lat2 = rad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function deviceKey(item) {
  return `${item.device}:${item.trackerId}`;
}

function deviceLabel(item) {
  return `${item.device} · ${item.trackerId}`;
}

function updateIgnoreOptions(locations) {
  const previous = ignoreDevice.dataset.initialized === "true"
    ? (ignoreDevice.value || localStorage.getItem("gps_proximity_ignore") || "")
    : savedIgnore;
  ignoreDevice.dataset.initialized = "true";
  ignoreDevice.replaceChildren();
  const defaultOption = document.createElement("option");
  defaultOption.value = "";
  defaultOption.textContent = "Nie pomijaj żadnego";
  ignoreDevice.append(defaultOption);

  const devices = [...new Map(locations.map((item) => [deviceKey(item), item])).values()];
  for (const item of devices) {
    const option = document.createElement("option");
    option.value = deviceKey(item);
    option.textContent = deviceLabel(item);
    ignoreDevice.append(option);
  }
  ignoreDevice.value = devices.some((item) => deviceKey(item) === previous) ? previous : "";
}

function updateProximityStatus(message) {
  if (message) {
    proximityStatus.textContent = message;
    return;
  }
  if (!proximityEnabled) {
    proximityStatus.textContent = "Alerty są wyłączone.";
  } else if (!("geolocation" in navigator)) {
    proximityStatus.textContent = "Ta przeglądarka nie udostępnia lokalizacji.";
  } else if (!myPosition) {
    proximityStatus.textContent = "Oczekiwanie na pozycję Twojego telefonu…";
  } else {
    proximityStatus.textContent = "Alerty aktywne. Sprawdzam bliskość urządzeń.";
  }
}

function notifyNearby(item, distance) {
  const title = "Ktoś jest w pobliżu";
  const body = `${deviceLabel(item)} znajduje się około ${Math.round(distance)} m od Ciebie.`;

  if ("Notification" in window && Notification.permission === "granted") {
    if (serviceWorkerRegistration?.showNotification) {
      serviceWorkerRegistration.showNotification(title, {
        body,
        icon: "/icon.svg",
        tag: `nearby-${deviceKey(item)}-${Date.now()}`,
        renotify: false
      }).catch(() => {});
    } else {
      try { new Notification(title, { body, icon: "/icon.svg", tag: `nearby-${deviceKey(item)}` }); } catch {}
    }
  }

  proximityStatus.textContent = `${title}: ${deviceLabel(item)} — około ${Math.round(distance)} m.`;
}

function evaluateProximity(locations = latestLocations) {
  if (!proximityEnabled || !myPosition) return;

  const radius = Number(proximityRadius.value);
  const ignored = ignoreDevice.value;
  const now = Date.now();
  const currentlyInside = new Set();

  for (const item of locations) {
    const key = deviceKey(item);
    if (key === ignored) continue;
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) continue;
    if (!item.receivedAt || now - item.receivedAt > 10 * 60 * 1000) continue;

    const distance = distanceMeters(myPosition, { lat: item.lat, lon: item.lon });
    if (distance <= radius) {
      currentlyInside.add(key);
      if (!alertedDevices.has(key)) {
        alertedDevices.add(key);
        notifyNearby(item, distance);
      }
    } else if (distance > radius * 1.2) {
      alertedDevices.delete(key);
    }
  }

  for (const key of alertedDevices) {
    if (!currentlyInside.has(key) && !locations.some((item) => deviceKey(item) === key)) {
      alertedDevices.delete(key);
    }
  }
}

function startGeolocation() {
  if (!("geolocation" in navigator)) {
    updateProximityStatus("Lokalizacja nie jest obsługiwana przez tę przeglądarkę.");
    return;
  }
  if (geoWatchId !== null) return;

  geoWatchId = navigator.geolocation.watchPosition(
    (position) => {
      myPosition = {
        lat: position.coords.latitude,
        lon: position.coords.longitude,
        accuracy: position.coords.accuracy
      };
      updateProximityStatus();
      evaluateProximity();
    },
    (error) => {
      const messages = {
        1: "Brak zgody na lokalizację. Zezwól stronie na dostęp do GPS.",
        2: "Telefon nie może teraz ustalić Twojej pozycji.",
        3: "Ustalanie pozycji trwało zbyt długo. Spróbuję ponownie."
      };
      updateProximityStatus(messages[error.code] || "Nie udało się pobrać Twojej lokalizacji.");
    },
    { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 }
  );
}

function stopGeolocation() {
  if (geoWatchId !== null) navigator.geolocation.clearWatch(geoWatchId);
  geoWatchId = null;
  myPosition = null;
}

async function enableProximity() {
  if (!("geolocation" in navigator)) {
    updateProximityStatus("Ta przeglądarka nie obsługuje lokalizacji.");
    return;
  }

  if ("Notification" in window && Notification.permission === "default") {
    try { await Notification.requestPermission(); } catch {}
  }
  if ("Notification" in window && Notification.permission === "denied") {
    updateProximityStatus("Powiadomienia są zablokowane. Włącz je w ustawieniach przeglądarki; alerty na stronie nadal działają.");
  } else {
    updateProximityStatus("Proszę zezwolić na dostęp do lokalizacji telefonu.");
  }

  proximityEnabled = true;
  localStorage.setItem("gps_proximity_enabled", "true");
  proximityButton.textContent = "Wyłącz alerty";
  startGeolocation();
}

function disableProximity() {
  proximityEnabled = false;
  localStorage.setItem("gps_proximity_enabled", "false");
  alertedDevices.clear();
  stopGeolocation();
  proximityButton.textContent = "Włącz alerty w pobliżu";
  updateProximityStatus();
}

async function loadLocations() {
  try {
    const response = await fetch("/.netlify/functions/locations", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store"
    });
    if (response.status === 401) {
      sessionStorage.removeItem("gps_viewer_token");
      token = "";
      showLogin("Token jest nieprawidłowy lub wygasł.");
      return;
    }
    if (!response.ok) throw new Error(`Błąd serwera (${response.status})`);
    const locations = await response.json();
    latestLocations = locations;
    updateIgnoreOptions(locations);
    renderLocations(locations);
    statusEl.textContent = locations.length ? `Urządzenia: ${locations.length}` : "Brak odebranych lokalizacji";
    updatedEl.textContent = `Sprawdzono: ${formatDate(Date.now())}`;
    evaluateProximity(locations);
  } catch (error) {
    statusEl.textContent = error.message || "Nie udało się pobrać lokalizacji";
  }
}

function renderLocations(locations) {
  peopleEl.replaceChildren();
  const activeKeys = new Set();
  for (const item of locations) {
    const key = deviceKey(item);
    activeKeys.add(key);
    const marker = markers.get(key);
    const point = [item.lat, item.lon];
    const label = deviceLabel(item);
    const popup = `<strong>${escapeHtml(label)}</strong><br>Odebrano: ${escapeHtml(formatDate(item.receivedAt))}<br>Dokładność: ${item.accuracy ?? "—"} m`;
    if (marker) {
      marker.setLatLng(point).setPopupContent(popup);
    } else {
      markers.set(key, L.marker(point).addTo(map).bindPopup(popup));
    }

    const card = document.createElement("article");
    card.className = "person";
    const title = document.createElement("strong");
    title.textContent = label;
    const details = document.createElement("small");
    details.textContent = `Odebrano: ${formatDate(item.receivedAt)} · dokładność: ${item.accuracy ?? "—"} m`;
    const focus = document.createElement("button");
    focus.type = "button";
    focus.textContent = "Pokaż na mapie";
    focus.addEventListener("click", () => {
      map.setView(point, Math.max(map.getZoom(), 15));
      markers.get(key)?.openPopup();
    });
    card.append(title, details, focus);
    peopleEl.append(card);
  }
  for (const [key, marker] of markers) {
    if (!activeKeys.has(key)) {
      map.removeLayer(marker);
      markers.delete(key);
      alertedDevices.delete(key);
    }
  }
  if (locations.length && !map._gpsHasFitted) {
    const group = L.featureGroup([...markers.values()]);
    map.fitBounds(group.getBounds().pad(0.2), { maxZoom: 14 });
    map._gpsHasFitted = true;
  }
  if (!locations.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Gdy OwnTracks wyśle pierwszą pozycję, urządzenie pojawi się tutaj.";
    peopleEl.append(empty);
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  token = tokenInput.value.trim();
  if (!token) return;
  sessionStorage.setItem("gps_viewer_token", token);
  showApp();
  await loadLocations();
  pollHandle = setInterval(loadLocations, 30000);
  if (proximityEnabled) startGeolocation();
});

document.querySelector("#refresh").addEventListener("click", loadLocations);
document.querySelector("#logout").addEventListener("click", () => {
  sessionStorage.removeItem("gps_viewer_token");
  token = "";
  showLogin();
});

proximityButton.addEventListener("click", () => {
  if (proximityEnabled) disableProximity();
  else enableProximity();
});

proximityRadius.addEventListener("change", () => {
  localStorage.setItem("gps_proximity_radius", proximityRadius.value);
  alertedDevices.clear();
  evaluateProximity();
});

ignoreDevice.addEventListener("change", () => {
  localStorage.setItem("gps_proximity_ignore", ignoreDevice.value);
  alertedDevices.clear();
  evaluateProximity();
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js")
    .then((registration) => { serviceWorkerRegistration = registration; })
    .catch(() => {});
}
if (token) {
  showApp();
  loadLocations();
  pollHandle = setInterval(loadLocations, 30000);
  if (proximityEnabled) startGeolocation();
}
proximityButton.textContent = proximityEnabled ? "Wyłącz alerty" : "Włącz alerty w pobliżu";
updateProximityStatus();
