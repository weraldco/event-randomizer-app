import { describe, expect, it } from "vitest";
import { parseServerEnv } from "@/env";
import { createEmailSender, devOutbox } from "@/lib/email";

const valid = {
  NODE_ENV: "development",
  DATABASE_URL: "postgres://user@localhost:5432/app",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
  EMAIL_FROM: "App <noreply@example.com>",
};

describe("parseServerEnv", () => {
  it("accepts a valid development config and treats an empty RESEND_API_KEY as unset", () => {
    const env = parseServerEnv({ ...valid, RESEND_API_KEY: "" });
    expect(env.RESEND_API_KEY).toBeUndefined();
  });

  it("rejects a short auth secret without echoing secret values", () => {
    const secretLookingUrl = "postgres://admin:SuperSecretPw@db.example.com/app";
    expect(() =>
      parseServerEnv({ ...valid, DATABASE_URL: secretLookingUrl, BETTER_AUTH_SECRET: "short" }),
    ).toThrowError(/BETTER_AUTH_SECRET/);
    try {
      parseServerEnv({ ...valid, DATABASE_URL: secretLookingUrl, BETTER_AUTH_SECRET: "short" });
    } catch (e) {
      expect(String(e)).not.toContain("SuperSecretPw");
      expect(String(e)).not.toContain("short");
    }
  });

  it("lets a production build start before email is configured", () => {
    expect(() => parseServerEnv({ ...valid, NODE_ENV: "production" })).not.toThrow();
  });
});

describe("createEmailSender", () => {
  const message = { to: "someone@example.com", subject: "Hi", text: "Hello" };

  it("refuses to fake-send in production when no API key is set", async () => {
    const send = createEmailSender({ apiKey: undefined, from: "x@example.com", nodeEnv: "production" });
    await expect(send(message)).rejects.toThrow(/RESEND_API_KEY/);
    expect(devOutbox).not.toContainEqual(message);
  });

  it("captures emails in the dev outbox outside production", async () => {
    const send = createEmailSender({ apiKey: undefined, from: "x@example.com", nodeEnv: "test" });
    await send(message);
    expect(devOutbox).toContainEqual(message);
  });
});
