# Gift Exchange Draw (working name)

A web app for monito/monita and Christmas gift-exchange draws. The organizer invites people with personal links, everyone joins with a nickname and a wishlist, and **the draw runs automatically for everyone at the scheduled time**. People who are busy just open their link later to see their pick, so nobody waits for anybody.

## Status

| Step | Scope | State |
| --- | --- | --- |
| 1 | Project setup, database schema, organizer sign-in (email link) | Done |
| 2 | Event creation, settings, co-organizers | Next |
| 3 | Invites, personal links, QR codes, joining (nickname + PIN) | Planned |
| 4 | Wishlist mode and Surprise mode | Planned |
| 5 | Draw engine: exclusions, fallback, dropout repair (test-first) | Planned |
| 6 | Scheduled draw (countdown/first-visit trigger + daily cron) | Planned |
| 7 | Reveal page (tap to reveal) and anonymous Q&A | Planned |
| 8 | Email reminders, exchange day and Santa reveal | Planned |
| 9 | Filipino/English polish, mobile, empty and error states | Planned |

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
src/lib/email.ts         email sending (Resend, or console in development)
src/i18n/                locale routing and request config
messages/                en.json / fil.json translations
drizzle/                 generated SQL migrations
tests/                   Vitest suites and helpers
```

## Key rules enforced by the database

- The draw must be at least 1 hour after joining closes.
- Nobody can be assigned to themselves, and each person has at most one giftee and one giver.
- Assignments, exclusions and messages can only link people from the same event.
- One owner per event, and nicknames are unique within an event.
- Invite tokens, device tokens and PINs are stored only as hashes. Organizer magic-link tokens are hashed too.
