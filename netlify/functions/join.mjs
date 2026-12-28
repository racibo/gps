import { getStore } from "@netlify/blobs";
import { createHash, randomBytes, randomUUID } from "node:crypto";

const hash = (value) => createHash("sha256").update(String(value)).digest("hex");
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
});
export default async (request) => {
  if (request.method !== "POST") return json({ error: "Niedozwolona metoda." }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Nieprawidłowe dane." }, 400); }
  const inviteToken = String(body.token || "");
  const owntracks = body.platform === "OwnTracks";
  const name = String(body.name || "").trim().slice(0, 48);
  if (!/^[A-Za-z0-9_-]{30,100}$/.test(inviteToken) || !name) {
    return json({ error: "Link zaproszenia lub nazwa urządzenia są nieprawidłowe." }, 400);
  }
  const db = getStore("gps-access");
  const inviteKey = "invite:" + hash(inviteToken);
  try {
    const invite = await db.get(inviteKey, { type: "json" });
    if (!invite || invite.usedAt || invite.expiresAt < Date.now()) {
      return json({ error: "Zaproszenie jest nieaktualne lub zostało już wykorzystane. Poproś o nowy kod QR." }, 410);
    }
    // Consume the invitation before issuing credentials; the token is never stored in clear text.
    invite.usedAt = Date.now();
    await db.setJSON(inviteKey, invite);

    const id = randomUUID();
    const deviceToken = randomBytes(32).toString("base64url");
    const tokenHash = hash(deviceToken);
    const now = Date.now();
    await db.setJSON("device:" + id, {
      id, name, tokenHash, createdAt: now, lastSeenAt: null, platform: owntracks ? "OwnTracks" : "PWA", revokedAt: null
    });
    await db.set("token:" + tokenHash, id);
    return json({ ok: true, deviceToken, deviceId: id, name });
  } catch (error) {
    console.error("GPS invitation acceptance failed", error);
    return json({ error: "Nie udało się dołączyć. Spróbuj ponownie." }, 500);
  }
};
