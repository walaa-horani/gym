---
paths:
  - "app/**/route.ts"
  - "**/*action*.ts"
  - "**/{actions,_actions}/**/*.ts"
  - "lib/auth/**/*.ts"
  - "lib/gate/**/*.ts"
---

# Route Handler and Server Action rules

## Fixed order, no exceptions
1. Authenticate: load the session on the server.
2. Authorize: role via the shared helper, plus ownership scoped in the query.
3. Parse: Zod on every input (body, params, searchParams, form data).
4. Execute: through the data-access layer.
5. Return a minimal DTO.

- Treat every Server Action as a public endpoint. Page, layout or `proxy.ts` checks do not protect it.
- Webhooks authenticate by verifying the signature on the raw body before parsing, and are idempotent.

## Responses
- Select explicit columns. Never return full DB rows, password hashes, tokens or internal flags.
- Use one error shape everywhere: `{ error: { code, message } }`. Never leak stack traces or SQL errors.
- Return the same not-found response for "does not exist" and "not yours".

## Billing and membership
- Compute price, status and expiry on the server. Never accept them from the client.
- Payment mutations require an idempotency key.
- Check-in verifies active membership inside the same transaction as the insert.

## Rate limiting
- Rate-limit auth and check-in endpoints with Redis, keyed by IP and by account or member.
