# Gift Exchange Draw (working name)

A web app for monito/monita and Christmas gift-exchange draws. The organizer invites people with personal links, everyone joins with a nickname and a wishlist, and **the draw runs automatically for everyone at the scheduled time**. People who are busy just open their link later to see their pick, so nobody waits for anybody.

## Status

| Step | Scope | State |
| --- | --- | --- |
| 1 | Project setup, database schema, organizer sign-in (email link) | Done |
| 2 | Event creation, settings, co-organizers | Done (PR #1) |
| 3 | Invites, personal links, QR codes, joining (nickname + PIN) | Done (PR #3) |
| 4 | Wishlist mode and Surprise mode | Done (PR #4) |
| 5 | Draw engine: exclusions, fallback, dropout repair (test-first) | Done (on `feat/05-draw`) |
| 6 | Scheduled draw (countdown/first-visit trigger + daily cron) | Done (`feat/06-scheduling`) |
| 7 | Reveal page (tap to reveal) and anonymous Q&A | Done (`feat/07-reveal`) |
| 8 | Email reminders, exchange day and Santa reveal | Done (`feat/08-reminders`) |
| 9 | Filipino/English polish, mobile, empty and error states | Done (`feat/09-polish`) |

Open item: **email domain** for Resend is still to follow. Until it's set, emails are printed to the dev server console, and production refuses to send.

## Stack

Next.js 16 (App Router, Cache Components) · TypeScript · Tailwind + shadcn/ui (Base UI) · Postgres with Drizzle ORM (`postgres` driver) · Better Auth (magic links, organizers only) · Resend · next-intl (`/en`, `/fil`) · Vitest.

## Local setup

Requirements: Node 24, pnpm 10, a local Postgres.

```bash
pnpm install
createdb event_randomizer_dev
createdb event_randomizer_test
cp .env.example .env.local   # then fill in DATABASE_URL and BETTER_AUTH_SECRET (openssl rand -base64 32)
pnpm db:migrate              # applies drizzle/ migrations to the dev database
pnpm dev                     # http://localhost:3000
```

To sign in as an organizer locally, enter any email on `/en/login`. The sign-in link is printed in the `pnpm dev` terminal.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` / `pnpm build` / `pnpm start` | Run, build, serve |
| `pnpm typecheck` | TypeScript check |
| `pnpm lint` | ESLint |
| `pnpm test` | Vitest. Uses `.env.test` and **refuses to run unless the database name ends in `_test`**. Migrations are applied automatically. |
| `pnpm db:generate --name <name>` | Create a migration from schema changes in `src/db/schema/` |
| `pnpm db:migrate` | Apply migrations (dev database by default; `DRIZZLE_ENV_FILE=.env.test` for the test database) |

## Project layout

```
src/app/[locale]/        pages (every URL is prefixed with /en or /fil)
src/app/api/auth/        Better Auth endpoints
src/db/schema/           Drizzle tables (auth.ts = Better Auth, app.ts = domain)
src/lib/auth/            auth config, Next.js auth instance, session helpers
src/lib/events/          event rules (pure), time zones, money, and the access-checked service
src/lib/draw/            the draw (pure logic), exclusion rules, running the draw, dropouts
src/lib/participants/    invite links, PINs, device sign-in, the people service, and wishlists/hints
src/lib/text.ts          shared cleanup for single-line user text
src/lib/email.ts         email sending (Resend, or console in development)
src/i18n/                locale routing and request config
messages/                en.json / fil.json translations
drizzle/                 generated SQL migrations
tests/                   Vitest suites and helpers
```

## Event rules (step 2)

- Events start as drafts. Publishing needs the joining deadline and draw time to still be ahead.
- What can be edited: everything in a draft; before the draw, everything except mode and currency (and the joining-open time once joining has opened); after the draw, only name, description, exchange day and reveal.
- Dates are typed in the event's time zone and stored in UTC.
- The owner can add up to 3 co-organizers by email. They're linked when they first sign in with that (verified) email. Co-organizers can edit and publish, but can't delete the event or manage organizers.
- All event access goes through `src/lib/events/service.ts`, which checks the caller's role in the database. Anyone else gets "not found".

## People and joining (step 3)

- Organizers (owner and co-organizers) add people by name, with an optional email. Each person gets a personal link `/{en|fil}/j/<token>`, which organizers can copy, show as a QR code, or email (published events only).
- Links are derived from `BETTER_AUTH_SECRET` (HMAC of the person's id and a version number), so they can be shown again at any time; the database stores only a hash. "New link" bumps the version and the old link stops working. **Changing `BETTER_AUTH_SECRET` changes every invite link.**
- While joining is open, the link asks for a nickname (unique within the event, ignoring case and spacing) and a 4-digit PIN. That device stays signed in through an http-only cookie for 180 days (at most 10 devices per person).
- On another device the link asks for the PIN. Every 5 wrong tries in a row lock PIN entry, for 15 minutes at first and doubling each time (up to a day).
- An organizer can reset a person's PIN: all their devices are signed out, and the next person to open their link chooses a new PIN.
- People can be added and removed until the draw is recorded. Invite pages send `Referrer-Policy: no-referrer` and are kept out of search engines.

## Wishlists and hints (step 4)

- In **Wishlist mode**, each person keeps a wishlist on their personal page: up to 10 items, each with a title (up to 200 characters), an optional link and an optional price range in the event currency. Items priced above the budget are marked "Over budget", and the person can tick "I'll chip in for the difference".
- In **Surprise mode**, each person can leave up to 5 short hints for their Santa (up to 200 characters each).
- Items and hints can be added, edited, removed and reordered once the event is published, until the exchange day (with no cutoff if there's no exchange day). The giver sees them after the draw (step 7).
- Every change needs the personal link **and** a device signed in for that person; the link alone can't edit anything. Each change locks the person's row, so the limits hold even with parallel requests.
- Links must be http or https (no embedded username or password), up to 2048 characters. "shopee.ph/…" is saved as `https://shopee.ph/…`. They open in a new tab with `rel="noopener noreferrer nofollow ugc"`, and the server never fetches them.
- Organizers see only how many items or hints each person has added, never what they are.

## The draw (step 5)

- **The logic** (`src/lib/draw/draw.ts`) is pure and tested with thousands of random cases. Nobody draws themselves, nobody draws someone they're excluded with (either direction), and everyone gives to one person and receives from one person. It uses `node:crypto` randomness.
- **One big circle** (A→B→C→…→A) is preferred. If the exclusion rules rule that out, it falls back to several smaller circles (as small as two people drawing each other). If even that is impossible there's no draw.
- **Exclusion rules**: organizers pick two people who must not draw each other (couples, housemates). Up to 50 per event, editable until the draw. A rule is refused if it would leave no valid draw for the people invited so far (this check waits until there are 3 people).
- **Running the draw** (`runDraw`) locks the event and records the pairs once, even if triggered several times at once. Only people who joined are included. The scheduled trigger comes in step 6; until then only tests and scripts call it.
- **If the draw can't run** (fewer than 3 people joined, or the rules make it impossible) the event stays undrawn and the organizer panel says why. A published event that is past its draw time but undrawn stays editable: add people, remove rules, or move the joining and draw dates (joining reopens until the new deadline).
- **Organizers never see who drew whom**, only whether the draw is ready and, afterwards, how many people were drawn.
- **Dropouts after the draw**: an organizer can remove someone until the exchange day (no cutoff if there isn't one), as long as at least 3 people stay. Usually only the giver of the person who left changes (A→B→C becomes A→C). If a rule forbids that, the shortest chain of changes that works is used. The changed givers get `reassignedAt`, which step 7 uses for "your giftee changed" and step 8 for email. If the rules leave no valid repair, the removal is refused and nothing changes.

## Abuse limits

Set in `src/lib/limits.ts` and counted in the `action_limits` table, so deleting an event doesn't reset them:

- 20 co-organizer invitation emails per organizer per rolling 24 hours (counted per email sent, so re-inviting the same person still counts).
- 20 upcoming events (drafts plus published events not yet drawn) per owner.
- 100 people per event, and 100 invitation emails to people per organizer per rolling 24 hours (copying links and QR codes are unlimited).
- 20 join or PIN submissions per personal link per hour (PIN hashing is deliberately slow, so this stops one link from keeping the server busy; fake links are turned away before any hashing).
- 5 sign-in links per inbox per hour (`name+tag@` variants and Gmail dot variants count as the same inbox), on top of the per-IP limit Better Auth applies in production.

Old counters are cleared by `pruneExpiredQuotas()`, which the daily cron will call (step 6). Known trade-off: anyone can use up an address's 5 sign-in links for an hour.

## Before launch

Not needed for local development, but required before real people use the app:

- **Email domain**: set up a sending domain in Resend (SPF, DKIM, DMARC) and set `RESEND_API_KEY` and `EMAIL_FROM` in production. Without a key, development only logs emails to the console and production refuses to send (sign-in won't work).
- **Per-recipient email limit**: add a cap on emails to any one address across all organizers (proposed: 5 per address per day, counting co-organizer and participant invitations, keyed by `inboxKey()`), so the app can't be used to flood someone's inbox. Do this together with the email domain.
- **Database**: provision Neon Postgres, set `DATABASE_URL` in production, and run `pnpm db:migrate` against it.
- **Secrets**: set a strong, unique `BETTER_AUTH_SECRET` in production and never rotate it casually (it changes every invite link), and set `BETTER_AUTH_URL` to the public URL.

## Key rules enforced by the database

- The draw must be at least 1 hour after joining closes.
- Nobody can be assigned to themselves, and each person has at most one giftee and one giver.
- Assignments, exclusions and messages can only link people from the same event.
- One owner per event, and nicknames are unique within an event.
- Event names are 1–120 characters and descriptions at most 1,000.
- Invite tokens and device tokens are stored only as SHA-256 hashes; PINs as salted scrypt hashes. Organizer magic-link tokens are hashed too.

## Scheduled draw (step 6)

The draw starts by itself at the draw time, through two triggers that both end in `runDraw` (which locks the event, so running it twice is harmless):

- **First visit:** anyone opening their personal link (or the organizer opening the event page) after the draw time starts the draw. The page shows a live countdown before that. An event that can't be drawn (too few people, impossible rules) is retried at most once a minute.
- **Daily cron:** `/api/cron/daily` (schedule in `vercel.json`, 16:00 UTC) draws every due event, at most 50 per run, and deletes old rate-limit counters.

The cron endpoint needs `Authorization: Bearer <CRON_SECRET>`. Vercel sends this automatically when `CRON_SECRET` is set in the project's environment variables. Without a secret, every request is refused.

**Before launch:** set `CRON_SECRET` (at least 32 characters, e.g. `openssl rand -base64 32`) in Vercel for Production.

## Reveal and anonymous Q&A (step 7)

After the draw, a signed-in device on a personal link sees **Tap to reveal**. The pick (and that person's wishlist or hints) is fetched only when tapped and is never part of the page itself, so a reload hides it again. Organizers have no access to it.

- **Q&A:** a giver can ask their giftee questions and the giftee can answer; neither sees a name ("your giftee" / "your Santa"). Messages are 1,000 characters at most, 20 per side of a pair per day, and open from the draw until the exchange day.
- **Dropouts:** if a dropout changes someone's pick, they see a "your giftee changed" note until they tap Got it (`assignments.reassignment_acked_at`, migration `0005`). A changed pick starts a fresh conversation.

## Reminders and Santa reveal (step 8)

- **Reminder emails** go out from the daily cron (after the day's draws): joining closes soon (last 24h, only people who haven't joined), draw done, giftee changed, exchange day (the exchange's calendar day in the event's time zone), Santa reveal, and two organizer notices (draw done, draw couldn't run). Only people with an email get them. No email ever names a giftee or a Santa; it only links to the person's own page.
- **Once only:** each email claims a key in `notification_log` first. A failed send releases it and is retried next run; an address that keeps failing while others succeed is given up on after 3 tries. At most 80 emails per run (the rest go out the next day); a run stops after 5 failures in a row (provider down or email not configured: nothing is marked, so it all retries later).
- **Timing:** Vercel Hobby runs the cron once a day (16:00 UTC), so emails arrive that day, not at the exact minute. Morning exchanges in the Americas may miss the exchange-day email (the cron runs after the event time).
- **Santa reveal:** with reveal on and the reveal time passed, each person gets a "Who was your Santa?" tap-to-reveal on their page (same link + signed-in device rules; the name is fetched on tap, never in the page). The event form warns if the reveal is set before the exchange day.
- **Before launch:** set a real `RESEND_API_KEY`/domain, or reminders fail in production by design (it never pretends an email was sent).

## Polish (step 9)

- **Error pages:** a localized "Try again" page for any failure, a quieter one for personal links (no details about the link, person or pick), and a bilingual last-resort page. Errors are never printed to the user.
- **Completed events:** the daily cron marks a drawn event `completed` one day after its exchange day (events with no exchange day stay open). That closes wishlist edits, messages, dropouts and rule changes.
- **Rules after the draw:** organizers can remove (never add) "must not draw each other" rules until the exchange day, so a dropout the rules refused isn't a dead end. Existing pairs never change.
- **Joined emoji** (families, flags) keep their joiner in names and messages; a joiner anywhere else is still stripped.
- **Touch screens:** buttons and fields are at least 44px tall on touch devices.
- **Filipino:** one word for the draw ("bunutan") across the app and emails.
- **Checked in a real browser:** the step 6 countdown and first-visit draw (the countdown ticks and, at zero, the draw runs and the page updates by itself).

## 3D reveal (step 11)

- **Envelope and gift box:** tapping "Tap to reveal" opens a 3D envelope (flap opens, a card slides out with the name); "Who was your Santa?" uses the same envelope. After the name, the wishlist (or hints) sits in a gift box whose lid lifts off when tapped. "Hide" re-seals; replays are shorter.
- **Built with** three.js through react-three-fiber, with simple shapes made in code (no model files). The 3D code downloads only when someone taps (or points at the button), so the page itself stays light.
- **Privacy is unchanged:** the 3D canvas is decorative and hidden from screen readers. The name, wishlist and hints are normal text laid over it, fetched only on tap, and never part of the page, the 3D scene or the bundle.
- **Plain fallback:** people who asked for reduced motion, devices without WebGL, very low-powered devices (2 CPU cores or fewer) and any 3D load failure get the plain reveal (the content just appears).
- **Later:** a modeled `.glb` envelope or box (Blender) can replace the code-built shapes without changing the animation; Remotion was left out (it renders video, not in-app reveals).
