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
  const db = getStore({ name: "gps-access", consistency: "strong" });
  const tokenHash = hash(token);
  const id = await db.get("token:" + tokenHash);
  if (!id) return null;
  const device = await db.get("device:" + id, { type: "json" });
  if (!device || device.revokedAt || !equal(device.tokenHash, tokenHash)) return null;
  return { db, device };
}

export default async request => {
  if (!["GET", "PATCH"].includes(request.method)) return json({ error: "Niedozwolona metoda." }, 405);
  try {
    const identity = await authenticate(request);
    if (!identity) return json({ error: "Brak uprawnień lub urządzenie zostało odłączone." }, 401);
    const { db, device } = identity;
    if (request.method === "GET") {
      const location = await getStore({ name: "gps-locations", consistency: "strong" }).get("location:pwa:" + device.id, { type: "json" });
      return json({ device: {
        id: device.id,
        name: device.name,
        platform: device.platform,
        createdAt: device.createdAt || null,
        lastSeenAt: location?.receivedAt || device.lastSeenAt || null
      }});
    }
    const body = await request.json().catch(() => ({}));
    const name = String(body.name || "").trim();
    if (!name || name.length > 48) return json({ error: "Nazwa musi mieć od 1 do 48 znaków." }, 400);
    device.name = name;
    device.updatedAt = Date.now();
    await db.setJSON("device:" + device.id, device);
    return json({ ok: true, device: { id: device.id, name: device.name, platform: device.platform } });
  } catch (error) {
    console.error("GPS device profile failed", error);
    return json({ error: "Nie udało się odczytać lub zapisać ustawień urządzenia." }, 500);
  }
};
