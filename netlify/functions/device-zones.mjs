import { getStore } from "@netlify/blobs";
import { createHash, timingSafeEqual } from "node:crypto";

const hash = value => createHash("sha256").update(String(value)).digest("hex");
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});
const equal = (a, b) => {
  const x = Buffer.from(String(a ?? ""));
  const y = Buffer.from(String(b ?? ""));
  return x.length === y.length && timingSafeEqual(x, y);
};
async function authenticate(request) {
  const header = request.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return null;
  const access = getStore({ name: "gps-access", consistency: "strong" });
  const tokenHash = hash(token), id = await access.get("token:" + tokenHash);
  if (!id) return null;
  const device = await access.get("device:" + id, { type: "json" });
  if (!device || device.revokedAt || !equal(device.tokenHash, tokenHash)) return null;
  return { access, device };
}
async function getVisibleIds(access, viewerId) {
  const listed = await access.list({ prefix: "device:" });
  const visible = new Set([viewerId]);
  for (const blob of listed.blobs) {
    const source = await access.get(blob.key, { type: "json" });
    if (source && !source.revokedAt && Array.isArray(source.visibleTo) && source.visibleTo.includes(viewerId)) visible.add(source.id);
  }
  return visible;
}
function cleanZones(zones, allowed) {
  return zones.filter(z => z && typeof z.id === "string" && typeof z.name === "string"
    && Number.isFinite(Number(z.lat)) && Number.isFinite(Number(z.lon))
    && Number.isFinite(Number(z.radius)) && Number(z.radius) >= 25 && Number(z.radius) <= 50000)
    .slice(0, 200).map(z => ({
      id: z.id.slice(0, 80), name: z.name.slice(0, 80), address: String(z.address || "").slice(0, 160),
      lat: Number(z.lat), lon: Number(z.lon), radius: Number(z.radius),
      color: /^#[0-9a-f]{6}$/i.test(z.color || "") ? z.color : "#45a7f5",
      devices: Array.isArray(z.devices) ? [...new Set(z.devices.map(String).filter(key => {
        const id = key.split(":").at(-1);
        return [...allowed].some(value => value === id || value.startsWith(id) || id.startsWith(value.slice(0, 8)));
      }))].slice(0, 100) : null,
      enter: z.enter !== false, exit: z.exit !== false,
      notify: z.notify === "off" || z.notify === "inapp" ? z.notify : "system"
    }));
}
export default async request => {
  if (!["GET", "POST"].includes(request.method)) return json({ error: "Niedozwolona metoda." }, 405);
  try {
    const identity = await authenticate(request);
    if (!identity) return json({ error: "Brak uprawnień lub urządzenie zostało odłączone." }, 401);
    const store = getStore({ name: "gps-user-config", consistency: "strong" });
    const key = "zones:" + identity.device.id;
    if (request.method === "GET") {
      const config = await store.get(key, { type: "json" }) || {};
      const groupZones = await getStore({ name: "gps-config", consistency: "strong" }).get("zones", { type: "json" }) || [];
      const permitted = await getVisibleIds(identity.access, identity.device.id);
      const sharedZones = groupZones.filter(zone => !Array.isArray(zone.devices) || zone.devices.some(key => {
        const id = String(key).split(":").at(-1);
        return [...permitted].some(value => value === id || value.startsWith(id) || id.startsWith(value.slice(0, 8)));
      }));
      return json({ zones: Array.isArray(config.zones) ? config.zones : [], sharedZones, enabled: config.enabled === true,
        atPlacesEnabled: config.atPlacesEnabled !== false, leavePlacesEnabled: config.leavePlacesEnabled !== false, deviceSettings: config.deviceSettings || {} });
    }
    const body = await request.json().catch(() => ({}));
    if (!Array.isArray(body.zones) || body.zones.length > 200) return json({ error: "Nieprawidłowa lista miejsc." }, 400);
    const permitted = await getVisibleIds(identity.access, identity.device.id);
    const config = {
      zones: cleanZones(body.zones, permitted),
      enabled: body.enabled === true,
      atPlacesEnabled: body.atPlacesEnabled !== false,
      leavePlacesEnabled: body.leavePlacesEnabled !== false,
      deviceSettings: Object.fromEntries(Object.entries(body.deviceSettings && typeof body.deviceSettings === "object" ? body.deviceSettings : {}).filter(([key]) => {
        const id = String(key).split(":").at(-1);
        return [...permitted].some(value => value === id || value.startsWith(id) || id.startsWith(value.slice(0, 8)));
      }).slice(0, 100).map(([key, value]) => [key, {
        enabled: value?.enabled !== false,
        nearMe: value?.nearMe === true,
        radius: Number.isFinite(Number(value?.radius)) ? Math.max(100, Math.min(5000, Number(value.radius))) : 1000,
        places: value?.places !== false,
        notify: value?.notify === "off" || value?.notify === "inapp" ? value.notify : "system"
      }])),
      updatedAt: Date.now()
    };
    await store.setJSON(key, config);
    return json({ ok: true, count: config.zones.length });
  } catch (error) {
    console.error("GPS personal zones failed", error);
    return json({ error: "Nie udało się zapisać własnych miejsc." }, 500);
  }
};
