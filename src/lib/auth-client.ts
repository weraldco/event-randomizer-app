import { magicLinkClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/** Browser-side auth client for organizer sign-in and sign-out. */
export const authClient = createAuthClient({
  plugins: [magicLinkClient()],
});
