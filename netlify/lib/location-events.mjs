import { getStore } from "@netlify/blobs";
import { createHash, randomUUID } from "node:crypto";
import webpush from "web-push";

const hash = value => createHash("sha256").update(String(value)).digest("hex");
const jsonKey = value => String(value ?? "").slice(0, 180);
const PROXIMITY_RADIUS_METERS = 200;
const LOCATION_FRESH_MS = 3 * 60 * 1000;
const PLACE_REPEAT_MS = 10 * 60 * 1000;

function configurePush() {
  const publicKey = process.env.VAPID_PUBLIC_KEY || "";
  const privateKey = process.env.VAPID_PRIVATE_KEY || "";
  const subject = process.env.VAPID_SUBJECT || "mailto:admin@example.com";
  if (!publicKey || !privateKey || !process.env.VAPID_SUBJECT) return false;
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return true;
}

function subscriptionMatchesDevice(subscription, deviceIds, includeAdmin = true) {
  // Older subscriptions without an owner are treated as the administrator's.
  const owner = subscription.deviceId || "admin";
  if (owner === "admin") return includeAdmin;
  return deviceIds.some(id => id === owner || id.startsWith(owner.slice(0, 8)) || owner.startsWith(id.slice(0, 8)));
}

async function sendPush(payload, recipientDeviceIds = null, includeAdmin = true) {
  if (!configurePush()) return;
  const store = getStore("gps-access");
  const listed = await store.list({ prefix: "push:" });
  await Promise.all(listed.blobs.map(async blob => {
    const saved = await store.get(blob.key, { type: "json" });
    if (!saved) return;
    const subscription = saved.subscription || saved;
    if (!subscription?.endpoint) return;
    if (recipientDeviceIds && !subscriptionMatchesDevice(saved.subscription ? saved : { ...subscription, deviceId: "admin" }, recipientDeviceIds, includeAdmin)) return;
    try {
      await webpush.sendNotification(subscription, JSON.stringify(payload));
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) await store.delete(blob.key);
      else console.error("GPS push delivery failed", error.statusCode || error.message);
    }
  }));
}

export async function recordLocationEvent(item) {
  const settings = getStore("gps-config");
  const zones = await settings.get("zones", { type: "json" }) || [];
  const alertsEnabled = await settings.get("alertsEnabled", { type: "json" }) === true;
  const atPlacesEnabled = await settings.get("atPlacesEnabled", { type: "json" }) !== false;
  const leavePlacesEnabled = await settings.get("leavePlacesEnabled", { type: "json" }) !== false;
  const deviceSettings = await settings.get("deviceSettings", { type: "json" }) || {};
  const events = getStore("gps-events");
  const deviceKey = `${item.device}:${item.trackerId}`;

  if (Array.isArray(zones)) {
    for (const zone of zones) {
      if (!zone?.id || !Number.isFinite(Number(zone.lat)) || !Number.isFinite(Number(zone.lon))) continue;
      const aliases = new Set([deviceKey, `pwa:${item.trackerId}`, `PWA:${item.trackerId}`, `pwa:${String(item.trackerId).slice(0, 8)}`]);
      if (Array.isArray(zone.devices) && !zone.devices.some(key => aliases.has(key))) continue;
      const saved = [...aliases].map(key => deviceSettings[key]).find(Boolean) || {};
      const devicePushAllowed = saved.enabled !== false && saved.places !== false && saved.notify !== "off" && zone.notify !== "off" && zone.notify !== "inapp";
      const stateKey = `state:${hash(zone.id + ":" + deviceKey)}`;
      const state = await events.get(stateKey, { type: "json" });
      const distance = distanceMeters(Number(item.lat), Number(item.lon), Number(zone.lat), Number(zone.lon));
      const inside = distance <= Number(zone.radius || 200);
      if (!state) {
        await events.setJSON(stateKey, { inside, activeEventId: null, deviceKey, zoneId: zone.id, updatedAt: Date.now() });
        if (inside && zone.enter !== false) await createEvent(events, item, zone, "arrived", stateKey, null, alertsEnabled && atPlacesEnabled && devicePushAllowed);
        continue;
      }
      if (state.inside === inside) continue;
      // Ignore rapid GPS boundary oscillations and repeated initial deliveries.
      if (Date.now() - Number(state.updatedAt || 0) < PLACE_REPEAT_MS) continue;
      const type = inside ? "arrived" : "left";
      if ((inside && zone.enter === false) || (!inside && zone.exit === false)) {
        if (state.activeEventId) {
          const old = await events.get("event:" + state.activeEventId, { type: "json" });
          if (old) { old.status = "completed"; old.endedAt = Date.now(); await events.setJSON("event:" + state.activeEventId, old); }
        }
        await events.setJSON(stateKey, { ...state, inside, activeEventId: null, updatedAt: Date.now() });
        continue;
      }
      await createEvent(events, item, zone, type, stateKey, state.activeEventId, alertsEnabled && (inside ? atPlacesEnabled : leavePlacesEnabled) && devicePushAllowed);
    }
  }

  await checkPersonalZones(item);
  await checkPersonalNearby(item);
  if (alertsEnabled) await checkNearbyDevices(item, deviceSettings);
}


async function checkPersonalZones(item) {
  const configs = getStore({ name: "gps-user-config", consistency: "strong" });
  const access = getStore({ name: "gps-access", consistency: "strong" });
  const listed = await configs.list({ prefix: "zones:" });
  const allDeviceBlobs = await access.list({ prefix: "device:" });
  const allDevices = (await Promise.all(allDeviceBlobs.blobs.map(blob => access.get(blob.key, { type: "json" })))).filter(device => device && !device.revokedAt);
  const itemId = String(item.trackerId || "");
  const deviceKey = String(item.device) + ":" + itemId;
  const events = getStore({ name: "gps-events", consistency: "strong" });
  for (const blob of listed.blobs) {
    const ownerId = blob.key.slice("zones:".length);
    const config = await configs.get(blob.key, { type: "json" });
    if (!config || config.enabled !== true || !Array.isArray(config.zones)) continue;
    const owner = await access.get("device:" + ownerId, { type: "json" });
    if (!owner || owner.revokedAt) continue;
    const permitted = new Set([ownerId, ...allDevices.filter(device => Array.isArray(device.visibleTo) && device.visibleTo.includes(ownerId)).map(device => device.id)]);
    if (!permitted.has(itemId)) continue;
    for (const zone of config.zones) {
      if (!zone?.id || !Number.isFinite(Number(zone.lat)) || !Number.isFinite(Number(zone.lon))) continue;
      if (Array.isArray(zone.devices) && !zone.devices.some(key => {
        const value = String(key).split(":").at(-1);
        return value === itemId || value === itemId.slice(0, 8);
      })) continue;
      const stateKey = "personal-state:" + hash(ownerId + ":" + zone.id + ":" + deviceKey);
      const state = await events.get(stateKey, { type: "json" });
      const distance = distanceMeters(Number(item.lat), Number(item.lon), Number(zone.lat), Number(zone.lon));
      const inside = distance <= Number(zone.radius || 200);
      const aliases = [deviceKey, "pwa:" + itemId, "PWA:" + itemId];
      const preference = aliases.map(key => config.deviceSettings?.[key]).find(Boolean) || {};
      const pushAllowed = preference.enabled !== false && preference.places !== false && preference.notify !== "off" && preference.notify !== "inapp" && zone.notify !== "off" && zone.notify !== "inapp";
      if (!state) {
        await events.setJSON(stateKey, { inside, activeEventId: null, deviceKey, zoneId: zone.id, ownerDeviceId: ownerId, updatedAt: Date.now() });
        if (inside && zone.enter !== false) {
          await createEvent(events, item, zone, "arrived", stateKey, null, config.atPlacesEnabled !== false && pushAllowed, [ownerId], false);
        }
        continue;
      }
      if (state.inside === inside || (state.activeEventId && Date.now() - Number(state.updatedAt || 0) < PLACE_REPEAT_MS)) continue;
      const type = inside ? "arrived" : "left";
      const enabled = inside ? config.atPlacesEnabled !== false : config.leavePlacesEnabled !== false;
      if ((inside && zone.enter === false) || (!inside && zone.exit === false)) {
        if (state.activeEventId) {
          const old = await events.get("event:" + state.activeEventId, { type: "json" });
          if (old) { old.status = "completed"; old.endedAt = Date.now(); await events.setJSON("event:" + state.activeEventId, old); }
        }
        await events.setJSON(stateKey, { ...state, inside, activeEventId: null, updatedAt: Date.now() });
        continue;
      }
      await createEvent(events, item, zone, type, stateKey, state.activeEventId, enabled && pushAllowed, [ownerId], false);
    }
  }
}

async function checkPersonalNearby(item) {
  const configs = getStore({ name: "gps-user-config", consistency: "strong" });
  const access = getStore({ name: "gps-access", consistency: "strong" });
  const locations = getStore({ name: "gps-locations", consistency: "strong" });
  const listed = await configs.list({ prefix: "zones:" });
  const allDeviceBlobs = await access.list({ prefix: "device:" });
  const allDevices = (await Promise.all(allDeviceBlobs.blobs.map(blob => access.get(blob.key, { type: "json" })))).filter(device => device && !device.revokedAt);
  const updatedId = String(item.trackerId || "");
  const events = getStore({ name: "gps-events", consistency: "strong" });
  const now = Date.now();
  for (const blob of listed.blobs) {
    const ownerId = blob.key.slice("zones:".length);
    const config = await configs.get(blob.key, { type: "json" });
    if (!config || config.enabled !== true) continue;
    const owner = allDevices.find(device => device.id === ownerId);
    if (!owner) continue;
    const visibleDevices = allDevices.filter(device => device.id !== ownerId && Array.isArray(device.visibleTo) && device.visibleTo.includes(ownerId));
    if (updatedId !== ownerId && !visibleDevices.some(device => device.id === updatedId)) continue;
    const ownerLocation = await locations.get("location:pwa:" + ownerId, { type: "json" });
    if (!ownerLocation || !Number.isFinite(Number(ownerLocation.lat)) || !Number.isFinite(Number(ownerLocation.lon))
      || now - Number(ownerLocation.receivedAt || 0) > LOCATION_FRESH_MS) continue;
    const candidates = updatedId === ownerId ? visibleDevices : visibleDevices.filter(device => device.id === updatedId);
    for (const candidate of candidates) {
      const preference = Object.entries(config.deviceSettings || {}).find(([key]) => String(key).split(":").at(-1) === candidate.id)?.[1] || {};
      if (preference.enabled === false || preference.nearMe !== true || preference.notify === "off" || preference.notify === "inapp") continue;
      const location = updatedId === candidate.id ? item : await locations.get("location:pwa:" + candidate.id, { type: "json" });
      if (!location || !Number.isFinite(Number(location.lat)) || !Number.isFinite(Number(location.lon))
        || now - Number(location.receivedAt || 0) > LOCATION_FRESH_MS) continue;
      const radius = Math.max(100, Math.min(5000, Number(preference.radius) || 1000));
      const distance = distanceMeters(Number(ownerLocation.lat), Number(ownerLocation.lon), Number(location.lat), Number(location.lon));
      const stateKey = "personal-nearby:" + hash(ownerId + ":" + candidate.id);
      const state = await events.get(stateKey, { type: "json" });
      if (distance > radius * 1.2) {
        if (state?.inside) await events.setJSON(stateKey, { inside: false, updatedAt: now });
        continue;
      }
      if (state?.inside) continue;
      await events.setJSON(stateKey, { inside: true, updatedAt: now, ownerDeviceId: ownerId, deviceId: candidate.id });
      try {
        await sendPush({
          title: "GPS · Ktoś jest blisko Ciebie",
          body: (candidate.name || "Urządzenie") + " jest w pobliżu Ciebie (około " + Math.round(distance) + " m).",
          tag: "gps-personal-nearby-" + hash(ownerId + ":" + candidate.id).slice(0, 20),
          url: "/?showMap=1"
        }, [ownerId], false);
      } catch (error) {
        console.error("GPS personal nearby push failed", error);
      }
    }
  }
}

function distanceMeters(lat1, lon1, lat2, lon2) {
  const r = value => value * Math.PI / 180;
  const dLat = r(lat2 - lat1), dLon = r(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function devicePreference(location, settings) {
  const aliases = [
    `${location.device}:${location.trackerId}`,
    `pwa:${location.trackerId}`,
    `PWA:${location.trackerId}`,
    `pwa:${String(location.trackerId).slice(0, 8)}`
  ];
  return aliases.map(key => settings[key]).find(Boolean) || {};
}

async function checkNearbyDevices(updatedItem, settings) {
  const locationsStore = getStore("gps-locations");
  const listed = await locationsStore.list({ prefix: "location:" });
  const now = Date.now();
  const locations = (await Promise.all(listed.blobs.map(blob => locationsStore.get(blob.key, { type: "json" }))))
    .filter(location => location && Number.isFinite(Number(location.lat)) && Number.isFinite(Number(location.lon))
      && Number.isFinite(Number(location.receivedAt)) && now - Number(location.receivedAt) >= 0
      && now - Number(location.receivedAt) <= LOCATION_FRESH_MS);

  const current = locations.find(location => String(location.trackerId) === String(updatedItem.trackerId)
    && String(location.device).toLowerCase() === String(updatedItem.device).toLowerCase());
  if (!current) return;

  const events = getStore("gps-events");
  for (const other of locations) {
    if (other === current || (other.device === current.device && other.trackerId === current.trackerId)) continue;
    const aKey = `${current.device}:${current.trackerId}`;
    const bKey = `${other.device}:${other.trackerId}`;
    const pair = [aKey, bKey].sort();
    const stateKey = `nearby:${hash(pair.join("|"))}`;
    const state = await events.get(stateKey, { type: "json" });
    const distance = distanceMeters(Number(current.lat), Number(current.lon), Number(other.lat), Number(other.lon));
    const inside = distance <= PROXIMITY_RADIUS_METERS;

    if (!inside) {
      if (state?.inside && distance > PROXIMITY_RADIUS_METERS * 1.5) {
        await events.setJSON(stateKey, { inside: false, lastSeparatedAt: now, pair });
      } else if (!state) {
        await events.setJSON(stateKey, { inside: false, pair });
      }
      continue;
    }
    if (state?.inside) continue;

    const firstPrefs = devicePreference(current, settings);
    const secondPrefs = devicePreference(other, settings);
    const recipients = [];
    if (firstPrefs.enabled !== false && firstPrefs.notify !== "off" && firstPrefs.notify !== "inapp") recipients.push(String(current.trackerId));
    if (secondPrefs.enabled !== false && secondPrefs.notify !== "off" && secondPrefs.notify !== "inapp") recipients.push(String(other.trackerId));

    await events.setJSON(stateKey, { inside: true, pair, detectedAt: now, distance: Math.round(distance) });
    if (!recipients.length) continue;

    const firstName = jsonKey(current.name || "Urządzenie");
    const secondName = jsonKey(other.name || "Urządzenie");
    const body = `${firstName} i ${secondName} są blisko siebie (około ${Math.round(distance)} m).`;
    try {
      await sendPush({
        title: "GPS · Jesteście blisko siebie",
        body,
        tag: "gps-nearby-" + hash(pair.join("|")).slice(0, 20),
        url: "/?showMap=1"
      }, recipients, false);
    } catch (error) {
      console.error("GPS proximity push failed", error);
    }
  }
}

async function createEvent(store, item, zone, type, stateKey, previousId, pushAllowed, recipientDeviceIds = null, includeAdmin = true) {
  const now = Date.now();
  if (previousId) {
    const old = await store.get("event:" + previousId, { type: "json" });
    if (old) { old.status = "completed"; old.endedAt = now; await store.setJSON("event:" + previousId, old); }
  }
  const id = randomUUID(), deviceName = jsonKey(item.name || item.trackerId);
  const event = {
    id, type, status: "active", deviceKey: `${item.device}:${item.trackerId}`, ownerDeviceId: recipientDeviceIds?.[0] || null,
    deviceName, zoneId: zone.id, zoneName: jsonKey(zone.name || "zapisanym miejscu"),
    occurredAt: now, endedAt: null, lat: Number(item.lat), lon: Number(item.lon)
  };
  await store.setJSON("event:" + id, event);
  await store.setJSON(stateKey, { inside: type === "arrived", activeEventId: id, deviceKey: event.deviceKey, zoneId: zone.id, updatedAt: now });
  const body = type === "arrived" ? `${deviceName} jest w pobliżu: ${event.zoneName}` : `${deviceName} opuścił(a): ${event.zoneName}`;
  if (pushAllowed) {
    try { await sendPush({ title: "GPS · " + (type === "arrived" ? "Dotarcie do miejsca" : "Opuszczenie miejsca"), body, tag: "gps-place-" + hash(stateKey + ":" + type).slice(0, 24), url: "/" }, recipientDeviceIds, includeAdmin); }
    catch (error) { console.error("GPS push setup failed", error); }
  }
}
