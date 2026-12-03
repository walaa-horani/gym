# Handoff

## Branch
`feat/qr-checkin`, from `origin/main` (22bbcba, Phase 2 merged). Phase 3 is uncommitted. Local `main` is stale.

## What was built
- QR gate check-in: `GET /api/gate/token` (MEMBER), `POST /api/gate/scans` (gate device), `/pass`, `/gate`.
- ADMIN freeze, unfreeze, renew (`/memberships`), gate devices (`/admin`), `audit_log`, `GET /api/gate/health`.
- Redis guard with circuit breaker, versioned membership cache, rate limits with in-memory fallback.
- Sessions moved from Redis to PostgreSQL (owner's decision), so everyone signs in again once.

## Key decisions and why
- Gate principal is a device key (SHA-256 stored), not a staff session: no privileged login left at the door.
- Token: member ID AES-encrypted inside, HMAC-SHA256 over all of it, 45s life, rotates every 30s.
- ALLOWED is always checked in PostgreSQL under a membership row lock. The cache only short-cuts refusals.
- The first decision on a genuine code uses up its nonce, refusals too. Replays are recorded with a null nonce.
- Nonce marker (`SET NX EX`) is written after commit. The unique index is what stops replay.
- Version stamp on cache entries stops a slow fill from restoring pre-freeze data.
- `gate_scan_keys` mirrors `oncePerKey`; `idempotency_keys` needs a user and booking outcomes.
- RATE_LIMITED is not stored under the key. Lock order: scan key, then membership.
- Freeze does not extend the end date. Renew takes `expectedEndsAt` so a double submit fails.

## Files touched
- New: `lib/{redis-guard,log}.ts`, `lib/gate/`, `lib/auth/gate.ts`, `db/dal/{check-ins,gates}.ts`, `app/api/gate/`, `app/{gate,pass}/`, `app/ui/new-gate-form.tsx`, `tests/gate*.test.ts`, `tests/support/gate.ts`
- Changed: `db/{schema,enums,index,cleanup}.ts`, `db/dal/{memberships,users,scopes}.ts`, `lib/{env,errors,http,redis}.ts`, `lib/auth/{session,policy,request}.ts`, admin and membership pages, nav, tests, `.claude/rules/`
- New dependency: `qrcode` (+ types)

## Env vars and migrations added
- Required: `GATE_TOKEN_SECRET` (a random one was added to your `.env.local`).
- Optional: `GATE_TOKEN_SECRET_PREVIOUS`, `GATE_TOKEN_SECRET_PREVIOUS_UNTIL`, `GATE_COOLDOWN_SECONDS` (300), `GATE_TRUSTED_PROXY_HOPS` (0).
- `db/migrations/0002_qr_gate_checkin.sql`, applied to the local dev database.

## Check results
- `pnpm lint`: PASS. `pnpm typecheck`: PASS. `pnpm test`: PASS (211). `pnpm build`: PASS.
- Removed one at a time, tests failed each time: nonce index, signature, invalidation, version stamp, breaker, fallback, recovery flush, rate limit, memory limiter, row lock.
- HTTP smoke test of the built app on a throwaway database: PASS. QR rendering and gate page not tried in a browser.
- `security-audit` + `gym-security-audit`: one High fixed (gate page reused the key, showing a stale ALLOWED). No Critical or High open. `pnpm audit --prod`: clean. CI not run.

## Manual Test checklist
Setup: `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm dev`. Password `local-dev-password`. As admin, add a gate on /admin; open /gate in another browser profile and paste its key. Without a QR reader: signed in as member open /api/gate/token and paste `token` into /gate within 45s.
- [ ] MEMBER | Open /pass, wait 40s | QR shown and replaced
- [ ] MEMBER | Scan a fresh code | ALLOWED, first name only
- [ ] MEMBER | Paste the same code again | DENIED REPLAY (not ALLOWED)
- [ ] MEMBER | Scan a new code within 5 minutes | DENIED ALREADY CHECKED IN
- [ ] MEMBER | Wait 50s, paste an old code | DENIED QR EXPIRED
- [ ] ADMIN | Freeze Mia, then scan her new code | DENIED FROZEN at once; Unfreeze admits (or cooldown)
- [ ] ADMIN | Click Renew twice quickly | One period added
- [ ] ADMIN | Revoke the gate, scan | "Please sign in."
- [ ] MEMBER | Open /api/memberships/ID with another member's ID | 404 (records here have no member ID input)
- [ ] TRAINER | Open /pass and /api/gate/token | 404 and 403 (no assigned-member records in this feature)
- [ ] MEMBER | POST /api/gate/scans with only your session | 403
- [ ] MEMBER | POST a scan with the gate key but no Idempotency-Key | 400, no check_ins row
- [ ] MEMBER | Send one scan twice with the same key | Same answer, one row
- [ ] MEMBER | Sign in first. `docker compose stop redis`; scan; replay; freeze; scan | ALLOWED, REPLAY, FROZEN, no hang
- [ ] ADMIN | /api/gate/health while stopped, then `docker compose start redis`, scan, reload | degraded true, then false

## Known gaps
- Redis down still breaks or slows login, registration and booking (old Redis client, no timeout).
- Another instance, or a restart before a pending flush, can serve a stale refusal for up to 60s. Never a stale admit.
- In-memory limits are per instance. With `GATE_TRUSTED_PROXY_HOPS=0` there is no per-source limit on valid scans.
- Low: scan retries count toward limits; a gate key holder can fill `check_ins` with refusals; no statement timeout on key and session lookups; bad-key lookups hit the database before their limit; gate key sits in `localStorage`.
- Outage tests stop the real Redis container (the dev app is interrupted while they run); untested on CI.
- Old from Phase 1: spoofable `X-Forwarded-For` for login, email lockout. `pnpm db:cleanup` unscheduled.

## Exact next step
Open `db/dal/check-ins.ts`, review it with `lib/redis-guard.ts`, run the checklist, then commit `feat/qr-checkin`.
