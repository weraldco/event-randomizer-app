import { betterAuth } from "better-auth";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, db } from "@/db";
import { rateLimit, user, verification } from "@/db/schema";
import { authOptions } from "@/lib/auth/config";
import { devOutbox } from "@/lib/email";
import { MAGIC_LINKS_PER_HOUR } from "@/lib/limits";
import { resetDb } from "../helpers/db";

// Same options as the app, without the Next.js-only cookie plugin.
const auth = betterAuth(authOptions);

const EMAIL = "organizer@example.com";
const CALLBACK = "/en/dashboard";
const ERROR_CALLBACK = "/en/login?error=link";

async function requestLink(metadata?: Record<string, unknown>) {
  await auth.api.signInMagicLink({
    body: { email: EMAIL, callbackURL: CALLBACK, errorCallbackURL: ERROR_CALLBACK, metadata },
    headers: new Headers(),
  });
  const message = devOutbox.at(-1);
  if (!message) throw new Error("no email was sent");
  const link = message.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error("email has no link");
  return { message, token: new URL(link).searchParams.get("token") ?? "" };
}

function verify(token: string) {
  return auth.api.magicLinkVerify({
    query: { token, callbackURL: CALLBACK, errorCallbackURL: ERROR_CALLBACK },
    headers: new Headers(),
    asResponse: true,
  });
}

const sessionCookie = (res: Response) =>
  res.headers
    .getSetCookie()
    .find((c) => /session_token=[^;]+/.test(c))
    ?.split(";")[0];

beforeEach(async () => {
  await resetDb();
  devOutbox.length = 0;
});
afterAll(closeDb);

describe("organizer magic-link sign-in", () => {
  it("emails a link, signs the organizer in, and creates their account", async () => {
    const { message, token } = await requestLink();
    expect(message.to).toBe(EMAIL);
    expect(token.length).toBeGreaterThan(16);

    const res = await verify(token);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain(CALLBACK);

    const cookie = sessionCookie(res);
    expect(cookie).toBeDefined();

    const session = await auth.api.getSession({ headers: new Headers({ cookie: cookie ?? "" }) });
    expect(session?.user.email).toBe(EMAIL);
    expect(await db.select().from(user)).toHaveLength(1);
  });

  it("stores only a hash of the token", async () => {
    const { token } = await requestLink();
    const rows = await db.select().from(verification);
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("works only once", async () => {
    const { token } = await requestLink();
    expect(sessionCookie(await verify(token))).toBeDefined();

    const second = await verify(token);
    expect(sessionCookie(second)).toBeUndefined();
    expect(second.headers.get("location")).toContain("error");
  });

  it("rejects a made-up token", async () => {
    const res = await verify("not-a-real-token");
    expect(sessionCookie(res)).toBeUndefined();
    expect(res.headers.get("location")).toContain("error");
  });

  it("rate-limits sign-in requests per IP using database storage (production setting)", async () => {
    const limited = betterAuth({ ...authOptions, rateLimit: { enabled: true, storage: "database" } });
    const send = (ip: string, email = EMAIL) =>
      limited.handler(
        new Request("http://localhost:3000/api/auth/sign-in/magic-link", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "http://localhost:3000",
            "x-vercel-forwarded-for": ip,
          },
          body: JSON.stringify({ email, callbackURL: CALLBACK }),
        }),
      );

    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await send("203.0.113.7")).status);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses[5]).toBe(429);

    // A different IP is not affected (different address too, so the
    // per-address limit, tested separately, doesn't kick in).
    expect((await send("203.0.113.8", "someone-else@example.com")).status).toBe(200);
    // Counters live in Postgres, so they survive across serverless instances.
    expect(await db.select().from(rateLimit)).not.toHaveLength(0);
  });

  it(`sends at most ${MAGIC_LINKS_PER_HOUR} links per email address per hour, from any IP`, async () => {
    for (let i = 0; i < MAGIC_LINKS_PER_HOUR; i++) await requestLink();
    const sent = devOutbox.length;
    const blocked = await auth.api
      .signInMagicLink({ body: { email: EMAIL, callbackURL: CALLBACK }, headers: new Headers() })
      .then(
        () => null,
        (e: { statusCode?: number }) => e,
      );
    expect(blocked?.statusCode).toBe(429);
    expect(devOutbox.length).toBe(sent);
    // "+tag" variants of the same inbox share the limit.
    const variant = await auth.api
      .signInMagicLink({ body: { email: "organizer+again@example.com", callbackURL: CALLBACK }, headers: new Headers() })
      .then(
        () => null,
        (e: { statusCode?: number }) => e,
      );
    expect(variant?.statusCode).toBe(429);
    // A different address is unaffected.
    await expect(
      auth.api.signInMagicLink({ body: { email: "other@example.com", callbackURL: CALLBACK }, headers: new Headers() }),
    ).resolves.toBeDefined();
  });

  it("sends the email in Filipino when asked, and falls back to English for unknown locales", async () => {
    const fil = await requestLink({ locale: "fil" });
    expect(fil.message.subject).toBe("Ang iyong sign-in link");

    const unknown = await requestLink({ locale: "<script>" });
    expect(unknown.message.subject).toBe("Your sign-in link");
  });
});
