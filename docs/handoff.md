# Handoff

## Branch
`feat/class-bookings`, created from `main` (Phase 1 is merged there). All Phase 2 work is uncommitted.

## What was built
- Idempotent booking: `POST /api/classes/[id]/bookings` with an `Idempotency-Key` header and no body. It replaces `bookAction`.
- `idempotency_keys` table, `pnpm db:cleanup`, and a booking limit of 30 requests per member per 15 minutes.
- Cancellation now takes the same class lock as booking.
- UI from `app/prototype/*.png`: theme, sidebar, 7-day schedule, seat bars, outcome cards, restyled sign-in and other pages, read-only Profile.
- Auth logic (sessions, login, register, RBAC) is unchanged from Phase 1. Only `profile.read` was added to the policy.

## Key decisions and why
- `oncePerKey` (`db/dal/idempotency.ts`) is the first statement of the booking transaction: INSERT ON CONFLICT, so a parallel request with the same key waits and then replays. Key and booking commit together.
- Rejections are returned inside the transaction and thrown as `AppError` after the commit, so they are stored and replayed too.
- Same key with another class: 422 `IDEMPOTENCY_KEY_REUSED`. Keys are scoped by the session user and expire after 24 hours on the database clock.
- Lock order is key, class, membership or booking. Keep it, or deadlocks become possible.
- An unknown class ID gives `CLASS_UNAVAILABLE`, the same as a cancelled class. Foreign or unknown booking IDs still give the same 404.
- A route handler instead of a Server Action, so the client gets real 409, 422 and 429 statuses.
- `app/classes/book-seat.tsx` keeps one key per intent: reused after a network error, dropped after a decision or on leaving the page.
- Class days and times are shown in `GYM_TIME_ZONE`.

## Files touched
- New: `db/dal/idempotency.ts`, `db/cleanup.ts`, `lib/{time,brand,booking-ref}.ts`, `app/classes/book-seat.tsx`, `app/profile/`, `app/ui/{auth-card,brand,icons,nav-link,page-header}.tsx`
- Changed: `db/{schema,enums,seed}.ts`, `db/dal/{bookings,classes,users}.ts`, `lib/{env,errors,redis}.ts`, `lib/auth/policy.ts`, `app/actions.ts`, `app/globals.css`, all pages, `tests/`, `package.json`, `.env.example`
- Untracked, added by the owner: `app/prototype/` (two PNGs; Next.js does not serve them)

## Env vars and migrations added
- `GYM_TIME_ZONE` (optional, see `.env.example`)
- `db/migrations/0001_idempotency_keys.sql`: the table above and nullable `gym_classes.location`. Applied to the local dev database.

## Check results
- `pnpm lint`: PASS. `pnpm typecheck`: PASS. `pnpm test`: PASS (100). `pnpm build`: PASS.
- Safeguards removed one at a time (class lock, idempotency, fingerprint check, expiry condition): tests failed every time.
- Browser run on a throwaway database: double-click sent one request, a lost response was retried with the same key, two members raced for one seat and one got it.
- `gym-security-audit`: SAFE TO MERGE. No Critical or High. CI has not run for this branch.

## Manual Test checklist
Setup: `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm dev`. Accounts: `member@gym.local`, `nora@gym.local` (second member), `trainer@gym.local`, `admin@gym.local`, password `local-dev-password`. Seeded classes sit 2, 3 and 40 days after seeding.
- [ ] MEMBER | Signed out, open /classes | Sign-in page
- [ ] MEMBER | Double-click "Book seat" on Spin | "Seat secured", one POST in the Network tab, one CONFIRMED row on /bookings
- [ ] MEMBER | Open Yoga's day in two tabs, book in one, then book in the other without reloading | "You're already in", one booking
- [ ] MEMBER | DevTools offline, click "Book seat", go online, click "Try again" | Same Idempotency-Key in both requests, one booking
- [ ] MEMBER | Mia and Nora in two browsers: both open Spin, both click | One "Seat secured", one "That was the last seat"
- [ ] MEMBER | New account without a membership, book any class | "Membership expired or not active"
- [ ] MEMBER | Book Pilates (about 40 days ahead, use the right arrow) | Same membership card
- [ ] MEMBER | Cancel Spin on /bookings, return to Classes, book it again | Seat freed, then a new reference
- [ ] MEMBER | Cancel a class that starts in under 2 hours | "It is too late to cancel this booking."
- [ ] MEMBER | Open /api/bookings/ID with another member's booking ID | 404, same body as a made-up UUID
- [ ] MEMBER | POST to /api/classes/ID/bookings without or with a non-UUID Idempotency-Key | 400 `INVALID_INPUT`, nothing written
- [ ] MEMBER | Send the same POST twice with the same key | Same booking ID twice, one row
- [ ] TRAINER | Open /classes/ID of another trainer's class | 404 page
- [ ] TRAINER | POST a booking | 403 `FORBIDDEN`
- [ ] ADMIN | Open /admin and /bookings; cancel a member's booking | Works, also inside the 2-hour cutoff

## Known gaps
- Audit, Medium (from Phase 1): `X-Forwarded-For` can be spoofed without a proxy; 50 bad logins lock an email out for 15 minutes.
- Audit, Low: no `lock_timeout` on the 10-connection pool, so one stuck transaction could starve it; cancelling has no rate limit; `pnpm db:cleanup` is not scheduled anywhere.
- No renewal flow: "Renew membership" opens /memberships, which points to the front desk. No "Premium" plan exists; the pill shows the real plan.
- `GYM_NAME` in `lib/brand.ts` is a placeholder. Classes seeded earlier have no room.
- Memberships and classes can only be created by the seed. No password change or reset.

## Exact next step
Open `db/dal/idempotency.ts`, then `db/dal/bookings.ts`, review them, run the checklist, and commit `feat/class-bookings`.
