---
paths:
  - "drizzle.config.ts"
  - "**/drizzle/**/*.{ts,sql}"
  - "**/db/**/*.{ts,sql}"
  - "**/migrations/**/*.{ts,sql}"
  - "**/{dal,data-access}/**/*.ts"
---

# Database rules

## Migrations
- Generate migrations with drizzle-kit only. Never hand-edit a migration; change the schema and generate a new one.

## Writes
- Wrap any write that touches more than one table in a transaction. Use the `tx` handle for every query inside it.
- Guard read-then-write logic (check-in, payment, renewal) with a unique constraint or row lock, not an application-level check.

## Constraints and indexes
- Payments: unique idempotency key, and a unique provider reference when one exists.
- Check-ins: a unique constraint that makes a double check-in impossible.
- Index foreign keys and the columns used for ownership scoping (member, trainer assignment).

## Money
- Store money as integer minor units with a currency code. Never use floats, in the database or in code.

## Deletion
- Soft-delete members, memberships and plans with `deletedAt`. Every default read filters out soft-deleted rows.
- Use partial unique indexes where a value can be reused after soft delete.
- Never delete or rewrite payments or check-ins. Correct them with a reversing record.

## Queries
- No raw SQL string concatenation. Use the query builder or parameterized `sql` templates; never pass input to `sql.raw()`.
