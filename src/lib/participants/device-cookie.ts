import { cookies } from "next/headers";
import { env } from "@/env";
import { DEVICE_SESSION_MS } from "./service";

/**
 * One http-only cookie per person, holding a random device token (the
 * database stores only its hash). Setting or deleting it only works inside a
 * Server Action or Route Handler.
 */
const cookieName = (participantId: string) => `gx_d_${participantId}`;

export async function readDeviceToken(participantId: string): Promise<string | undefined> {
  return (await cookies()).get(cookieName(participantId))?.value;
}

export async function setDeviceCookie(participantId: string, token: string): Promise<void> {
  (await cookies()).set(cookieName(participantId), token, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(DEVICE_SESSION_MS / 1000),
  });
}

export async function clearDeviceCookie(participantId: string): Promise<void> {
  (await cookies()).delete(cookieName(participantId));
}
