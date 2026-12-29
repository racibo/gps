import { getStore } from "@netlify/blobs";
import { createHash, timingSafeEqual } from "node:crypto";

function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ""));
  const right = Buffer.from(String(b ?? ""));
  return left.length === right.length && timingSafeEqual(left, right);
}

export default async (request) => {
  if (request.method !== "GET") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
  }

  const expectedToken = process.env.VIEWER_TOKEN || "";
  const authorization = request.headers.get("authorization") || "";
  const suppliedToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const isAdmin = Boolean(expectedToken && safeEqual(suppliedToken, expectedToken));
  let authorized = isAdmin;
  let requestingDevice = null;
  if (!authorized && suppliedToken) {
    const access = getStore("gps-access");
    const tokenHash = createHash("sha256").update(String(suppliedToken)).digest("hex");
    const deviceId = await access.get("token:" + tokenHash);
    if (deviceId) {
      const device = await access.get("device:" + deviceId, { type: "json" });
      authorized = Boolean(device && !device.revokedAt && safeEqual(device.tokenHash, tokenHash));
      if (authorized) requestingDevice = device;
    }
  }
  if (!authorized) {
    return new Response("Unauthorized", {
      status: 401,
      headers: { "WWW-Authenticate": "Bearer", "Cache-Control": "no-store" }
    });
  }

  try {
    const store = getStore("gps-locations");
    const listed = await store.list({ prefix: "location:" });
    const locations = await Promise.all(
      listed.blobs.map(async (blob) => store.get(blob.key, { type: "json" }))
    );
    let visibleIds = new Set();
    if (requestingDevice) {
      visibleIds.add(requestingDevice.id);
      const access = getStore({ name: "gps-access", consistency: "strong" });
      const devices = await access.list({ prefix: "device:" });
      for (const blob of devices.blobs) {
        const source = await access.get(blob.key, { type: "json" });
        if (source && !source.revokedAt && Array.isArray(source.visibleTo) && source.visibleTo.includes(requestingDevice.id)) visibleIds.add(source.id);
      }
    }
    const visibleLocations = isAdmin ? locations.filter(Boolean) : locations.filter(item => item && visibleIds.has(String(item.trackerId || "")));
    return new Response(JSON.stringify(visibleLocations), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    console.error("Could not read GPS locations", error);
    return new Response("Storage error", { status: 500 });
  }
};
