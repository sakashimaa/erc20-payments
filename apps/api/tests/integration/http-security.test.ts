import { expect, test } from "bun:test";
import { createApp } from "../../src/api/app";
import { createDeps } from "../helpers/deps";

const origin = "https://checkout.example";
const app = createApp(createDeps({ corsAllowedOrigins: [origin] }));

test("preflight advertises the API methods and request headers", async () => {
  const response = await app.request("/api/checkout-sessions", {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
  });

  expect(response.status).toBe(204);
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
  expect(
    response.headers.get("Access-Control-Allow-Methods")?.split(","),
  ).toEqual(["GET", "HEAD", "POST"]);
  expect(
    response.headers.get("Access-Control-Allow-Headers")?.split(","),
  ).toEqual(["Authorization", "Content-Type"]);
  expect(response.headers.has("Access-Control-Allow-Credentials")).toBe(false);
  expect(response.headers.get("Vary")).toContain("Origin");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
});

test("allowed origins can read authentication errors", async () => {
  const response = await app.request("/api/merchants", {
    method: "POST",
    headers: { Origin: origin },
  });

  expect(response.status).toBe(401);
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("X-Frame-Options")).toBe("DENY");
  expect(response.headers.get("Content-Security-Policy")).toContain(
    "default-src 'none'",
  );
});

test.each(["https://checkout.example.other", "null"])(
  "omits CORS permission for %s",
  async (otherOrigin) => {
    const response = await app.request("/health", {
      method: "OPTIONS",
      headers: { Origin: otherOrigin, "Access-Control-Request-Method": "GET" },
    });

    expect(response.headers.has("Access-Control-Allow-Origin")).toBe(false);
  },
);

test("empty allowlist and production HSTS apply even on a 404", async () => {
  const production = createApp(createDeps({ enableHsts: true }));
  const response = await production.request("/missing", {
    headers: { Origin: origin },
  });

  expect(response.status).toBe(404);
  expect(response.headers.has("Access-Control-Allow-Origin")).toBe(false);
  expect(response.headers.get("Strict-Transport-Security")).toBe(
    "max-age=15552000",
  );

  const local = await app.request("/missing");
  expect(local.headers.has("Strict-Transport-Security")).toBe(false);
  expect(local.headers.has("Access-Control-Allow-Origin")).toBe(false);
});
