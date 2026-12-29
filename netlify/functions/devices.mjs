import { getStore } from "@netlify/blobs";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

const store = () => getStore({ name: "gps-access", consistency: "strong" });
const hash = (value) => createHash("sha256").update(String(value)).digest("hex");
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});
function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ""));
  const y = Buffer.from(String(b ?? ""));
  return x.length === y.length && timingSafeEqual(x, y);
}
function isAdmin(request) {
  const expected = process.env.VIEWER_TOKEN || "";
  const authorization = request.headers.get("authorization") || "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  return Boolean(expected && safeEqual(supplied, expected));
}
export default async (request) => {
  if (!isAdmin(request)) return json({ error: "Brak uprawnień." }, 401);
  const db = store();
  try {
    if (request.method === "GET") {
      const listed = await db.list({ prefix: "device:" });
      const locationStore = getStore({ name: "gps-locations", consistency: "strong" });
      const devices = (await Promise.all(listed.blobs.map(async (item) => {
        const device = await db.get(item.key, { type: "json" });
        if (!device || device.revokedAt) return null;
        const location = await locationStore.get("location:pwa:" + device.id, { type: "json" });
        return { id: device.id, name: device.name, createdAt: device.createdAt, lastSeenAt: location?.receivedAt || device.lastSeenAt || null, platform: device.platform, visibleTo: Array.isArray(device.visibleTo) ? device.visibleTo : [] };
      }))).filter(Boolean);
      return json({ devices });
    }
    if (request.method === "POST") {
      const inviteToken = randomBytes(32).toString("base64url");
      const now = Date.now();
      await db.setJSON("invite:" + hash(inviteToken), {
        createdAt: now, expiresAt: now + 24 * 60 * 60 * 1000, usedAt: null
      });
      return json({ token: inviteToken, expiresAt: now + 24 * 60 * 60 * 1000 });
    }
    if (request.method === "PATCH") {
      const body = await request.json().catch(() => ({}));
      const id = String(body.deviceId || "");
      const name = String(body.name || "").trim();
      if (!/^[a-f0-9-]{36}$/i.test(id)) return json({ error: "Nieprawidłowe urządzenie." }, 400);
      if (!name || name.length > 48) return json({ error: "Nazwa musi mieć od 1 do 48 znaków." }, 400);
      const device = await db.get("device:" + id, { type: "json" });
      if (!device || device.revokedAt) return json({ error: "Urządzenie nie istnieje." }, 404);
      device.name = name;
      if (Array.isArray(body.visibleTo)) {
        const allowed = new Set((await db.list({ prefix: "device:" })).blobs.map(item => item.key.slice("device:".length)));
        device.visibleTo = [...new Set(body.visibleTo.map(String).filter(target => target !== id && allowed.has(target)))];
      }
      device.updatedAt = Date.now();
      await db.setJSON("device:" + id, device);
      return json({ ok: true, id, name, visibleTo: device.visibleTo || [] });
    }
    if (request.method === "DELETE") {
      const body = await request.json().catch(() => ({}));
      const id = String(body.deviceId || "");
      if (!/^[a-f0-9-]{36}$/i.test(id)) return json({ error: "Nieprawidłowe urządzenie." }, 400);
      const device = await db.get("device:" + id, { type: "json" });
      if (!device || device.revokedAt) return json({ error: "Urządzenie nie istnieje." }, 404);
      await db.delete("token:" + device.tokenHash);
      await db.delete("device:" + id);
      await getStore("gps-locations").delete("location:pwa:" + id);
      return json({ ok: true });
    }
    return json({ error: "Niedozwolona metoda." }, 405);
  } catch (error) {
    console.error("GPS device management failed", error);
    return json({ error: "Błąd magazynu danych." }, 500);
  }
};
