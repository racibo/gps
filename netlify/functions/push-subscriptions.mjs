import { getStore } from "@netlify/blobs";
import { timingSafeEqual, createHash } from "node:crypto";

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});
const hash = value => createHash("sha256").update(String(value)).digest("hex");

function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ""));
  const y = Buffer.from(String(b ?? ""));
  return x.length === y.length && timingSafeEqual(x, y);
}

async function authorize(request) {
  const header = request.headers.get("authorization") || "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!supplied) return null;

  const adminToken = process.env.VIEWER_TOKEN || "";
  if (adminToken && safeEqual(supplied, adminToken)) return { deviceId: "admin" };

  const db = getStore("gps-access");
  const tokenHash = hash(supplied);
  const id = await db.get("token:" + tokenHash);
  if (!id) return null;
  const device = await db.get("device:" + id, { type: "json" });
  if (!device || device.revokedAt || !safeEqual(device.tokenHash, tokenHash)) return null;
  return { deviceId: id };
}

export default async request => {
  const identity = await authorize(request);
  if (!identity) return json({ error: "Brak uprawnień." }, 401);

  const publicKey = process.env.VAPID_PUBLIC_KEY || "";
  const privateKey = process.env.VAPID_PRIVATE_KEY || "";
  const subject = process.env.VAPID_SUBJECT || "";

  if (request.method === "GET") {
    return json({ publicKey: publicKey && privateKey && subject ? publicKey : "", configured: !!(publicKey && privateKey && subject) });
  }
  if (request.method !== "POST") return json({ error: "Niedozwolona metoda." }, 405);

  const body = await request.json().catch(() => ({}));
  const sub = body.subscription;
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) return json({ error: "Nieprawidłowa subskrypcja." }, 400);

  const key = "push:" + createHash("sha256").update(sub.endpoint).digest("hex");
  await getStore("gps-access").setJSON(key, { deviceId: identity.deviceId, subscription: sub, createdAt: Date.now() });
  return json({ ok: true });
};
