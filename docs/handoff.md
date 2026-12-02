# Handoff

## Branch
`feat/phase-1-core`, created from `feat/docker-compose`, so a pull request to `main` also contains `docker-compose.yml` until that branch is merged. All Phase 1 work is uncommitted.

## What was built
- Schema, migration and dev-only seed for users, memberships, classes and bookings.
- Redis-backed cookie sessions, login, registration, logout, rate limits, Origin check.
- One operation wrapper, one policy table, ownership scopes, and the booking and cancellation flow.
- Minimal pages, Server Actions, three read-only API routes, and 84 tests on real PostgreSQL and Redis.

## Key decisions and why
- `lib/auth/operation.ts` is the only way to define a protected operation, so no caller can skip a step. Roles per action live in `lib/auth/policy.ts`, row ownership in `db/dal/scopes.ts`.
- Booking locks the class row (`FOR UPDATE`), then checks and counts. The partial unique index is the backstop.
- `users.session_version` is bumped with every role or status change. Sessions store the version, so old ones die atomically. Role and status are never read from Redis.
- A membership must be valid now and still be valid when the class starts. Cancellation closes 2 hours before start; ADMIN is exempt.
- Admins cannot change their own role or status, so at least one admin always remains.
- Origin must equal `APP_URL`. Next's own check lets requests without an Origin header through.
- Pages answer HTTP 200 with the 404 page, because `cacheComponents` streams them. API routes return a real 404.
- No `deletedAt` yet, which departs from `database.md`: there are no delete paths, and foreign keys are RESTRICT.

## Files touched
- New: `db/`, `lib/`, `tests/`, `app/{actions.ts,ui,login,register,classes,bookings,memberships,admin,api}`, `drizzle.config.ts`, `instrumentation.ts`, `.env.example`
- Changed: `app/layout.tsx`, `app/page.tsx`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `vitest.config.mts`, `.gitignore`, `CLAUDE.md`, two files in `.claude/rules/` (globs)

## Env vars and migrations added
- `DATABASE_URL`, `REDIS_URL`, `APP_URL`, `TRUSTED_PROXY_HOPS` (see `.env.example`)
- `db/migrations/0000_init.sql`

## Check results
- `pnpm lint`: PASS. `pnpm typecheck`: PASS. `pnpm test`: PASS (84). `pnpm build`: PASS.
- Ten safeguards were removed one at a time; the tests caught every one (the admin-lock test had to be strengthened first).
- `gym-security-audit`: SAFE TO MERGE. No Critical or High, 2 Medium, 4 Low.
- CI has not run on GitHub for this branch.

## Manual Test checklist
Setup: `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed` (already seeded on this machine), `pnpm dev`. `APP_URL` in `.env.local` must match the port you open, or every form is blocked. Accounts: `admin@gym.local`, `trainer@gym.local`, `member@gym.local`, password `local-dev-password`.
- [ ] MEMBER | Book "Spin" on /classes | Booked, count shows 1/1
- [ ] MEMBER | Book "Spin" again, or double-click Book | "You already have a booking", one booking on /bookings
- [ ] MEMBER | Book "Pilates" | "You need an active membership that covers this class"
- [ ] MEMBER | Cancel "Yoga" on /bookings, then reload | CANCELLED, seat freed
- [ ] MEMBER | Book a class that starts in under 2 hours ("Boxing", 1 hour after seeding), then cancel it | "It is too late to cancel"
- [ ] MEMBER | Register a second account, sign in, open /api/bookings/ID with the first member's booking ID | 404, same body as a made-up UUID
- [ ] MEMBER | Open /admin | 404 page
- [ ] MEMBER | Open /api/bookings/abc (invalid payload) | 400 `INVALID_INPUT`, nothing written
- [ ] TRAINER | Click Attendees on an own class | Member names shown
- [ ] TRAINER | As ADMIN, make the second account TRAINER; sign in as it and open /classes/ID of a class by Theo | 404 page
- [ ] ADMIN | Change the role of a user who is signed in elsewhere | That user is signed out on the next page
- [ ] ADMIN | Disable a user, then sign in as them | "Incorrect email or password"
- [ ] ADMIN | Enter a wrong password 5 times, then the right one | "Too many attempts" for up to 15 minutes

## Known gaps
- Audit, Medium: `X-Forwarded-For` can be spoofed when no proxy is in front; 50 bad logins can lock an email out for 15 minutes.
- Audit, Low: no email verification, no rate limit on booking, page errors log query parameters, trainer role not enforced by the database.
- Memberships and classes can only be created by the seed. Renewal must mark a lapsed ACTIVE row EXPIRED first, or the unique index rejects the new one.
- Demoting a trainer leaves their upcoming classes assigned to them. No password change or reset.

## Exact next step
Open `db/dal/bookings.ts` and review the booking transaction, run the checklist above, then commit `feat/phase-1-core`.
