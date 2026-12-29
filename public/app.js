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
const alertNearMe = document.querySelector("#alert-near-me");
const alertAtPlaces = document.querySelector("#alert-at-places");
const alertLeavePlaces = document.querySelector("#alert-leave-places");
const placeName = document.querySelector("#place-name");
const placeRadius = document.querySelector("#place-radius");
const placeAdd = document.querySelector("#place-add");
const placesEl = document.querySelector("#tracked-places");
let trackedPlaces = JSON.parse(localStorage.getItem("gps_tracked_places") || "[]");
let placeStates = new Map();
const devicesEl = document.querySelector("#managed-devices");
const mapStyles = JSON.parse(localStorage.getItem("gps_map_styles") || "{}");
const alertTemplateInput = document.querySelector("#alert-message-template");
const inviteButton = document.querySelector("#invite-create");
const inviteOutput = document.querySelector("#invite-output");
const inviteCanvas = document.querySelector("#invite-qr");
const joinPanel = document.querySelector("#join-panel");
const joinForm = document.querySelector("#join-form");
const joinError = document.querySelector("#join-error");
const joinTokenInput = document.querySelector("#join-token");
const senderPanel = document.querySelector("#sender-panel");
const senderStatus = document.querySelector("#sender-status");
const senderButton = document.querySelector("#sender-toggle");
let senderWatchId = null;
let lastPwaSendAt = 0;

let token = sessionStorage.getItem("gps_viewer_token") || "";
let isDeviceUser = false;
let deviceProfile = null;
let map;
let markers = new Map();
let pollHandle;
let geoWatchId = null;
let myPosition = null;
let latestLocations = [];
let proximityEnabled = localStorage.getItem("gps_proximity_enabled") === "true";
let nearMeEnabled = localStorage.getItem("gps_alert_near_me") === "true";
let atPlacesEnabled = localStorage.getItem("gps_alert_at_places") !== "false";
let leavePlacesEnabled = localStorage.getItem("gps_alert_leave_places") !== "false";
let alertedDevices = new Set();
let serviceWorkerRegistration = null;
let eventRows = [];
let pushPublicKey = "";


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
  const id = String(item.trackerId || "");
  const registered = typeof managed !== "undefined"
    ? managed.find(device => device.id === id || device.id.startsWith(id) || id.startsWith(device.id.slice(0, 8)))
    : null;
  return registered?.name || item.name || `${item.device} · ${item.trackerId}`;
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
  } else if (nearMeEnabled && !("geolocation" in navigator)) {
    proximityStatus.textContent = "Ta przeglądarka nie udostępnia lokalizacji.";
  } else if (nearMeEnabled && !myPosition) {
    proximityStatus.textContent = "Oczekiwanie na pozycję Twojego telefonu…";
  } else {
    proximityStatus.textContent = "Aktywne alerty: " + [atPlacesEnabled && "blisko zapisanych miejsc", leavePlacesEnabled && "opuszczenie miejsc"].filter(Boolean).join(", ") + ".";
  }
}

function sendAlert(title, body, tag) {
  if ("Notification" in window && Notification.permission === "granted") {
    if (serviceWorkerRegistration?.showNotification) {
      serviceWorkerRegistration.showNotification(title, {
        body, icon: "/icon.svg", tag: `${tag}-${Date.now()}`, renotify: false
      }).catch(() => {});
    } else {
      try { new Notification(title, { body, icon: "/icon.svg", tag }); } catch {}
    }
  }
}

function formatAlertMessage(item, place, eventName) {
  const template = alertTemplateInput?.value?.trim() || "{name} jest teraz w okolicy {place}";
  return template.replaceAll("{name}", deviceLabel(item)).replaceAll("{place}", place || "Twojej lokalizacji").replaceAll("{event}", eventName || "blisko");
}
function notifyNearby(item, distance) {
  const key=deviceKey(item),prefs=getDeviceAlertSettings(key);
  if(!prefs.enabled||prefs.notify==="off")return;
  const title = "Powiadomienie lokalizacyjne";
  const body = formatAlertMessage(item, "Ciebie", "blisko mnie");
  if(prefs.notify==="system")sendAlert(title, body, `nearby-${key}`);
  proximityStatus.textContent = `${title}: ${body}`;
}

function notifyPlace(item, place, distance, leaving = false) { const key=deviceKey(item),prefs=getDeviceAlertSettings(key); if(!prefs.enabled||!prefs.places||prefs.notify==="off"||place.notify==="off")return; const title=leaving?"Opuszczenie lokalizacji":"Wejście w okolicę lokalizacji"; const body=formatAlertMessage(item,place.name,leaving?"opuszcza":"jest w okolicy"); if(prefs.notify==="system"&&place.notify!=="inapp")sendAlert(title,body,`place-${place.id}-${key}`); proximityStatus.textContent=`${title}: ${body}`; }

function evaluateProximity(locations = latestLocations) {
  if (!proximityEnabled) return;
  const ignored = ignoreDevice.value, now = Date.now(), currentlyInside = new Set();
  for (const item of locations) {
    const key = deviceKey(item), prefs = getDeviceAlertSettings(key);
    if (!prefs.enabled || key === ignored || !Number.isFinite(item.lat) || !Number.isFinite(item.lon)) continue;
    if (!item.receivedAt || now - item.receivedAt > 10 * 60 * 1000) continue;
    if (prefs.nearMe && myPosition) {
      const distance = distanceMeters(myPosition, { lat: item.lat, lon: item.lon });
      if (distance <= prefs.radius) {
        currentlyInside.add(key);
        if (!alertedDevices.has(key)) { alertedDevices.add(key); notifyNearby(item, distance); }
      } else if (distance > prefs.radius * 1.2) alertedDevices.delete(key);
    }
    for (const place of trackedPlaces.filter(p => !zones.some(z => z.id === p.id))) {
      if (!prefs.places) continue;
      const distance = distanceMeters(place, { lat: item.lat, lon: item.lon });
      const inside = distance <= Number(place.radius), stateKey = `${place.id}:${key}`, previous = placeStates.get(stateKey);
      if (previous === undefined) { placeStates.set(stateKey, inside); continue; }
      if (inside && !previous && atPlacesEnabled) notifyPlace(item, place, distance, false);
      if (!inside && previous && leavePlacesEnabled) notifyPlace(item, place, distance, true);
      placeStates.set(stateKey, inside);
    }
  }
  for (const key of alertedDevices) if (!currentlyInside.has(key) && !locations.some(item => deviceKey(item) === key)) alertedDevices.delete(key);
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
  if (nearMeEnabled && !("geolocation" in navigator)) {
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
  saveZones();
  proximityButton.textContent = "Wyłącz powiadomienia aplikacji";
  if (hasNearMeAlertDevice()) startGeolocation();
  else updateProximityStatus();
}

function disableProximity() {
  proximityEnabled = false;
  localStorage.setItem("gps_proximity_enabled", "false");
  saveZones();
  alertedDevices.clear();
  stopGeolocation();
  proximityButton.textContent = "Włącz powiadomienia aplikacji";
  updateProximityStatus();
}

async function loadLocations() {
  try {
    const response = await fetch("/.netlify/functions/locations", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store"
    });
    if (response.status === 401) {
      if (isDeviceUser) {
        // A device token failure must never switch a device map to the
        // administrator login screen. Keep the map shell visible and stop
        // polling until the device is re-authorized.
        clearInterval(pollHandle);
        pollHandle = null;
        statusEl.textContent = "Dostęp tego urządzenia wygasł lub został unieważniony. Otwórz ponownie link zaproszenia, aby dołączyć jeszcze raz.";
        updatedEl.textContent = "";
        return;
      }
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
  if (peopleEl.contains(document.activeElement)) return;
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
      markers.set(key, L.marker(point, { icon: createDeviceIcon(key) }).addTo(map).bindPopup(popup));
    }
    if (marker) marker.setIcon(createDeviceIcon(key));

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
    const removePosition = document.createElement("button"); removePosition.type = "button"; removePosition.className = "secondary"; removePosition.textContent = "Usuń zapisaną lokalizację";
    removePosition.addEventListener("click", async () => {
      if (!confirm("Usunąć ostatnią zapisaną pozycję „" + label + "”? Telefon pozostanie podłączony.")) return;
      removePosition.disabled = true;
      try {
        const response = await fetch("/.netlify/functions/delete-location", { method: "DELETE", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ device: item.device, trackerId: item.trackerId }) });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Nie udało się usunąć lokalizacji.");
        await loadLocations();
      } catch (error) { alert(error.message); removePosition.disabled = false; }
    });
    card.append(title, details, focus, removePosition);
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

function createDeviceIcon(key) {
  const icon = escapeHtml(mapStyles[key]?.icon || "📍");
  const color=escapeHtml(mapStyles[key]?.color||"#287fc2");
  return L.divIcon({ className: "gps-device-icon", html: `<span style="background:${color}">${icon}</span>`, iconSize: [38,42], iconAnchor: [19,40], popupAnchor: [0,-38] });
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
  await loadDevices();
  await initializeZones();
  await loadEvents();
  pollHandle = setInterval(()=>{loadLocations();loadEvents();}, 30000);
  if (proximityEnabled && nearMeEnabled) startGeolocation();
});

document.querySelector("#refresh").addEventListener("click", loadLocations);
document.querySelector("#logout").addEventListener("click", () => {
  if (isDeviceUser) {
    localStorage.removeItem("gps_device_token");
    localStorage.removeItem("gps_device_platform");
    localStorage.removeItem("gps_sharing_enabled");
    isDeviceUser = false;
    deviceProfile = null;
  } else {
    sessionStorage.removeItem("gps_viewer_token");
  }
  token = "";
  showLogin();
});

if (alertTemplateInput) { alertTemplateInput.value = localStorage.getItem("gps_alert_message_template") || "{name} jest teraz w okolicy {place}"; alertTemplateInput.addEventListener("change", () => localStorage.setItem("gps_alert_message_template", alertTemplateInput.value.slice(0,180))); }
alertNearMe.checked = nearMeEnabled;
alertAtPlaces.checked = atPlacesEnabled;
alertLeavePlaces.checked = leavePlacesEnabled;
[alertNearMe, alertAtPlaces, alertLeavePlaces].forEach((el) => el.addEventListener("change", saveAlertPreferences));
placeAdd.addEventListener("click", addCurrentPlace);
renderTrackedPlaces();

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



function saveAlertPreferences() {
  localStorage.setItem("gps_alert_near_me", String(alertNearMe.checked));
  localStorage.setItem("gps_alert_at_places", String(alertAtPlaces.checked));
  localStorage.setItem("gps_alert_leave_places", String(alertLeavePlaces.checked));
  nearMeEnabled = alertNearMe.checked;
  atPlacesEnabled = alertAtPlaces.checked;
  leavePlacesEnabled = alertLeavePlaces.checked;
  alertedDevices.clear();
  if (proximityEnabled && nearMeEnabled) startGeolocation();
  else if (!nearMeEnabled) stopGeolocation();
  updateProximityStatus();
  evaluateProximity();
  saveZones();
}

function renderTrackedPlaces() {
  placesEl.replaceChildren();
  if (!trackedPlaces.length) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent = "Nie dodano jeszcze żadnych lokalizacji.";
    placesEl.append(empty);
    return;
  }
  for (const place of trackedPlaces) {
    const row = document.createElement("div");
    row.className = "managed-device";
    const details = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = place.name;
    const meta = document.createElement("small");
    meta.textContent = `Promień: ${place.radius >= 1000 ? (place.radius / 1000) + " km" : place.radius + " m"}`;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary";
    remove.textContent = "Usuń";
    remove.addEventListener("click", () => {
      trackedPlaces = trackedPlaces.filter((item) => item.id !== place.id);
      localStorage.setItem("gps_tracked_places", JSON.stringify(trackedPlaces));
      for (const key of placeStates.keys()) if (key.startsWith(place.id + ":")) placeStates.delete(key);
      renderTrackedPlaces();
    });
    details.append(name, meta);
    row.append(details, remove);
    placesEl.append(row);
  }
}

function addCurrentPlace() {
  const name = placeName.value.trim();
  if (!name) { placeName.focus(); return; }
  if (!navigator.geolocation) {
    updateProximityStatus("Przeglądarka nie obsługuje lokalizacji.");
    return;
  }
  placeAdd.disabled = true;
  placeAdd.textContent = "Pobieram pozycję…";
  navigator.geolocation.getCurrentPosition((position) => {
    trackedPlaces.push({
      id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
      name, lat: position.coords.latitude, lon: position.coords.longitude,
      radius: Number(placeRadius.value)
    });
    localStorage.setItem("gps_tracked_places", JSON.stringify(trackedPlaces));
    placeName.value = "";
    renderTrackedPlaces();
    updateProximityStatus("Zapisano lokalizację. Alerty będą sprawdzane przy kolejnych aktualizacjach urządzeń.");
  }, (error) => {
    updateProximityStatus(error.code === 1 ? "Zezwól stronie na dostęp do GPS, aby zapisać lokalizację." : "Nie udało się pobrać aktualnej pozycji.");
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
  setTimeout(() => { placeAdd.disabled = false; placeAdd.textContent = "Zapisz moją aktualną lokalizację"; }, 1200);
}

async function loadDevices() {
  if (!token || isDeviceUser) return;
  try {
    const response = await fetch("/.netlify/functions/devices", {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store"
    });
    if (!response.ok) throw new Error("Nie udało się pobrać listy urządzeń.");
    const data = await response.json();
    managed = Array.isArray(data.devices) ? data.devices : [];
    renderLocations(latestLocations);
    renderPeopleSettings();
    if (!zoneEditing) zoneDevices();
  } catch (error) {
    console.error("Could not load registered devices", error);
  }
}

async function createInvite() {
  inviteButton.disabled = true;
  inviteButton.textContent = "Tworzę zaproszenie…";
  try {
    const response = await fetch("/.netlify/functions/devices", {
      method: "POST", headers: { Authorization: `Bearer ${token}` }
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Nie udało się utworzyć zaproszenia.");
    const url = new URL("/", location.origin);
    url.searchParams.set("join", data.token);
    const ownUrl = new URL(url); ownUrl.searchParams.set("owntracks","1");
    const ownLink = document.querySelector("#invite-owntracks"); ownLink.hidden=false; ownLink.href=ownUrl.href; ownLink.textContent="Link do konfiguracji OwnTracks (ten sam kod jest jednorazowy)";
    inviteOutput.hidden = false;
    inviteOutput.querySelector(".invite-link").textContent = url.href;
    inviteOutput.querySelector(".invite-copy").onclick = async () => {
      try {
        await navigator.clipboard.writeText(url.href);
        inviteOutput.querySelector(".invite-copy").textContent = "Skopiowano link";
      } catch {
        inviteOutput.querySelector(".invite-link").focus?.();
      }
    };
    inviteCanvas.replaceChildren();
    if (typeof window.QRCode === "function") {
      new window.QRCode(inviteCanvas, {
        text: url.href,
        width: 220,
        height: 220,
        colorDark: "#000000",
        colorLight: "#ffffff",
        correctLevel: window.QRCode.CorrectLevel.M
      });
      inviteCanvas.hidden = false;
    } else {
      inviteCanvas.hidden = true;
      throw new Error("Nie udało się załadować generatora QR. Odśwież stronę i spróbuj ponownie.");
    }
    inviteOutput.querySelector(".invite-expiry").textContent = `Link ważny do ${formatDate(data.expiresAt)} i można go wykorzystać tylko raz.`;
  } catch (error) {
    inviteOutput.hidden = false;
    inviteOutput.querySelector(".invite-link").textContent = error.message;
    inviteCanvas.hidden = true;
  } finally {
    inviteButton.disabled = false;
    inviteButton.textContent = "Utwórz kod QR";
  }
}

async function sendPwaPosition(position) {
  const deviceToken = localStorage.getItem("gps_device_token");
  if (!deviceToken) return;
  const now = Date.now();
  if (now - lastPwaSendAt < 15000) return;
  lastPwaSendAt = now;
  try {
    const response = await fetch("/.netlify/functions/pwa-location", {
      method: "POST",
      headers: { Authorization: `Bearer ${deviceToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        lat: position.coords.latitude, lon: position.coords.longitude,
        accuracy: position.coords.accuracy, altitude: position.coords.altitude
      })
    });
    if (response.status === 401) {
      localStorage.removeItem("gps_device_token");
      stopPwaSharing();
      senderStatus.textContent = "To urządzenie zostało odłączone przez administratora.";
      return;
    }
    if (!response.ok) throw new Error("Nie udało się wysłać pozycji.");
    senderStatus.textContent = `Udostępniasz lokalizację. Ostatnia aktualizacja: ${formatDate(now)} (dokładność ${Math.round(position.coords.accuracy)} m).`;
  } catch {
    senderStatus.textContent = "Brak połączenia. Spróbuję wysłać lokalizację przy kolejnej aktualizacji GPS.";
  }
}

function startPwaSharing() {
  if (!navigator.geolocation) {
    senderStatus.textContent = "Ta przeglądarka nie obsługuje lokalizacji.";
    return;
  }
  if (senderWatchId !== null) return;
  localStorage.setItem("gps_sharing_enabled", "true");
  senderButton.textContent = "Zatrzymaj udostępnianie";
  updateProfileSharingButton();
  senderStatus.textContent = "Oczekuję na pozycję GPS…";
  senderWatchId = navigator.geolocation.watchPosition(sendPwaPosition, (error) => {
    const messages = {
      1: "Brak zgody na lokalizację. Zezwól stronie na dostęp do GPS.",
      2: "Telefon nie może ustalić pozycji. Spróbuj ponownie na zewnątrz.",
      3: "Ustalanie pozycji trwa zbyt długo. Nadal czekam na GPS."
    };
    senderStatus.textContent = messages[error.code] || "Nie udało się odczytać GPS.";
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
}

function stopPwaSharing() {
  if (senderWatchId !== null) navigator.geolocation.clearWatch(senderWatchId);
  senderWatchId = null;
  localStorage.setItem("gps_sharing_enabled", "false");
  if (senderButton) senderButton.textContent = "Wznów udostępnianie";
  if (senderStatus) senderStatus.textContent = "Udostępnianie jest zatrzymane na tym telefonie.";
  updateProfileSharingButton();
}

inviteButton?.addEventListener("click", createInvite);
senderButton?.addEventListener("click", () => {
  if (senderWatchId !== null) stopPwaSharing();
  else startPwaSharing();
});

if (joinForm) {
  const queryToken = new URLSearchParams(location.search).get("join") || "";
  if (queryToken) {
    joinPanel.hidden = false;
    login.hidden = true;
    app.hidden = true;
    joinTokenInput.value = queryToken;
    if(new URLSearchParams(location.search).get("owntracks")==="1"){document.querySelector("#join-owntracks").checked=true;}
  } else if (localStorage.getItem("gps_device_token")) {
    location.replace("/?showMap=1");
  }
  joinForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = joinForm.querySelector("button[type=submit]");
    button.disabled = true;
    joinError.textContent = "Dołączam do grupy…";
    try {
      const response = await fetch("/.netlify/functions/join", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: joinTokenInput.value, name: joinForm.querySelector("#join-name").value, platform: document.querySelector("#join-owntracks").checked ? "OwnTracks" : "PWA" })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Nie udało się dołączyć.");
      if(document.querySelector("#join-owntracks").checked){
        const config={_type:"configuration",mode:3,url:location.origin+"/.netlify/functions/owntracks-device",auth:true,username:data.deviceId,password:data.deviceToken,monitoring:2};
        const bytes=new TextEncoder().encode(JSON.stringify(config)); const encoded=btoa(String.fromCharCode(...bytes));
        const link="owntracks:///config?inline="+encoded;
        localStorage.setItem("gps_device_token", data.deviceToken);
        localStorage.setItem("gps_device_platform", "OwnTracks");
        history.replaceState({},"","/"); joinForm.hidden=true;
        const panel=document.querySelector("#owntracks-config"); panel.hidden=false;
        const open=document.querySelector("#owntracks-open");open.href=link;
        document.querySelector("#owntracks-file").onclick=()=>{const blob=new Blob([JSON.stringify(config)],{type:"application/json"});const u=URL.createObjectURL(blob);const a=document.createElement("a");a.href=u;a.download="gps-owntracks.otrc";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
        const qr=document.querySelector("#owntracks-qr"); if(window.QRCode)new window.QRCode(qr,{text:link,width:220,height:220,correctLevel:window.QRCode.CorrectLevel.L});
        return;
      }
      localStorage.setItem("gps_device_token", data.deviceToken);
      localStorage.setItem("gps_device_platform", "PWA");
      localStorage.setItem("gps_sharing_enabled", "true");
      location.replace("/?showMap=1");
      return;
    } catch (error) {
      joinError.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js")
    .then((registration) => { serviceWorkerRegistration = registration; })
    .catch(() => {});
}

// Unified device and geofence management. Existing places are migrated locally.
const $ = id => document.getElementById(id);
let zones = JSON.parse(localStorage.getItem("gps_zones_v2") || "null") || trackedPlaces.map(p => ({...p,address:"",devices:null,enter:true,exit:true}));
let sharedZones = [];
let sharedZoneCircles = new Map();
let zonePoint = null, zoneEditing = null, zonePicking = false, zoneMarker = null, managed = [];
let personAlertPrefs = JSON.parse(localStorage.getItem("gps_person_alerts") || "{}");
let deviceAlertSettings = JSON.parse(localStorage.getItem("gps_device_alert_settings") || "{}");
let openDeviceSettings = null;
let openDeviceAppearance = null;
let openDeviceSharing = null;
let openZoneNotifications = null;
const zoneEditorHome = $("zone-add-new").parentNode;
function getDeviceAlertSettings(key) {
 const saved=deviceAlertSettings[key]||{};
 return {enabled:saved.enabled??(personAlertPrefs[key]!==false),nearMe:saved.nearMe??nearMeEnabled,radius:Number(saved.radius)||Number(proximityRadius.value)||1000,places:saved.places!==false,notify:saved.notify||"system"};
}
function saveDeviceAlertSettings(key,patch) {
 deviceAlertSettings[key]={...getDeviceAlertSettings(key),...patch};
 localStorage.setItem("gps_device_alert_settings",JSON.stringify(deviceAlertSettings));
 if(proximityEnabled&&hasNearMeAlertDevice())startGeolocation();else if(!hasNearMeAlertDevice())stopGeolocation();
 alertedDevices.clear();evaluateProximity();saveZones();
}
function hasNearMeAlertDevice() {
 const keys=new Set([...latestLocations.map(deviceKey),...managed.map(d=>deviceKey({device:"pwa",trackerId:d.id}))]);
 return [...keys].some(key=>{const p=getDeviceAlertSettings(key);return p.enabled&&p.nearMe;});
}
function restoreZoneEditor(){const editor=$("zones-editor-panel");if(editor&&editor.parentNode!==zoneEditorHome){zoneEditorHome.append(editor);editor.open=false;}}

function iconButton(symbol,label,onClick){const b=document.createElement("button");b.type="button";b.className="icon-action secondary";b.textContent=symbol;b.title=label;b.setAttribute("aria-label",label);b.addEventListener("click",onClick);return b;}
function renderPeopleSettings(){
 const box=$("people-settings");const focused=box?.contains(document.activeElement)?document.activeElement:null;if(!box||(focused&&focused.matches("input,select,textarea")))return;box.replaceChildren();
 const items=new Map();for(const item of latestLocations)items.set(deviceKey(item),item);
 for(const d of managed){const k=deviceKey({device:"pwa",trackerId:d.id});if(![...items.keys()].some(x=>x.endsWith(":"+d.id)||x.endsWith(":"+d.id.slice(0,8))))items.set(k,{device:"pwa",trackerId:d.id,name:d.name});}
 if(!items.size){const p=document.createElement("p");p.className="hint";p.textContent="Nie dodano jeszcze żadnych urządzeń.";box.append(p);return;}
 for(const [key,item] of items){
  const prefs=getDeviceAlertSettings(key),row=document.createElement("article");row.className="managed-device compact-item";
  const info=document.createElement("div"),n=document.createElement("strong");n.textContent=deviceLabel(item);
  const m=document.createElement("small");m.textContent=item.receivedAt?"Ostatnia pozycja: "+formatDate(item.receivedAt):"Oczekiwanie na pierwszą pozycję";info.append(n,m);
  const actions=document.createElement("div");actions.className="compact-actions";
  actions.append(iconButton("🔔","Ustawienia powiadomień",()=>{openDeviceSettings=openDeviceSettings===key?null:key;openDeviceAppearance=null;renderPeopleSettings();}));
  actions.append(iconButton("⚙","Wygląd znacznika na mapie",()=>{openDeviceAppearance=openDeviceAppearance===key?null:key;openDeviceSettings=null;renderPeopleSettings();}));
  const d=isDeviceUser?null:managed.find(x=>key.endsWith(":"+x.id)||key.endsWith(":"+x.id.slice(0,8)));
  if(d){
   const rename=iconButton("✎","Zmień nazwę",()=>{
    const input=document.createElement("input");input.type="text";input.maxLength=48;input.value=d.name;input.setAttribute("aria-label","Nowa nazwa urządzenia");
    const save=iconButton("✓","Zapisz nazwę",async()=>{
     const value=input.value.trim();
     if(!value||value.length>48){window.alert("Nazwa musi mieć od 1 do 48 znaków.");return;}
     if(value===d.name){input.blur();renderPeopleSettings();return;}
     save.disabled=true;
     try{
      const response=await fetch("/.netlify/functions/devices",{method:"PATCH",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({deviceId:d.id,name:value})});
      const payload=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(payload.error||"Nie udało się zmienić nazwy.");
      input.blur();
      await loadDevices();
      await loadLocations();
     }catch(error){window.alert(error.message||"Nie udało się zmienić nazwy.");save.disabled=false;}
    });
    const cancel=iconButton("↶","Anuluj",()=>{input.blur();renderPeopleSettings();});
    info.replaceChildren(input);actions.replaceChildren(save,cancel);input.focus();input.select();
   });
   actions.append(rename);
   actions.append(iconButton("◉","Widoczność lokalizacji",()=>{openDeviceSharing=openDeviceSharing===d.id?null:d.id;openDeviceAppearance=null;openDeviceSettings=null;renderPeopleSettings();}));
   actions.append(iconButton("×","Usuń urządzenie",async()=>{
    if(!confirm("Usunąć urządzenie „"+d.name+"” wraz z dostępem?"))return;
    const response=await fetch("/.netlify/functions/devices",{method:"DELETE",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({deviceId:d.id})});
    if(response.ok){await loadDevices();await loadLocations();}else window.alert("Nie udało się usunąć urządzenia.");
   }));
  }
  row.append(info,actions);
  if(d && openDeviceSharing===d.id){
   const panel=document.createElement("div");panel.className="inline-settings";
   const heading=document.createElement("strong");heading.textContent="Urządzenia, które mogą widzieć tę lokalizację";
   const hint=document.createElement("small");hint.textContent="Właściciel urządzenia zawsze widzi własną pozycję. Administrator widzi wszystkie.";
   panel.append(heading,hint);
   for(const target of managed.filter(x=>x.id!==d.id)){
    const label=document.createElement("label");label.className="check-row";
    const check=document.createElement("input");check.type="checkbox";check.value=target.id;check.checked=Array.isArray(d.visibleTo)&&d.visibleTo.includes(target.id);
    check.addEventListener("change",async()=>{
     check.disabled=true;
     const visibleTo=Array.from(panel.querySelectorAll('input[type="checkbox"]:checked')).map(el=>el.value);
     try{
      const response=await fetch("/.netlify/functions/devices",{method:"PATCH",headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({deviceId:d.id,name:d.name,visibleTo})});
      const payload=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(payload.error||"Nie udało się zapisać widoczności.");
      d.visibleTo=payload.visibleTo||visibleTo;
     }catch(error){check.checked=!check.checked;window.alert(error.message||"Nie udało się zapisać widoczności.");}
     finally{check.disabled=false;}
    });
    label.append(check," "+target.name);panel.append(label);
   }
   row.append(panel);
  }
  if(openDeviceAppearance===key){
   const panel=document.createElement("div");panel.className="inline-settings";
   const iconLabel=document.createElement("label");iconLabel.textContent="Ikona (emoji)";
   const icon=document.createElement("input");icon.maxLength=8;icon.value=mapStyles[key]?.icon||"📍";
   const colorLabel=document.createElement("label");colorLabel.textContent="Kolor znacznika";
   const color=document.createElement("input");color.type="color";color.value=mapStyles[key]?.color||"#287fc2";
   const save=document.createElement("button");save.type="button";save.textContent="Zapisz wygląd";
   save.addEventListener("click",()=>{mapStyles[key]={...(mapStyles[key]||{}),icon:icon.value.trim().slice(0,8)||"📍",color:color.value};delete mapStyles[key].label;localStorage.setItem("gps_map_styles",JSON.stringify(mapStyles));const marker=markers.get(key);if(marker)marker.setIcon(createDeviceIcon(key)).setPopupContent(`<strong>${escapeHtml(deviceLabel(item))}</strong><br>Odebrano: ${escapeHtml(formatDate(item.receivedAt))}<br>Dokładność: ${item.accuracy??"—"} m`);n.textContent=deviceLabel(item);openDeviceAppearance=null;renderPeopleSettings();});
   panel.append(iconLabel,icon,colorLabel,color,save);row.append(panel);
  }
  if(openDeviceSettings===key){
   const panel=document.createElement("div");panel.className="inline-settings";
   const enabled=document.createElement("label");enabled.className="check-row";const enabledInput=document.createElement("input");enabledInput.type="checkbox";enabledInput.checked=prefs.enabled;enabled.append(enabledInput,"Powiadomienia dla tego urządzenia");enabledInput.addEventListener("change",()=>saveDeviceAlertSettings(key,{enabled:enabledInput.checked}));
   const near=document.createElement("label");near.className="check-row";const nearInput=document.createElement("input");nearInput.type="checkbox";nearInput.checked=prefs.nearMe;near.append(nearInput,"Powiadom, gdy urządzenie zbliży się do mnie");nearInput.addEventListener("change",()=>saveDeviceAlertSettings(key,{nearMe:nearInput.checked}));
   const radiusLabel=document.createElement("label");radiusLabel.textContent="Promień blisko mnie";const radius=document.createElement("select");for(const value of [100,250,500,1000,2000,5000]){const o=document.createElement("option");o.value=String(value);o.textContent=value>=1000?(value/1000)+" km":value+" m";radius.append(o);}radius.value=String([100,250,500,1000,2000,5000].includes(prefs.radius)?prefs.radius:1000);radius.disabled=!prefs.nearMe;radius.addEventListener("change",()=>saveDeviceAlertSettings(key,{radius:Number(radius.value)}));
   const places=document.createElement("label");places.className="check-row";const placesInput=document.createElement("input");placesInput.type="checkbox";placesInput.checked=prefs.places;places.append(placesInput,"Powiadomienia przy śledzonych miejscach");placesInput.addEventListener("change",()=>saveDeviceAlertSettings(key,{places:placesInput.checked}));
   const notifyLabel=document.createElement("label");notifyLabel.textContent="Sposób powiadomienia";const notify=document.createElement("select");notify.innerHTML='<option value="system">Wyskakujące powiadomienie telefonu</option><option value="inapp">Tylko komunikat na stronie</option><option value="off">Bez powiadomień</option>';notify.value=prefs.notify;notify.addEventListener("change",()=>saveDeviceAlertSettings(key,{notify:notify.value}));
   panel.append(enabled,near,radiusLabel,radius,places,notifyLabel,notify);row.append(panel);
   nearInput.addEventListener("change",()=>{radius.disabled=!nearInput.checked;});
  }
  box.append(row);
 }
}
const managedByKey = new Map();
const zoneStates = new Map();
const zoneCircles = new Map();
function saveZones(){ localStorage.setItem("gps_zones_v2",JSON.stringify(zones)); if(token){const endpoint=isDeviceUser?"/.netlify/functions/device-zones":"/.netlify/functions/zones";const body={zones,enabled:proximityEnabled,atPlacesEnabled,leavePlacesEnabled,deviceSettings:deviceAlertSettings};fetch(endpoint,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body)}).catch(e=>console.error("Zone sync failed",e));} }
async function initializeZones(){
 if(isDeviceUser){
  try{const response=await fetch("/.netlify/functions/device-zones",{headers:{Authorization:"Bearer "+token},cache:"no-store"});const data=await response.json();if(!response.ok)throw new Error(data.error||"Nie udało się pobrać własnych miejsc.");if(Array.isArray(data.zones)&&data.zones.length){zones=data.zones;localStorage.setItem("gps_zones_v2",JSON.stringify(zones));}proximityEnabled=data.enabled===true;atPlacesEnabled=data.atPlacesEnabled!==false;leavePlacesEnabled=data.leavePlacesEnabled!==false;sharedZones=Array.isArray(data.sharedZones)?data.sharedZones:[];localStorage.setItem("gps_proximity_enabled",String(proximityEnabled));localStorage.setItem("gps_alert_at_places",String(atPlacesEnabled));localStorage.setItem("gps_alert_leave_places",String(leavePlacesEnabled));proximityButton.textContent=proximityEnabled?"Wyłącz powiadomienia aplikacji":"Włącz powiadomienia aplikacji";deviceAlertSettings=data.deviceSettings||deviceAlertSettings;localStorage.setItem("gps_device_alert_settings",JSON.stringify(deviceAlertSettings));renderZones();renderSharedZones();updateProximityStatus();}catch(e){console.error("Could not load personal zones",e);}
  saveZones();return;
 }
 if(token){
  try{const response=await fetch("/.netlify/functions/zones",{headers:{Authorization:"Bearer "+token},cache:"no-store"});if(response.ok){const data=await response.json();if(!zones.length&&Array.isArray(data.zones)&&data.zones.length){zones=data.zones;localStorage.setItem("gps_zones_v2",JSON.stringify(zones));renderZones();}}}catch(e){console.error("Could not load saved zones",e);}
 }
 saveZones();
}
function zoneDevices(selected=null){
  const box=$("zone-devices"); box.replaceChildren();
  const all=document.createElement("label"); all.className="check-row";
  const a=document.createElement("input"); a.type="checkbox"; a.value="*"; a.checked=selected===null; all.append(a," Wszystkie obecne i przyszłe urządzenia"); box.append(all);
  const items=[...new Map([...latestLocations,...managed.map(d=>({device:"pwa",trackerId:d.id,name:d.name}))].map(d=>[deviceKey(d),d])).values()];
  for(const d of items){const l=document.createElement("label"); l.className="check-row"; const c=document.createElement("input"); c.type="checkbox"; c.value=deviceKey(d); c.checked=Array.isArray(selected)&&selected.includes(c.value); c.addEventListener("change",()=>{if(c.checked)a.checked=false;}); l.append(c," "+deviceLabel(d)); box.append(l);}
  a.addEventListener("change",()=>{if(a.checked)box.querySelectorAll('input:not([value="*"])').forEach(c=>c.checked=false);});
}
function setZonePoint(lat,lon){zonePoint={lat,lon}; $("zone-position").textContent=lat.toFixed(5)+", "+lon.toFixed(5); if(zoneMarker)zoneMarker.remove(); if(map)zoneMarker=L.marker([lat,lon]).addTo(map);}
$("zone-map").onclick=()=>{zonePicking=true; $("zone-position").textContent="Kliknij wybrany punkt na mapie."; if(!map)showApp();initZoneMap();document.getElementById("map").scrollIntoView({behavior:"smooth"});};
function initZoneMap(){if(!map || map._zonePicker)return;map._zonePicker=true;map.on("click",e=>{if(zonePicking){zonePicking=false;setZonePoint(e.latlng.lat,e.latlng.lng);}});}
if(map)initZoneMap();
const originalShowApp=showApp;
showApp=function(){originalShowApp();initZoneMap();renderZones();};
$("zone-gps").onclick=()=>navigator.geolocation.getCurrentPosition(p=>setZonePoint(p.coords.latitude,p.coords.longitude),e=>{$("zone-position").textContent="Nie udało się pobrać GPS: "+e.message;},{enableHighAccuracy:true,timeout:20000});
function resetZone(){zoneEditing=null;zonePoint=null;zonePicking=false;$("zone-name").value="";$("zone-address").value="";$("zone-radius").value=500;$("zone-color").value="#45a7f5";$("zone-enter").checked=true;$("zone-exit").checked=true;$("zone-notify").value="system";$("zone-position").textContent="Nie wybrano punktu.";$("zone-cancel").hidden=true;zoneMarker?.remove();zoneMarker=null;zoneDevices();restoreZoneEditor();}
$("zone-cancel").onclick=resetZone;
$("zone-save").onclick=()=>{const name=$("zone-name").value.trim(),radius=Number($("zone-radius").value);const all=$("zone-devices").querySelector('input[value="*"]').checked;const devices=[...$("zone-devices").querySelectorAll('input:checked')].map(c=>c.value).filter(v=>v!=="*");if(!name||!zonePoint||!Number.isFinite(radius)||radius<25||radius>50000||(!all&&!devices.length)){ $("zone-position").textContent="Podaj nazwę, punkt, promień 25–50000 m i wybierz urządzenie.";return;}const z={id:zoneEditing||crypto.randomUUID(),name,address:$("zone-address").value.trim(),color:$("zone-color").value,...zonePoint,radius,devices:all?null:devices,enter:$("zone-enter").checked,exit:$("zone-exit").checked,notify:$("zone-notify").value};zones=zones.filter(p=>p.id!==z.id);zones.push(z);saveZones();trackedPlaces=trackedPlaces.filter(p=>p.id!==z.id);localStorage.setItem("gps_tracked_places",JSON.stringify(trackedPlaces));zoneStates.clear();resetZone();renderZones();};
function renderSharedZones(){
 const box=$("shared-zones-list");if(!box)return;box.replaceChildren();
 if(!sharedZones.length){const p=document.createElement("p");p.className="hint";p.textContent="Administrator nie udostępnił jeszcze miejsc grupowych.";box.append(p);}
 const active=new Set();
 for(const z of sharedZones){
  active.add(z.id);
  if(map&&Number.isFinite(Number(z.lat))&&Number.isFinite(Number(z.lon))){
   let circle=sharedZoneCircles.get(z.id);
   const color=z.color||"#45a7f5";
   if(circle){circle.setLatLng([z.lat,z.lon]);circle.setRadius(Number(z.radius)||200);circle.setStyle({color,fillColor:color});}
   else{circle=L.circle([z.lat,z.lon],{radius:Number(z.radius)||200,color,weight:2,opacity:.9,fillColor:color,fillOpacity:.12,dashArray:"5 5"}).addTo(map);sharedZoneCircles.set(z.id,circle);}
   circle.bindPopup(`<strong>${escapeHtml(z.name)}</strong><br>Miejsce grupowe · promień ${escapeHtml(z.radius)} m`);
  }
  const row=document.createElement("article");row.className="managed-device compact-item";
  const info=document.createElement("div"),name=document.createElement("strong"),meta=document.createElement("small");
  name.textContent=z.name;meta.textContent=`Promień: ${z.radius>=1000?(z.radius/1000)+" km":z.radius+" m"} · miejsce grupowe`;
  info.append(name,meta);
  const focus=document.createElement("button");focus.type="button";focus.className="secondary";focus.textContent="Pokaż na mapie";
  focus.addEventListener("click",()=>{if(map){map.setView([z.lat,z.lon],Math.max(map.getZoom(),15));sharedZoneCircles.get(z.id)?.openPopup();}});
  row.append(info,focus);box.append(row);
 }
 for(const [id,circle] of sharedZoneCircles){if(!active.has(id)){circle.remove();sharedZoneCircles.delete(id);}}
}
function renderZones(){
 const box=$("zones-list");if(box)box.replaceChildren();
 const activeZoneIds=new Set();
 if(!zones.length&&box){const p=document.createElement("p");p.className="hint";p.textContent="Nie dodano jeszcze żadnych miejsc.";box.append(p);}
 for(const z of zones){
  activeZoneIds.add(z.id);
  if(map&&Number.isFinite(Number(z.lat))&&Number.isFinite(Number(z.lon))){
   const center=[Number(z.lat),Number(z.lon)],radius=Math.max(0,Number(z.radius)||0);
   let circle=zoneCircles.get(z.id);
   if(circle){circle.setLatLng(center);circle.setRadius(radius);circle.setStyle({color:z.color||"#45a7f5",fillColor:z.color||"#2f80c9"});}
   else{circle=L.circle(center,{radius,color:z.color||"#45a7f5",weight:2,opacity:.95,fillColor:z.color||"#2f80c9",fillOpacity:.16}).addTo(map);zoneCircles.set(z.id,circle);}
   circle.bindPopup(`<strong>${escapeHtml(z.name)}</strong><br>Promień strefy: ${escapeHtml(radius)} m`);
  }
  if(!box)continue;
  const row=document.createElement("article");row.className="managed-device compact-item";
  const d=document.createElement("div");const n=document.createElement("strong");n.textContent=z.name;
  const m=document.createElement("small");m.textContent=[z.address,z.radius+" m",z.devices===null?"Wszystkie urządzenia":(z.devices||[]).map(k=>deviceLabel(latestLocations.find(x=>deviceKey(x)===k)||managed.map(x=>({device:"pwa",trackerId:x.id,name:x.name})).find(x=>deviceKey(x)===k)||{device:k,trackerId:""})).join(", "),[z.enter&&"wejście",z.exit&&"wyjście"].filter(Boolean).join(" / "),z.notify==="inapp"?"komunikat w aplikacji":z.notify==="off"?"bez powiadomień":"powiadomienie telefonu"].filter(Boolean).join(" · ");d.append(n,m);
  const actions=document.createElement("div");actions.className="compact-actions";
  actions.append(iconButton("🔔","Powiadomienia dla miejsca",()=>{openZoneNotifications=openZoneNotifications===z.id?null:z.id;renderZones();}));
  actions.append(iconButton("⚙","Ustawienia miejsca",()=>{zoneEditing=z.id;setZonePoint(z.lat,z.lon);$("zone-name").value=z.name;$("zone-address").value=z.address||"";$("zone-radius").value=z.radius;$("zone-color").value=z.color||"#45a7f5";$("zone-enter").checked=z.enter!==false;$("zone-exit").checked=z.exit!==false;$("zone-notify").value=z.notify||"system";$("zone-cancel").hidden=false;zoneDevices(z.devices??null);row.append($("zones-editor-panel"));$("zones-editor-panel").open=true;}));
  actions.append(iconButton("×","Usuń miejsce",()=>{if(!confirm("Usunąć lokalizację "+z.name+"?"))return;zones=zones.filter(x=>x.id!==z.id);saveZones();trackedPlaces=trackedPlaces.filter(p=>p.id!==z.id);localStorage.setItem("gps_tracked_places",JSON.stringify(trackedPlaces));zoneCircles.get(z.id)?.remove();zoneCircles.delete(z.id);zoneStates.clear();if(zoneEditing===z.id)resetZone();renderZones();}));
  row.append(d,actions);
  if(openZoneNotifications===z.id){
   const panel=document.createElement("div");panel.className="inline-settings";
   const enter=document.createElement("label");enter.className="check-row";const enterInput=document.createElement("input");enterInput.type="checkbox";enterInput.checked=z.enter!==false;enter.append(enterInput,"Powiadom o wejściu");enterInput.addEventListener("change",()=>{z.enter=enterInput.checked;saveZones();});
   const leave=document.createElement("label");leave.className="check-row";const leaveInput=document.createElement("input");leaveInput.type="checkbox";leaveInput.checked=z.exit!==false;leave.append(leaveInput,"Powiadom o wyjściu");leaveInput.addEventListener("change",()=>{z.exit=leaveInput.checked;saveZones();});
   const methodLabel=document.createElement("label");methodLabel.textContent="Sposób powiadomienia";
   const method=document.createElement("select");method.innerHTML='<option value="system">Wyskakujące powiadomienie telefonu</option><option value="inapp">Tylko komunikat w aplikacji</option><option value="off">Bez powiadomień</option>';method.value=z.notify||"system";method.addEventListener("change",()=>{z.notify=method.value;saveZones();});
   panel.append(enter,leave,methodLabel,method);row.append(panel);
  }
  box.append(row);
  if(zoneEditing===z.id){row.append($("zones-editor-panel"));$("zones-editor-panel").open=true;}
 }
 for(const [id,circle] of zoneCircles){if(!activeZoneIds.has(id)){circle.remove();zoneCircles.delete(id);}}
}
const oldEvaluate=evaluateProximity;
evaluateProximity=function(locations=latestLocations){oldEvaluate(locations);if(!proximityEnabled)return;for(const item of locations){if(!item.receivedAt||!Number.isFinite(item.lat)||!Number.isFinite(item.lon)||Date.now()-item.receivedAt>600000)continue;const key=deviceKey(item),prefs=getDeviceAlertSettings(key);if(!prefs.enabled||!prefs.places||key===ignoreDevice.value)continue;for(const z of zones){if(z.devices!==null&&!z.devices.some(selected=>String(selected).split(":").at(-1)===String(item.trackerId)))continue;const dist=distanceMeters(z,item),inside=dist<=z.radius,k=z.id+":"+key,prev=zoneStates.get(k);if(prev!==undefined&&prev!==inside&&((inside&&z.enter)||(!inside&&z.exit)))notifyPlace(item,z,dist,!inside);zoneStates.set(k,inside);}}};
const oldRender=renderLocations;
renderLocations=function(locations){oldRender(locations);renderZones();renderSharedZones();renderPeopleSettings();};

if(map)initZoneMap();zoneDevices();renderZones();renderSharedZones();renderPeopleSettings();$("zone-add-new").addEventListener("click",()=>{resetZone();$("zones-editor-panel").open=true;$("zones-editor-panel").scrollIntoView({behavior:"smooth"});});


async function loadDeviceProfile(){
 const profilePanel=$("device-profile-panel");
 if(!profilePanel||!isDeviceUser)return;
 try{
  const response=await fetch("/.netlify/functions/device-profile",{headers:{Authorization:"Bearer "+token},cache:"no-store"});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error||"Nie udało się pobrać ustawień urządzenia.");
  deviceProfile=data.device;
  managed=Array.isArray(data.devices)?data.devices:[];
  renderLocations(latestLocations);
  renderPeopleSettings();
  if(!zoneEditing)zoneDevices();
  $("profile-name").value=deviceProfile.name||"";
  $("profile-source").textContent=deviceProfile.platform==="OwnTracks"?"OwnTracks — aplikacja nadająca lokalizację w tle":"GPS telefonu przez przeglądarkę PWA";
  $("profile-source-help").textContent=deviceProfile.platform==="OwnTracks"?"OwnTracks tylko wysyła pozycję w tle. Wstrzymywanie i tryb monitorowania ustawiasz w aplikacji OwnTracks.":"Pozycja jest wysyłana przez GPS telefonu. Możesz ją wstrzymać przyciskiem poniżej.";
  const own=latestLocations.find(item=>String(item.trackerId)===deviceProfile.id);
  $("profile-last-seen").textContent=own?.receivedAt?formatDate(own.receivedAt):"Jeszcze nie odebrano pozycji";
  $("profile-name-save").disabled=false;
  $("profile-sharing-toggle").hidden=deviceProfile.platform==="OwnTracks";
  updateProfileSharingButton();
 }catch(error){$("profile-source").textContent=error.message||"Nie udało się pobrać statusu.";}
}
function updateProfileSharingButton(){
 const button=$("profile-sharing-toggle");if(!button||!isDeviceUser||deviceProfile?.platform==="OwnTracks")return;
 button.textContent=senderWatchId!==null?"Zatrzymaj udostępnianie":"Wznów udostępnianie";
}
$("profile-name-save")?.addEventListener("click",async()=>{
 const button=$("profile-name-save"),name=$("profile-name").value.trim();
 if(!name||name.length>48){$("profile-name").setCustomValidity("Nazwa musi mieć od 1 do 48 znaków.");$("profile-name").reportValidity();return;}
 $("profile-name").setCustomValidity("");button.disabled=true;
 try{
  const response=await fetch("/.netlify/functions/device-profile",{method:"PATCH",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({name})});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Nie udało się zmienić nazwy.");
  deviceProfile=data.device;$("profile-name").value=deviceProfile.name;
  await loadLocations();await loadDeviceProfile();
  $("profile-name-status").textContent="Zapisano nazwę urządzenia.";
 }catch(error){$("profile-name-status").textContent=error.message||"Nie udało się zapisać nazwy.";}finally{button.disabled=false;}
});
$("profile-sharing-toggle")?.addEventListener("click",()=>{if(senderWatchId!==null)stopPwaSharing();else startPwaSharing();});

function eventDate(value){return new Intl.DateTimeFormat("pl-PL",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(value));}
function renderEventList(target,items,active){
 const box=$(target);if(!box)return;box.replaceChildren();
 if(!items.length){const p=document.createElement("p");p.className="event-empty";p.textContent=active?"Brak aktywnych zdarzeń.":"Historia jest jeszcze pusta.";box.append(p);return;}
 for(const item of items){
  const row=document.createElement("article");row.className="event-item"+(item.status==="completed"?" completed":"");
  const title=document.createElement("strong");
  title.textContent=item.deviceName+" · "+(active?(item.type==="arrived"?"w pobliżu":"poza"):(item.type==="arrived"?"dotarł(a) do":"opuścił(a)"))+" "+item.zoneName;
  const status=document.createElement("span");status.className="event-status";status.textContent=item.status==="active"?"● Aktywne":"Zakończone";
  const top=document.createElement("div");top.className="event-top";top.append(title,status);
  const meta=document.createElement("div");meta.className="event-meta";
  const time=document.createElement("small");time.textContent="Od "+eventDate(item.occurredAt)+(item.endedAt?" · do "+eventDate(item.endedAt):"");
  const focus=document.createElement("button");focus.type="button";focus.className="event-focus";focus.textContent="Mapa";
  focus.setAttribute("aria-label","Pokaż miejsce: "+item.zoneName);
  focus.addEventListener("click",()=>{const z=zones.find(z=>z.id===item.zoneId);if(z&&map){map.setView([z.lat,z.lon],Math.max(map.getZoom(),15));zoneCircles.get(z.id)?.openPopup();}});
  meta.append(time,focus);row.append(top,meta);box.append(row);
 }
}
async function loadEvents(){
 if(isDeviceUser)return;
 try{const r=await fetch("/.netlify/functions/events",{headers:{Authorization:"Bearer "+token},cache:"no-store"});if(!r.ok)throw new Error("Nie udało się pobrać historii zdarzeń.");const data=await r.json();eventRows=data.events||[];renderEventList("events-active",eventRows.filter(e=>e.status==="active"),true);renderEventList("events-history",eventRows.filter(e=>e.status==="completed").slice(0,100),false);}
 catch(e){const box=$("events-active");if(box){box.textContent=e.message;}}
}
function urlBase64ToUint8Array(value){
 const key=String(value||"").trim().replace(/\s+/g,"").replace(/-/g,"+").replace(/_/g,"/");
 if(!/^[A-Za-z0-9+/]+={0,2}$/.test(key)||key.length%4===1)throw new Error("Klucz VAPID jest nieprawidłowy. W Netlify wklej sam klucz publiczny z polecenia generate-vapid-keys — bez etykiety, cudzysłowów i spacji.");
 let raw;try{raw=atob(key+"=".repeat((4-key.length%4)%4));}catch{throw new Error("Nieprawidłowy format VAPID_PUBLIC_KEY. Wklej ponownie sam klucz publiczny wygenerowany przez web-push.");}
 const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
 if(bytes.length!==65||bytes[0]!==4)throw new Error("VAPID_PUBLIC_KEY ma nieprawidłową długość. Oczekiwany jest 65-bajtowy klucz publiczny P-256 wygenerowany przez web-push.");
 return bytes;
}
async function setupPush(){
 const status=$(isDeviceUser?"profile-push-status":"push-status"),button=$(isDeviceUser?"profile-push-enable":"push-enable");
 if(!("serviceWorker" in navigator)||!("PushManager" in window)||!("Notification" in window)){status.textContent="Ta przeglądarka nie obsługuje Web Push.";return;}
 button.disabled=true;status.textContent="Sprawdzam konfigurację…";
 try{
  const cfg=await fetch("/.netlify/functions/push-subscriptions",{headers:{Authorization:"Bearer "+token},cache:"no-store"}).then(r=>r.json());
  if(!cfg.publicKey){status.textContent="Powiadomienia serwerowe wymagają konfiguracji kluczy VAPID w Netlify.";button.disabled=false;return;}
  pushPublicKey=cfg.publicKey;
  const applicationServerKey=urlBase64ToUint8Array(pushPublicKey);
  let permission=Notification.permission;
  if(permission==="default")permission=await Notification.requestPermission();
  if(permission!=="granted"){status.textContent=permission==="denied"?"Powiadomienia są zablokowane w ustawieniach przeglądarki.":"Nie udzielono zgody na powiadomienia.";button.disabled=false;return;}
  const registration=await navigator.serviceWorker.ready;serviceWorkerRegistration=registration;
  let subscription=await registration.pushManager.getSubscription();
  if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
  const saved=await fetch("/.netlify/functions/push-subscriptions",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({subscription})});
  if(!saved.ok)throw new Error("Nie udało się zapisać subskrypcji.");
  proximityEnabled=true;localStorage.setItem("gps_proximity_enabled","true");saveZones();proximityButton.textContent="Wyłącz powiadomienia aplikacji";
  status.textContent="Powiadomienia włączone";button.hidden=true;
 }catch(e){status.textContent=e.message||"Nie udało się włączyć powiadomień.";}
 finally{button.disabled=false;}
}
$("push-enable")?.addEventListener("click",setupPush);
$("profile-push-enable")?.addEventListener("click",setupPush);
async function restorePushStatus(){
 const status=$(isDeviceUser?"profile-push-status":"push-status"),button=$(isDeviceUser?"profile-push-enable":"push-enable");
 if(!status||!button||!("Notification" in window)||!("serviceWorker" in navigator)||!("PushManager" in window))return;
 if(Notification.permission==="denied"){status.textContent="Powiadomienia są zablokowane w ustawieniach przeglądarki.";return;}
 if(Notification.permission!=="granted"){status.textContent="Powiadomienia Androida nie są jeszcze włączone.";return;}
 try{
  const registration=await navigator.serviceWorker.ready;serviceWorkerRegistration=registration;
  const subscription=await registration.pushManager.getSubscription();
  if(!subscription){status.textContent="Zgoda jest już udzielona. Dokończ konfigurację powiadomień.";button.textContent="Dokończ konfigurację";return;}
  const saved=await fetch("/.netlify/functions/push-subscriptions",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({subscription})});
  if(!saved.ok)throw new Error("Nie udało się potwierdzić zapisanej subskrypcji.");
  status.textContent="Powiadomienia włączone";
  button.hidden=true;
  proximityEnabled=true;
  localStorage.setItem("gps_proximity_enabled","true");
  if(isDeviceUser){
   const current=await fetch("/.netlify/functions/device-zones",{headers:{Authorization:"Bearer "+token},cache:"no-store"});
   if(current.ok){const config=await current.json();await fetch("/.netlify/functions/device-zones",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({...config,enabled:true})});}
  }
  proximityButton.textContent="Wyłącz powiadomienia aplikacji";
 }catch(error){status.textContent=error.message||"Nie udało się sprawdzić powiadomień.";}
}

const mapStage=document.querySelector(".map-stage");
const mapExpand=document.querySelector("#map-expand");
function resizePrimaryMap(){requestAnimationFrame(()=>map?.invalidateSize());setTimeout(()=>map?.invalidateSize(),150);}
mapExpand.addEventListener("click",()=>{const expanded=mapStage.classList.toggle("expanded");document.body.classList.toggle("map-expanded",expanded);mapExpand.setAttribute("aria-pressed",String(expanded));mapExpand.textContent=expanded?"Zamknij powiększenie":"Powiększ mapę";resizePrimaryMap();});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&mapStage.classList.contains("expanded"))mapExpand.click();});
document.querySelector("#map-fit").addEventListener("click",()=>{const layers=[...markers.values(),...zoneCircles.values(),...sharedZoneCircles.values()];if(layers.length)map.fitBounds(L.featureGroup(layers).getBounds().pad(.2),{maxZoom:14});});
if(typeof ResizeObserver!=="undefined"){const observer=new ResizeObserver(resizePrimaryMap);observer.observe(mapStage);}

const deviceMapRequested = new URLSearchParams(location.search).get("showMap") === "1";
const storedDeviceToken = localStorage.getItem("gps_device_token") || "";

// A device map URL must always select the device profile first. A previously
// used administrator token may still exist in sessionStorage on this browser.
if (deviceMapRequested) {
  // Never fall through to the administrator session on a device-map URL.
  if (!storedDeviceToken) {
    showLogin("Brak zapisanego dostępu urządzenia. Otwórz ponownie link zaproszenia.");
  } else {
    token = storedDeviceToken;
    isDeviceUser = true;
    senderPanel.hidden = true;
    document.body.classList.add("device-map-view");
    $("device-profile-panel").hidden = false;
    $("shared-zone-section").hidden = false;
    $("personal-zones-title").textContent = "Moje miejsca";
    $("events-panel").hidden = true;
    $("add-section").hidden = true;
    showApp();
    loadLocations();
    initializeZones().then(() => restorePushStatus());
    loadDeviceProfile();
    if (localStorage.getItem("gps_device_platform") !== "OwnTracks" && localStorage.getItem("gps_sharing_enabled") === "true") startPwaSharing();
    pollHandle = setInterval(() => { loadLocations(); loadDeviceProfile(); }, 30000);
  }
} else if (token) {
  restorePushStatus();
  showApp();
  loadLocations();
  loadDevices();
  initializeZones();
  loadEvents();
  pollHandle = setInterval(() => { loadLocations(); loadEvents(); }, 30000);
  if (proximityEnabled && nearMeEnabled) startGeolocation();
} else if (!new URLSearchParams(location.search).get("join")) {
  showLogin();
}
proximityButton.textContent = proximityEnabled ? "Wyłącz powiadomienia aplikacji" : "Włącz powiadomienia aplikacji";
updateProximityStatus();
