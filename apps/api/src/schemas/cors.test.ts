import { expect, test } from "bun:test";
import { corsOriginsSchema } from "./cors";

test("cross-origin access is opt-in", () => {
  expect(corsOriginsSchema.parse(undefined)).toEqual([]);
  expect(corsOriginsSchema.parse("  ")).toEqual([]);
});

test("normalizes a comma-separated list to browser origins", () => {
  expect(
    corsOriginsSchema.parse("https://Checkout.example:443/, http://[::1]:5173"),
  ).toEqual(["https://checkout.example", "http://[::1]:5173"]);
});

test.each([
  "*",
  "null",
  "https://*.example.com",
  "file://localhost",
  "https://user@checkout.example",
  "https://checkout.example/pay",
  "https://checkout.example/?page",
  "https://checkout.example/#section",
  "http://localhost:invalid",
])("rejects invalid CORS configuration %s", (value) => {
  expect(corsOriginsSchema.safeParse(value).success).toBe(false);
});
