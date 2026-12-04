/**
 * Invite links, device tokens and PINs. Node's built-in crypto only.
 *
 * - Invite tokens are HMAC(secret, participantId:version). The organizer page can
 *   show a person's link again at any time without the database storing it; the
 *   database keeps only SHA-256(token) for lookup. Changing BETTER_AUTH_SECRET
 *   changes every invite link.
 * - Device tokens are random and stored only as SHA-256.
 * - PINs are 4 digits, so they are hashed with scrypt and a per-PIN salt, and
 *   guarded by a lockout after repeated wrong tries.
 */
import { createHash, createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { env } from "@/env";

const inviteKey = Buffer.from(hkdfSync("sha256", env.BETTER_AUTH_SECRET, "", "gift-exchange:invite-links:v1", 32));

/** The personal link token for a participant (43 URL-safe characters). */
export function inviteToken(participantId: string, version: number): string {
  return createHmac("sha256", inviteKey).update(`${participantId}:${version}`).digest("base64url");
}

export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A fresh random device token (43 URL-safe characters). */
export function newDeviceToken(): string {
  return randomBytes(32).toString("base64url");
}

export const PIN_PATTERN = /^\d{4}$/;

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 } as const;

function scryptAsync(pin: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(pin, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

/** Returns "scrypt$<salt>$<hash>" (base64url). */
export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(pin, salt);
  return `scrypt$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const [scheme, saltText, hashText] = stored.split("$");
  if (scheme !== "scrypt" || !saltText || !hashText) return false;
  const expected = Buffer.from(hashText, "base64url");
  const actual = await scryptAsync(pin, Buffer.from(saltText, "base64url"));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
