---
paths:
  - "**/*redis*.ts"
  - "lib/gate/**/*.ts"
  - "**/*redis*/**/*.ts"
  - "**/*cache*.ts"
  - "**/cache/**/*.ts"
  - "**/*rate-limit*.ts"
  - "lib/auth/session.ts"
  - "lib/auth/account.ts"
---

# Redis and cache rules

## Keys
- Namespace every key: `gym:<domain>:<scope>:<id>`. Build keys in one shared module, never inline.
- Include the user ID or role scope in every key that holds non-public data, to prevent cross-user leaks.

## TTL
- Set a TTL on every key, atomically with the write. For counters, set the increment and expiry atomically.

## Authorization
- Never cache an authorization decision longer than the session. Invalidate on role change, trainer reassignment, logout and membership change.
- Check the session and role before reading the cache. A cache hit is never proof of access.

## Data
- PostgreSQL is the source of truth. Never decide payment or membership state from Redis alone.
- A Redis lock does not replace a transaction or unique constraint.
- Invalidate after the database transaction commits, not inside it.

## Next.js cache
- `cacheComponents` is on. The same scoping applies to `"use cache"`: pass the user ID or role as an argument so it is part of the key.
