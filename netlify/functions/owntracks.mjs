import { getStore } from "@netlify/blobs";
import { timingSafeEqual } from "node:crypto";

function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ""));
  const right = Buffer.from(String(b ?? ""));
  return left.length === right.length && timingSafeEqual(left, right);
}

function unauthorized() {
  return new Response("Unauthorized", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="GPS OwnTracks"',
      "Cache-Control": "no-store"
    }
  });
}

export default async (request) => {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
  }

  const expectedUser = process.env.OWNTRACKS_USER;
  const expectedPassword = process.env.OWNTRACKS_PASSWORD;
  if (!expectedUser || !expectedPassword) {
    return new Response("Server is not configured", { status: 503 });
  }

  const authorization = request.headers.get("authorization") || "";
  if (!authorization.startsWith("Basic ")) return unauthorized();

  let suppliedUser = "";
  let suppliedPassword = "";
  try {
    const decoded = Buffer.from(authorization.slice(6), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    if (separator < 0) return unauthorized();
    suppliedUser = decoded.slice(0, separator);
    suppliedPassword = decoded.slice(separator + 1);
  } catch {
    return unauthorized();
  }

  if (!safeEqual(suppliedUser, expectedUser) || !safeEqual(suppliedPassword, expectedPassword)) {
    return unauthorized();
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return new Response("Expected JSON", { status: 400 });
  }

  // OwnTracks HTTP mode sends a JSON object; location reports use _type=location.
  if (!payload || payload._type !== "location") {
    return new Response("Ignored: not a location report", { status: 200 });
  }

  const lat = Number(payload.lat);
  const lon = Number(payload.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return new Response("Invalid coordinates", { status: 400 });
  }

  const device = String(payload.device || "unknown").slice(0, 64);
  const trackerId = String(payload.tid || "na").slice(0, 8);
  const key = `location:${device}:${trackerId}`;
  const location = {
    device,
    trackerId,
    lat,
    lon,
    accuracy: Number.isFinite(Number(payload.acc)) ? Number(payload.acc) : null,
    altitude: Number.isFinite(Number(payload.alt)) ? Number(payload.alt) : null,
    velocity: Number.isFinite(Number(payload.vel)) ? Number(payload.vel) : null,
    battery: Number.isFinite(Number(payload.batt)) ? Number(payload.batt) : null,
    reportedAt: Number.isFinite(Number(payload.tst)) ? Number(payload.tst) * 1000 : Date.now(),
    receivedAt: Date.now()
  };

  try {
    const store = getStore("gps-locations");
    await store.setJSON(key, location);
    return new Response("OK", { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Could not save OwnTracks location", error);
    return new Response("Storage error", { status: 500 });
  }
};
