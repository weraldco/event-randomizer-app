import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import type { RawSettings } from "@/lib/events/rules";
import { createEvent, getEventAccess, type OrganizerIdentity, publishEvent } from "@/lib/events/service";
import { addInvitee, joinEvent, listInvitees, resetPin } from "@/lib/participants/service";
import {
  canEditWishes,
  isOverBudget,
  MAX_HINTS,
  MAX_WISHLIST_ITEMS,
  parseHint,
  parseWish,
  parseWishUrl,
} from "@/lib/participants/wish-rules";
import {
  deleteHint,
  deleteWish,
  listHints,
  listWishes,
  moveHint,
  moveWish,
  saveHint,
  saveWish,
} from "@/lib/participants/wishes";
import { createUser, resetDb } from "../helpers/db";

const NOW = new Date("2026-11-30T00:00:00Z");
const DURING = new Date("2026-12-05T00:00:00Z");
const AFTER_EXCHANGE = new Date("2026-12-20T00:00:00Z");

const form = (overrides: RawSettings = {}): RawSettings => ({
  name: "Office Exchange",
  mode: "wishlist",
  budget: "500",
  currency: "PHP",
  timezone: "Asia/Manila",
  joiningOpensAt: "2026-12-01T09:00",
  joiningClosesAt: "2026-12-10T18:00",
  drawAt: "2026-12-11T18:00",
  exchangeAt: "2026-12-19T17:00",
  ...overrides,
});

const wish = (title: string, extra: Partial<{ url: string; priceMin: string; priceMax: string; chipIn: boolean }> = {}) => ({
  title,
  url: "",
  priceMin: "",
  priceMax: "",
  chipIn: false,
  ...extra,
});

let owner: OrganizerIdentity;

/** A published event with one joined, signed-in person. */
async function setup(mode: "wishlist" | "surprise" = "wishlist") {
  const r = await createEvent(owner, form({ mode }), NOW);
  if (!r.ok) throw new Error("fixture");
  await publishEvent(owner, r.eventId, NOW);
  const added = await addInvitee(owner, r.eventId, { displayName: "Ana", email: "" }, NOW);
  if (!added.ok) throw new Error("fixture");
  const person = (await listInvitees((await getEventAccess(owner, r.eventId))!)).find((p) => p.id === added.id)!;
  const joined = await joinEvent(person.token, { nickname: "Ana", pin: "1234", pinConfirm: "1234" }, "en", DURING);
  if (!joined.ok) throw new Error("fixture");
  const device = async () => joined.deviceToken;
  return { eventId: r.eventId, person, token: person.token, device };
}

beforeEach(async () => {
  await resetDb();
  const u = await createUser({ email: "owner@example.com", emailVerified: true });
  owner = { id: u.id, email: u.email, emailVerified: true };
});
afterAll(closeDb);

describe("wish rules", () => {
  it("accepts http(s) links only, adding https when missing", () => {
    expect(parseWishUrl("")).toEqual({ ok: true, url: null });
    expect(parseWishUrl(" shopee.ph/item?id=1 ")).toEqual({ ok: true, url: "https://shopee.ph/item?id=1" });
    expect(parseWishUrl("http://example.com")).toEqual({ ok: true, url: "http://example.com/" });
    expect(parseWishUrl("shop.example.com:8080/x")).toEqual({ ok: true, url: "https://shop.example.com:8080/x" });
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,<b>x</b>",
      "ftp://example.com/x",
      "https://user:pass@example.com",
      "https://localhost/x",
      "localhost:3000",
      "javascript:1",
      "not a url",
    ]) {
      expect(parseWishUrl(bad), bad).toMatchObject({ ok: false });
    }
    expect(parseWishUrl(`https://example.com/${"a".repeat(2048)}`)).toEqual({ ok: false, error: "tooLong" });
  });

  it("validates title and prices in the event currency", () => {
    expect(parseWish(wish("  Earbuds\n "), "PHP")).toEqual({
      ok: true,
      wish: { title: "Earbuds", url: null, priceMinMinor: null, priceMaxMinor: null, willingToCoverExcess: false },
    });
    expect(parseWish(wish("Lamp", { priceMin: "1,200.50", priceMax: "1500", chipIn: true }), "PHP")).toMatchObject({
      ok: true,
      wish: { priceMinMinor: 120050, priceMaxMinor: 150000, willingToCoverExcess: true },
    });
    expect(parseWish(wish("", { priceMin: "abc", priceMax: "-1" }), "PHP")).toEqual({
      ok: false,
      errors: { title: "required", priceMin: "invalidPrice", priceMax: "invalidPrice" },
    });
    expect(parseWish(wish("x".repeat(201), { priceMin: "500", priceMax: "400" }), "PHP")).toEqual({
      ok: false,
      errors: { title: "tooLong", priceMax: "priceRange" },
    });
    expect(parseWish(wish("Book", { priceMin: "10.5" }), "JPY")).toMatchObject({ ok: false, errors: { priceMin: "invalidPrice" } });
  });

  it("validates hints", () => {
    expect(parseHint("  likes\tcoffee ")).toEqual({ ok: true, text: "likes coffee" });
    expect(parseHint("​ ")).toEqual({ ok: false, error: "required" });
    expect(parseHint("x".repeat(201))).toEqual({ ok: false, error: "tooLong" });
  });

  it("allows editing once published until the exchange day", () => {
    const exchangeAt = new Date("2026-12-19T09:00:00Z");
    expect(canEditWishes({ status: "draft", exchangeAt: null }, DURING)).toBe(false);
    expect(canEditWishes({ status: "published", exchangeAt }, DURING)).toBe(true);
    expect(canEditWishes({ status: "drawn", exchangeAt }, DURING)).toBe(true);
    expect(canEditWishes({ status: "drawn", exchangeAt }, exchangeAt)).toBe(false);
    expect(canEditWishes({ status: "drawn", exchangeAt: null }, AFTER_EXCHANGE)).toBe(true);
    expect(canEditWishes({ status: "completed", exchangeAt: null }, DURING)).toBe(false);
  });

  it("flags items whose cheapest price is above the budget", () => {
    expect(isOverBudget({ priceMinMinor: null, priceMaxMinor: null }, 50000)).toBe(false);
    expect(isOverBudget({ priceMinMinor: 40000, priceMaxMinor: 90000 }, 50000)).toBe(false);
    expect(isOverBudget({ priceMinMinor: null, priceMaxMinor: 60000 }, 50000)).toBe(true);
  });
});

describe("wishlist", () => {
  it("adds, edits, reorders and removes the person's own items", async () => {
    const { person, token, device } = await setup();
    expect(await saveWish(token, device, null, wish("Earbuds", { url: "shopee.ph/x", priceMax: "450" }), DURING)).toEqual({
      ok: true,
    });
    expect(await saveWish(token, device, null, wish("Mug"), DURING)).toEqual({ ok: true });
    let items = await listWishes(person.id);
    expect(items.map((i) => i.title)).toEqual(["Earbuds", "Mug"]);
    expect(items[0]).toMatchObject({ url: "https://shopee.ph/x", priceMaxMinor: 45000 });

    expect(await moveWish(token, device, items[1].id, "up", DURING)).toEqual({ ok: true });
    expect(await moveWish(token, device, items[1].id, "up", DURING)).toEqual({ ok: true }); // already first
    items = await listWishes(person.id);
    expect(items.map((i) => i.title)).toEqual(["Mug", "Earbuds"]);

    expect(await saveWish(token, device, items[0].id, wish("Big mug"), DURING)).toEqual({ ok: true });
    expect(await deleteWish(token, device, items[1].id, DURING)).toEqual({ ok: true });
    expect((await listWishes(person.id)).map((i) => i.title)).toEqual(["Big mug"]);
  });

  it("returns field errors without saving", async () => {
    const { person, token, device } = await setup();
    expect(await saveWish(token, device, null, wish("", { url: "javascript:alert(1)" }), DURING)).toEqual({
      ok: false,
      error: "invalid",
      fieldErrors: { title: "required", url: "invalidUrl" },
    });
    expect(await listWishes(person.id)).toHaveLength(0);
  });

  it(`allows at most ${MAX_WISHLIST_ITEMS} items, even with parallel adds`, async () => {
    const { person, token, device } = await setup();
    const results = await Promise.all(
      Array.from({ length: MAX_WISHLIST_ITEMS + 3 }, (_, i) => saveWish(token, device, null, wish(`Item ${i}`), DURING)),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(MAX_WISHLIST_ITEMS);
    expect(results.filter((r) => !r.ok && r.error === "limitReached")).toHaveLength(3);
    expect(await listWishes(person.id)).toHaveLength(MAX_WISHLIST_ITEMS);
  });

  it("needs a signed-in device, not just the link", async () => {
    const { eventId, person, token, device } = await setup();
    const noDevice = async () => undefined;
    const wrongDevice = async () => "z".repeat(43);
    expect(await saveWish(token, noDevice, null, wish("Mug"), DURING)).toEqual({ ok: false, error: "notSignedIn" });
    expect(await saveWish(token, wrongDevice, null, wish("Mug"), DURING)).toEqual({ ok: false, error: "notSignedIn" });
    expect(await saveWish("x".repeat(43), device, null, wish("Mug"), DURING)).toEqual({ ok: false, error: "notSignedIn" });

    // A PIN reset signs every device out, so the old device can't edit any more.
    expect(await saveWish(token, device, null, wish("Mug"), DURING)).toEqual({ ok: true });
    expect(await resetPin(owner, eventId, person.id)).toEqual({ ok: true });
    expect(await saveWish(token, device, null, wish("Lamp"), DURING)).toEqual({ ok: false, error: "notSignedIn" });
  });

  it("can't touch another person's items", async () => {
    const a = await setup();
    const b = await setup(); // a person in another event, signed in on their own device
    await saveWish(a.token, a.device, null, wish("A's item"), DURING);
    const [item] = await listWishes(a.person.id);
    expect(await saveWish(b.token, b.device, item.id, wish("hijacked"), DURING)).toEqual({ ok: false, error: "notFound" });
    expect(await deleteWish(b.token, b.device, item.id, DURING)).toEqual({ ok: false, error: "notFound" });
    expect(await moveWish(b.token, b.device, item.id, "down", DURING)).toEqual({ ok: false, error: "notFound" });
    expect((await listWishes(a.person.id))[0].title).toBe("A's item");
    // B's device doesn't sign in A.
    expect(await saveWish(a.token, b.device, null, wish("x"), DURING)).toEqual({ ok: false, error: "notSignedIn" });
  });

  it("is closed after the exchange day and in the other mode", async () => {
    const w = await setup("wishlist");
    expect(await saveWish(w.token, w.device, null, wish("Late"), AFTER_EXCHANGE)).toEqual({ ok: false, error: "closed" });
    expect(await saveHint(w.token, w.device, null, "hint", DURING)).toEqual({ ok: false, error: "wrongMode" });
    const s = await setup("surprise");
    expect(await saveWish(s.token, s.device, null, wish("Mug"), DURING)).toEqual({ ok: false, error: "wrongMode" });
  });
});

describe("hints", () => {
  it("adds, edits, reorders and removes hints, up to the limit", async () => {
    const { person, token, device } = await setup("surprise");
    for (let i = 0; i < MAX_HINTS; i++) expect(await saveHint(token, device, null, `hint ${i}`, DURING)).toEqual({ ok: true });
    expect(await saveHint(token, device, null, "one more", DURING)).toEqual({ ok: false, error: "limitReached" });
    expect(await saveHint(token, device, null, " ", DURING)).toEqual({
      ok: false,
      error: "invalid",
      fieldErrors: { text: "required" },
    });

    let hints = await listHints(person.id);
    expect(await moveHint(token, device, hints[0].id, "down", DURING)).toEqual({ ok: true });
    hints = await listHints(person.id);
    expect(hints.slice(0, 2).map((h) => h.text)).toEqual(["hint 1", "hint 0"]);

    expect(await saveHint(token, device, hints[0].id, "likes coffee", DURING)).toEqual({ ok: true });
    expect(await deleteHint(token, device, hints[1].id, DURING)).toEqual({ ok: true });
    expect((await listHints(person.id)).map((h) => h.text)).toEqual(["likes coffee", "hint 2", "hint 3", "hint 4"]);
  });
});

describe("organizer view", () => {
  it("shows how many items each person added, not what they are", async () => {
    const { eventId, token, device } = await setup();
    await saveWish(token, device, null, wish("Secret thing"), DURING);
    await saveWish(token, device, null, wish("Another"), DURING);
    const [row] = await listInvitees((await getEventAccess(owner, eventId))!);
    expect(row.ideas).toBe(2);
    expect(JSON.stringify(row)).not.toContain("Secret thing");
  });
});
