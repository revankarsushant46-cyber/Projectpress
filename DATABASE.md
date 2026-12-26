# ProjectPress: database boundaries and developer learning

## What actually runs today

The intended deployment stays owner-private. The Worker uses a native Cloudflare D1
(SQLite-compatible SQL) binding. There is no direct public SQL endpoint or DB credential.
The deployed browser bundle contains the frontend, so people can inspect or change
their own copy of HTML/JS. That is normal. Security is enforced on the server, not
by hiding interface controls. The Worker runtime and deployment secrets
are not served as web assets.

| Location | Records today | Accessible to |
| --- | --- | --- |
| Browser IndexedDB | Projects, presets, job history, source files and drafts on this device | That browser; its owner can inspect/change/clear it |
| D1: model_personal_keys | One record per signed-in identity: provider, model, authenticated-encrypted key, updated_at | Worker backend only; APIs expose status, not the secret or ciphertext |
| D1: model_daily_quota | UTC day, mode, user ID, attempted request count; unique composite key | Worker backend only; APIs expose authorized usage summary |
| Server secrets | Built-in API key (not configured until owner sets it), encryption secret, optional editor OAuth credentials | Worker runtime; never put them in browser code, repository or logs |

The server uses the identity supplied by the hosting authentication layer, not an
ID the visitor typed in a form. Each handler independently authenticates and
authorizes the operation. Parameterized SQL separates query syntax from user input.
The vault encrypts personal keys; a missing/corrupt secret fails closed.
Caps are checked atomically to avoid concurrent requests going over allowance.
These are tested locally with fictional identities; production cross-account
verification is still required before inviting customers.

## Developer mode versus production

```
DEVELOPMENT (fictional data)                PRODUCTION (actual users)
npm run db:lab                             browser
     |                                         |
same schema + handlers                     sign-in + HTTPS API
     |                                         |
in-memory SQLite  (reset on exit)          server-side authorization
                                               |
                                      D1 + server-only credentials
```

On the project checkout, use Node 22.13+:

```sh
npm run db:lab
npm test
npm run build
npm run dev
```

The lab is entirely offline. It runs the actual schema with fictional Alice/Bob
accounts and demonstrates inserts, unique keys, checks, scoped API access and
usage counts. No network, secrets, or production rows are used. The local site
preview likewise uses an in-memory database and blocks external provider calls.
Never insert fictional accounts into production or use a real API key in preview.

A staging environment should use its own Site, separate D1 binding/database,
auth configuration, server secrets and test identities (not yet provisioned).
Deploy reviewed migrations and application code; do not copy test records.
If production data needs migration, make a backup and use a reviewed migration
with rollback strategy. Don't delete historical or customer data casually.

## Data hygiene

- Unique primary keys, permitted provider/mode enums, non-null fields and positive usage are already enforced by the schema.
- Application validates provider/model, consent, identity and bounded inputs; SQL bind parameters are mandatory.
- Never log plaintext secrets or user document content. Collect only necessary data.
- Do not store generated content or uploaded project documents on the server
  until the user explicitly needs cloud sync; their local project workspace is not a server record today.
- Before paid access, define a retention/deletion policy, test cross-account
  isolation against staging, and verify backup/restore. Old daily quota rows
  are historical, and do not count toward a new UTC day; no production cleanup
  job has been enabled.
- Production admin tooling, if needed, should be separately authenticated,
  audited, least-privilege and not exposed through the customer interface.

## Why not switch to PostgreSQL yet?

D1 is the native durable database provided by current hosting and fits this
early prototype. It supports relational SQL and constraints. PostgreSQL is a
good option when a future production deployment needs richer relationships,
row-level policies, complex transactions or database roles. A separate managed
PostgreSQL service would need credentials, connection method, billing review,
migration and staging tests. It is not inherently secure merely because it is
PostgreSQL. A server-only limited role and correctly scoped APIs are still
necessary. For this version, keep D1 and use the lab to learn the transferable SQL concepts.

Official documentation:
- https://developers.cloudflare.com/d1/best-practices/query-d1/
- https://developers.cloudflare.com/d1/reference/time-travel/
- https://www.postgresql.org/docs/current/database-roles.html

The local browser storage currently has a common origin-level IndexedDB name. It is
safe for the current owner-only review, but on a shared device different accounts
could see local workspace data. Scope the browser database by authenticated account
(or migrate workspaces to account-owned rows with explicit consent) before
multi-user rollout. Do not silently move or delete the legacy owner's drafts.


An optional trusted verified developer email can configure a development allowance. Leave PROJECTPRESS_DEV_OWNER_EMAIL unset by default. Accounting continues to use the stable authenticated user ID, and no paid fallback is enabled.
