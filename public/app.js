const login = document.querySelector("#login");
const app = document.querySelector("#app");
const form = document.querySelector("#login-form");
const tokenInput = document.querySelector("#token");
const loginError = document.querySelector("#login-error");
const statusEl = document.querySelector("#status");
const updatedEl = document.querySelector("#updated");
const peopleEl = document.querySelector("#people");
let token = sessionStorage.getItem("gps_viewer_token") || "";
let map;
let markers = new Map();
let pollHandle;

function showLogin(message = "") {
  clearInterval(pollHandle);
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
    renderLocations(locations);
    statusEl.textContent = locations.length ? `Urządzenia: ${locations.length}` : "Brak odebranych lokalizacji";
    updatedEl.textContent = `Sprawdzono: ${formatDate(Date.now())}`;
  } catch (error) {
    statusEl.textContent = error.message || "Nie udało się pobrać lokalizacji";
  }
}

function renderLocations(locations) {
  peopleEl.replaceChildren();
  const activeKeys = new Set();
  for (const item of locations) {
    const key = `${item.device}:${item.trackerId}`;
    activeKeys.add(key);
    const marker = markers.get(key);
    const point = [item.lat, item.lon];
    const label = `${item.device} · ${item.trackerId}`;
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
});

document.querySelector("#refresh").addEventListener("click", loadLocations);
document.querySelector("#logout").addEventListener("click", () => {
  sessionStorage.removeItem("gps_viewer_token");
  token = "";
  showLogin();
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
if (token) {
  showApp();
  loadLocations();
  pollHandle = setInterval(loadLocations, 30000);
}
