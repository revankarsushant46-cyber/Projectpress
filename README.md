<div align="center">

<img src="client/logo.svg" alt="ProjectPress" width="72" />

# ProjectPress

### From project evidence to editable submissions.

A template-aware workspace for reusable academic report and poster formats, structured AI planning, and editable Office outputs.

`JavaScript` · `Cloudflare D1 / Worker` · `Gemini` · `Canva REST`

[Try it offline](#run-locally) · [What works](#what-works) · [Architecture](#application-architecture) · [Deployment boundaries](#integrating-a-private-deployment)

</div>

---

Build editable reports and posters from reusable presets, original templates, project evidence and explicitly reviewed AI section plans. Keep workspace files on-device and move editable outputs to an existing editor instead of replacing that editor.

## Workflow

| Step | Interaction |
| --- | --- |
| 01 · Preset | Upload one template or a template pack, inspect size and structure, and review an editable outline. |
| 02 · Evidence | Provide a project description and optional resources. Drafts stay in the browser. |
| 03 · Plan | With explicit consent, a configured AI adapter can return a structured plan; review it rather than assuming it is accurate. |
| 04 · Edit | Generate supported DOCX or PPTX outputs; optionally import an editable design through a configured Canva connection. |
| 05 · Organize | Reopen drafts and finished documents in the local project library. |

```text
Template files → Local inspection → Preset
                                      │
 Project evidence → Draft → Reviewed section plan
                                      │
        Supported slots & images → DOCX / PPTX output
                                      │
        Local project library / Canva import (optional)
```

## What works

- Named single-file and multi-file template presets, local PDF/Office inspection,
  page-size detection and editable outline previews.
- Prompt, resources, automatic draft saving, a searchable local project library
  and editable DOCX/PPTX exports. Known text slots and supported image positions
  are mapped conservatively; unknown or ambiguous layouts require manual review.
- Server-side Gemini planning with an optional per-user encrypted provider key
  vault, consent, atomic request budgets and structured response validation.
- Canva REST file import with per-user encrypted refresh-token storage, rotation,
  reconnect handling and provider-confirmed edit links. Google and Canva MCP
  authorization/tool discovery are implemented; direct Google Docs/Slides and
  Microsoft Word/PowerPoint editing are not implemented.
- Fictional sample templates and an offline preview/database lab; no external
  service or API key is needed to try the workflow.

This is an experimental private-deployment application, now available as a
**sanitized source export**. It is not a production-ready multi-tenant service,
a document editor, or a guarantee of faithful arbitrary-template conversion.

## Run locally

Requirements: Node.js 22.13+ and Python 3.10+ (no npm dependencies).

```sh
npm test
npm run build
npm run dev
```

Open `http://127.0.0.1:3000`. The localhost preview uses a fictional identity and an
in-memory SQLite database. It deliberately does not call real model or editor
providers. Use only fictional test data. Do not deploy this preview server or
expose it to other devices. On Windows, if `python3` is not available, invoke
`py -3 scripts/build-worker.py` followed by `node scripts/preview.mjs`.

For a standalone database/schema learning lab:

```sh
npm run db:lab
```

## Application architecture

| Layer | Source | Purpose |
| --- | --- | --- |
| Browser | `client/` | UI, template inspection, Office filling, local project storage |
| Adapters | `worker/` | Provider authorization, consent, model gateway, encrypted key/token vault |
| Migrations | `drizzle/` | D1 tables for provider keys, daily quotas, Canva import authorization |
| Build | `scripts/build-worker.py` | Generates a self-contained Worker and assets at `dist/server/index.js` |
| Verification | `tests/` | Fictional/mocked protocol, authorization, quota, parser and exporter tests |

The browser's workspace data remains in IndexedDB on the current device. A
cross-account scope or explicitly consented user-owned cloud synchronization is
required before onboarding multiple users on a shared browser.

## Integrating a private deployment

**Important:** this code trusts the authenticated user ID and verified email
headers supplied by its original hosting authentication layer. The Worker itself
is **not** an independent authentication provider. Never place it behind a public
endpoint that permits visitors to supply those headers. Only a trusted gateway
may strip and inject verified identity headers, enforce owner/access policy,
and forward HTTPS requests. The local preview's fictional identity is not an
authentication implementation. Use an isolated private staging environment
before introducing real users.

1. Choose and configure your own trusted HTTPS origin. Build-time
   `PROJECTPRESS_ORIGIN` must exactly match that origin (no trailing slash).
   It replaces the reserved placeholder `https://projectpress.example` in
   Worker origin checks, OAuth callback addresses and the client.
   For example, in a POSIX shell:
   ```sh
   PROJECTPRESS_ORIGIN=https://your-own-domain.example npm run build
   ```
2. Provision a separate Cloudflare D1 database bound as `DB`, and apply the three
   SQL migrations in filename order. Do not copy existing deployments' data.
3. Configure real private **server-side secrets** using the names in
   [`.env.example`](.env.example). Do not put secret values in Git, frontend code,
   public deployment configuration, logs, or screenshots.
4. For OAuth, register your own app credentials and exact callbacks under your
   configured origin: `/api/google/callback`, `/api/canva/callback`,
   and `/api/canva-import/callback`. Canva import needs the provider's
   design-write permission. Each service may require account/app review, scopes
   and separate provider configuration. Connect via the private UI and verify
   without production documents first.
5. Keep model API billing disabled until deliberate approval and staging tests.
   Verify cross-account authorization, provider revocation, transaction limits,
   data deletion, backup, and retention before real multi-user rollout.

No deployment manifest, production identity, credential, user database, private
OAuth callback URL, or student submission is distributed. The specialized A2
layout profile is disabled by default in this export. To enable it for an
authorized template that matches the retained layout rules, supply the lowercase
SHA-256 digest of its exact `ppt/slides/slide1.xml` as the build-time setting
`PROJECTPRESS_REVIEWED_SLIDE_DIGEST`. Always verify layout fit in an editor.
For optional layout-specific tests, provide both this digest and the local
authorized PPTX path via `PROJECTPRESS_REVIEWED_POSTER`. Neither file nor digest
should be committed.

## Tests and limits

`npm test` runs the default local regression suite. Two optional A2 tests are
skipped when no authorized matching layout is supplied. CI runs the default
tests and build on Node 22 and 24. Provider calls are mocked; live OAuth,
browser rendering, paid usage, and production hosting are not certified by
these tests.

Template extraction accepts bounded supported files; AI planning uses explicit
consent and a verified model connection. Model output requires human review.
The result stays editable rather than being an exact PDF rendering. Google
and Office direct editing, full arbitrary-image placement, and automatic
cross-device cloud workspace sync remain future work.

- [Product and workflow details](PRODUCT.md)
- [Database architecture and security boundaries](DATABASE.md)
- [Design notes](DESIGN.md)
- [Bundled assets and service identification](BRAND-ASSETS.md)

No project-wide license was specified by the original authors; none is
invented here. Existing bundled fonts and PDF.js license notices remain in their
respective asset directories. Third-party service names identify integrations,
not endorsements.
