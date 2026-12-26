import { getStore } from "@netlify/blobs";
import { timingSafeEqual } from "node:crypto";

function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ""));
  const right = Buffer.from(String(b ?? ""));
  return left.length === right.length && timingSafeEqual(left, right);
}

export default async (request) => {
  if (request.method !== "GET") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
  }

  const expectedToken = process.env.VIEWER_TOKEN;
  if (!expectedToken) return new Response("Server is not configured", { status: 503 });

  const authorization = request.headers.get("authorization") || "";
  const suppliedToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!safeEqual(suppliedToken, expectedToken)) {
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
    return new Response(JSON.stringify(locations.filter(Boolean)), {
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
