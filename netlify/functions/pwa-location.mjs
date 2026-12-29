import { getStore } from "@netlify/blobs";
import { createHash, timingSafeEqual } from "node:crypto";
import { recordLocationEvent } from "../lib/location-events.mjs";

const hash = (value) => createHash("sha256").update(String(value)).digest("hex");
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});
function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ""));
  const y = Buffer.from(String(b ?? ""));
  return x.length === y.length && timingSafeEqual(x, y);
}
export default async (request) => {
  if (request.method !== "POST") return json({ error: "Niedozwolona metoda." }, 405);
  const authorization = request.headers.get("authorization") || "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!supplied) return json({ error: "Brak tokenu urządzenia." }, 401);
  const db = getStore("gps-access");
  try {
    const tokenHash = hash(supplied);
    const id = await db.get("token:" + tokenHash);
    if (!id) return json({ error: "Urządzenie zostało odłączone." }, 401);
    const device = await db.get("device:" + id, { type: "json" });
    if (!device || device.revokedAt || !safeEqual(device.tokenHash, tokenHash)) {
      return json({ error: "Urządzenie zostało odłączone." }, 401);
    }
    let body;
    try { body = await request.json(); } catch { return json({ error: "Nieprawidłowe dane." }, 400); }
    const lat = Number(body.lat), lon = Number(body.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return json({ error: "Nieprawidłowe współrzędne." }, 400);
    }
    const now = Date.now();
    await getStore("gps-locations").setJSON("location:pwa:" + id, {
      device: "PWA", trackerId: id.slice(0, 8), name: device.name,
      lat, lon, accuracy: Number.isFinite(Number(body.accuracy)) ? Number(body.accuracy) : null,
      altitude: Number.isFinite(Number(body.altitude)) ? Number(body.altitude) : null,
      velocity: null, battery: null, reportedAt: now, receivedAt: now
    });
    await recordLocationEvent({device:"PWA",trackerId:id.slice(0,8),name:device.name,lat,lon,receivedAt:now});
    device.lastSeenAt = now;
    await db.setJSON("device:" + id, device);
    return json({ ok: true });
  } catch (error) {
    console.error("Could not save PWA location", error);
    return json({ error: "Błąd zapisu lokalizacji." }, 500);
  }
};
