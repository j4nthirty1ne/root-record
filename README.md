# Root Record — register once at birth, reuse for life

CamDX Hackathon 2026 prototype ("Data Exchange for Better Public Services", Cambodia) — **backend mock services only**.

A child's birth is registered once at the commune as a verified digital **root record**. Later services (school,
National ID, passport) **read** it through a CamDX-style exchange gateway instead of asking for paper copies. Parents
approve access via a CamDigiKey-style consent flow (the birth record itself proves who the parents are); from 15 the
young person approves for themself. Corrections are made once and pushed to every service that holds a copy. Every
access is written to an audit log.

```
                    ┌──────────────────────── apps/gateway :4000 (CamDX security-server mock) ─────────────────────────┐
  MOEYS ─┐          │  /r1/CAMBODIA/GOV/{member}/{subsystem}/{service}[/{rootRecordId}]                                │
  GDI ───┤  HTTP +  │  client auth → ACL → consent JWT check → forward (Ed25519-signed) → age policy → field filter     │
  PASSPORT┤ member  │  → signed response (X-Road-Request-Id / -Timestamp / -Signature) → audit_log                    │
  MOH ───┤  key     │  POST /events → outbox → deliveries (retry/backoff) → only to members that HOLD the subject     │
  CAMDIGIKEY┘       └───────────────────────────────────────────────┬──────────────────────────────────────────────────┘
                                                                    │ X-Gateway-Signature (providers reject anything else)
                    ┌──────────────────────── apps/institutions :4100 ──▼──────────────────────────────────────────────┐
                    │ moh │ moi-registry (ROOT RECORD owner) │ camdigikey │ moeys-school │ gdi-id │ passport             │
                    │ each: own Prisma client + own Postgres schema; may import only src/common + @rr/shared       │
                    └──────────────────────────────────────────────────────────────────────────────────────────────┘
                    Postgres: schemas gateway · moh · moi · camdigikey · moeys · gdi · passport (each with its own _prisma_migrations)
```

## Quick start (local)

Prereqs: Node ≥ 22, pnpm 10, Docker.

```bash
pnpm install
pnpm keys:gen            # creates .env from .env.example and fills Ed25519 keys + member API keys
pnpm db:up               # Postgres 16 on 127.0.0.1:54329 (docker compose)
pnpm db:generate         # 7 Prisma clients (gateway + one per institution)
pnpm db:reset            # drop all 7 schemas → migrate each → seed
pnpm build
pnpm start               # gateway :4000 + institutions :4100   (Swagger: /docs on both)

# in another terminal
pnpm demo                # full story over HTTP, 54 self-checks, exits 1 on any failure
```

**Pitch setup (backends + web frontend in one command):** `pnpm build && pnpm start:all`, then open
http://127.0.0.1:5173/presenter. See **[DEMO.md](DEMO.md)** for the 3-minute click-by-click script and the backup plan.

Re-run `pnpm db:reset` before each `pnpm demo` (the demo creates new births; on a dirty DB duplicate detection would
— correctly — flag them). A captured run is in [docs/demo-output.txt](docs/demo-output.txt).

| Command | What it does |
|---|---|
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | turbo across shared, gateway, institutions (unit tests) |
| `pnpm test:e2e` | builds nothing — run `pnpm build` first. Creates/uses DB `rootrecord_test`, migrates + seeds it, starts both apps on :4500/:4600, runs 17 HTTP tests |
| `pnpm db:migrate` / `pnpm db:seed` | migrate only / seed only |

> Use `127.0.0.1`, not `localhost`, in DB URLs: Prisma's schema engine resolved `localhost` to IPv6 and could not reach Docker's IPv4 port on Windows.

### Supabase

Set in `.env`: `DATABASE_URL` = pooled connection (Supavisor/pgbouncer, port 6543, `?pgbouncer=true`) — used at
runtime via `@prisma/adapter-pg`; `DIRECT_URL` = direct connection (port 5432) — used by `prisma migrate deploy`.
Each Prisma project appends `?schema=<name>` to the migration URL so `_prisma_migrations` lives inside its own schema.
Migration `gateway/0002_realtime` adds `gateway.audit_log`, `outbox_event`, `delivery` to the `supabase_realtime`
publication (no-op on plain Postgres). **Not yet run against a real Supabase project.**

## Demo frontend (`apps/web`)

Vite 7 + React 19 + TypeScript + Tailwind 4 + React Router 7, TanStack Query, `motion`, react-i18next (**Khmer first**,
English toggle; Kantumruy Pro headings, Noto Sans Khmer body, bundled via Fontsource so it works offline; Khmer
numerals and lunar-date toggles), `qrcode.react` + `@yudiel/react-qr-scanner` (paste is always the default input).
API calls use **openapi-fetch** with types generated from both Swagger specs: `pnpm web:gen-api` (needs built backends)
writes `apps/web/src/api/{gateway,institutions}.d.ts` — no hand-written fetch types.

| Route | Screen | Accent |
|---|---|---|
| `/presenter` | Scenario stepper A–F (→ / PageDown / Space = next step; *Short (3 min)* skips optional steps), split view of any two screens in iframes, **Reset demo**, “15 years later” transition | violet |
| `/hospital` | MoH birth notification (parent NID lookup via CamDX, presets A/B) | teal |
| `/commune` | MoI registrar: live inbox, pre-filled form with inline rule messages, admin-area drop-downs, send to parents, records, A5 certificate (`/commune/certificate/:id`), corrections with preview diff + court-order panel | indigo |
| `/citizen` | CamDigiKey phone (390 px frame): demo login picker (`?as=U-…`), birth confirmations, consent requests (who / purpose / exact fields / validity; “Only X can approve now” for 15+), family QR, “who used my data” | dark blue |
| `/school` | MoEYS: scan/paste ID → request access → live wait → read-only pre-filled form, grade/class only; student list with “Updated from root record” change log | green |
| `/id-office` | GDI: request consent (goes to the teen) → pre-filled application, *Awaiting photo & fingerprints*; clear under-15 refusal | amber |
| `/verify` | Public QR check: valid/invalid, issuing commune, issue date — no personal data | slate |
| `/exchange` | CamDX live dashboard: nodes around the gateway with animated messages (green allowed / red refused), counters, masked live feed, drill-down with signed headers and stripped fields | dark |

**Live updates.** The gateway writes a **masked** `gateway.exchange_feed` row next to every audit row. The browser
receives it through **Supabase Realtime** when `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` are set, otherwise through the
gateway’s **SSE** stream `GET /exchange/stream` (the default locally). Every message invalidates TanStack queries keyed
`['live', …]`, so screens refresh by themselves; if the stream drops they poll every 3–4 s and show *Polling*. Inside the
presenter’s split view only the top window holds a stream and relays it to the iframes over a `BroadcastChannel`
(avoids the browser’s 6-connections-per-host limit). Only `exchange_feed` is published to Realtime with an anon read
policy — `audit_log`, `outbox_event` and `delivery` stay private because the anon key ships in the browser bundle.

**Presenter remote control.** Some steps type into the hospital/commune panes (so judges see the UI react) via a
`BroadcastChannel` command bus; if no pane acknowledges within 6 s the presenter calls the API directly instead.

**Rehearsal.** `pnpm rehearse` (Playwright, with `pnpm start:all` running) drives `/presenter` through A–F, asserts that
the right panes and `/exchange` update, blocks the live stream to prove the polling fallback, walks the 3-minute path
with the keyboard only, and saves timings + screenshots to `docs/rehearsal/`.

Deploy target is Vercel (`apps/web/vercel.json`, env in `apps/web/.env.example`) — but for the pitch run everything locally.

## Stack

Turborepo + pnpm, TypeScript strict (5.9.3 — pinned for Nest decorator metadata), NestJS 11, Prisma **7.10.1**
(`prisma-client` generator, `prisma.config.ts`, driver adapter; `multiSchema` is GA so no preview flag; npm `latest`
currently points at 8.0 RC, deliberately not used), class-validator on all DTOs, Swagger on both apps, Jest + supertest.

```
apps/gateway/          prisma/schema.prisma (schema "gateway"), src/{proxy,registry,audit,events,consent}
apps/institutions/     prisma/<schema>/{schema.prisma,prisma.config.ts,migrations}, prisma/{seed,fixtures}.ts
                       src/{common,moh,moi-registry,camdigikey,moeys-school,gdi-id,passport}
packages/shared/       constants, RecordField enum, record/consent/event types, Ed25519 + JWT, dates, text utils
scripts/               gen-keys, db-reset, start-all, demo
tests/e2e/             cross-app HTTP tests
```

## Isolation (the point of the demo)

1. **Separate schemas + clients** — every institution module generates its own Prisma client from a schema that lists
   only its own Postgres schema; it has no types or delegates for anyone else's tables.
2. **Lint rule** — `apps/institutions/eslint.config.mjs` fails on any import from another institution module
   (verified: an import of `moi-registry` from `moeys-school` is reported as an error).
3. **Gateway-only provider endpoints** — MOI `records/*`, `registrations/drafts` and every `/…/events` endpoint
   require a fresh `X-Gateway-Signature` (Ed25519 over method, path, request id, timestamp, client, body hash).
   A direct call gets `403 GATEWAY_SIGNATURE_REQUIRED`; a forged one `403 GATEWAY_SIGNATURE_INVALID`.
4. Cross-institution calls use `src/common/gateway-client.ts`, which also **verifies the gateway's response signature**.

## Gateway routes

| Route | Clients (ACL) | Consent | Notes |
|---|---|---|---|
| `POST /r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/createDraft` | MOH/BIRTH_NOTIFY | no | birth notification → draft (birth weight is *not* sent) |
| `GET  /r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/getRecord/{rootRecordId}` | MOEYS, GDI, PASSPORT | **yes** | fields = ACL ∩ consent; age policy |
| `GET  /r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/getGuardians/{rootRecordId}` | CAMDIGIKEY/CONSENT | no (ACL) | guardian NIDs + DOB for approval rules |
| `GET  …/MOI/CIVIL_REGISTRY/lookupParent/{nid}` | MOH | no (ACL: names only) | mother/father lookup on the hospital form |
| `GET  …/MOI/CIVIL_REGISTRY/getChildren/{nid}` | CAMDIGIKEY | no (ACL) | CamDigiKey “My family” |
| `POST …/MOI/CIVIL_REGISTRY/confirmRegistration/{registrationId}` | CAMDIGIKEY | — | parent confirms in CamDigiKey; MOI accepts confirmations **only** from CamDigiKey |
| `POST …/CAMDIGIKEY/CONSENT/createConsentRequest` | MOEYS, GDI, PASSPORT | — | requester = the calling member (never the body); CamDigiKey looks up guardians + age at creation |
| `GET  …/CAMDIGIKEY/CONSENT/getConsentToken/{requestId}` | MOEYS, GDI, PASSPORT | — | the requester collects its token **once**; the citizen’s phone never holds it |
| `POST /events` | MOI, CAMDIGIKEY | — | `record.created`, `record.corrected`, `registration.awaiting_parent`, `correction.rejected` (MOI); `consent.decided` (CamDigiKey, delivered only to the requester) |
| `GET /audit?subject=` · `GET /registry` · `GET /health` | — | — | family view, ACL matrix |
| `GET /exchange/feed` · `/exchange/stats` · `/exchange/requests/:id` · `/exchange/stream` (SSE) | — | — | masked live dashboard data; drill-down shows signed headers + stripped fields |
| `POST /admin/reset` (both apps) | — | — | demo only, requires `DEMO_ADMIN=true` |

### ACL matrix (getRecord) — field-level minimisation

| Field | MOEYS | GDI | PASSPORT |
|---|:-:|:-:|:-:|
| rootRecordId, nameKh, nameLatin, dateOfBirth, sex | ✓ | ✓ | ✓ |
| parents (names) | ✓ | ✓ | ✓ |
| placeOfBirth | – | ✓ | ✓ |
| lunarDateOfBirth, parentNids | – | ✓ | – |
| nationality | – | ✓ | ✓ |
| **min subject age** (checked on the provider's answer *before* anything is released) | – | 15 | 18 |

CAMDIGIKEY → getGuardians: `rootRecordId, dateOfBirth, parentNids`. MOH → createDraft only.

**Corrections** are fanned out only to members that previously received that subject's record (`subject_holder`)
and only for changed fields they actually hold.

## Demo walkthrough (`pnpm demo`)

| # | Scenario | What you see |
|---|---|---|
| A | Clean birth today | MOH notification → MOI draft pre-filled from the NID register (registration commune from mother's NID), lunar date auto-computed, **0 issues**; stranger can't confirm (`NOT_A_PARENT`); mother confirms → `KH-120101-2026-000001` + signed QR; `record.created` links the MOH notification; QR verify returns only `valid / document / issuingCommune / issueDate`; forged or re-encoded QR → `valid:false` |
| B | Inconsistent data | Hospital typed `KHAN SOPHEA` for `ចាន់ សុភា` → `NAME_ROMANISATION_MISMATCH`; confirm blocked; clerk sex typo → `422` (`SEX_MISMATCH_HOSPITAL`) and **nothing saved**; fix → clean → confirmed |
| C | School enrolment (6-year-old) | MOEYS direct call to MOI → `403 GATEWAY_SIGNATURE_REQUIRED`; gateway call without consent → `403 CONSENT_REQUIRED`; stranger approval → `NOT_A_GUARDIAN`; mother approves; school over-asked for `placeOfBirth, parentNids` → **stripped**; token replayed by GDI → `CONSENT_INVALID (WRONG_REQUESTER)` |
| D | First ID at 15 (born exactly 15 years ago) | father → `SUBJECT_MUST_APPROVE`; teen approves with own CamDigiKey account; GDI application pre-filled, `AWAITING_BIOMETRICS`; passport (18+) → `403 SUBJECT_TOO_YOUNG`, nothing released |
| E | Correction propagates | 16-year-old consents to school + GDI; clerk fixes `TEP CHANMONEY → TEP CHANMONY` once → v2 → outbox pushes to MOEYS and GDI only (both keep change logs) |
| F | Different name | `TEP CHANMONY → SAO VICHEKA` or type `NAME_CHANGE` → `422 COURT_ORDER_REQUIRED` |
| — | Audit + minimisation | audit tables for C and D; per-institution "received ⊆ ACL" report |

Seed (Khmer + Latin): 3 provinces / 4 districts / 7 communes, 2 hospitals, 3 schools, 10 adult citizens with NIDs,
existing root records C, D, E (dates relative to today). See `apps/institutions/prisma/fixtures.ts`.

## TODOs, stubs and simplifications

| Area | Status |
|---|---|
| **Lunar date** | **Real, not stubbed.** npm has no package named `momentkh`; uses `@thyrith/momentkh@3.0.3` (`fromGregorian` + `format`), computed at local noon. Fallback string `UNAVAILABLE(date)` only on library error. TODO: spot-check against an official Khmer calendar. |
| 9 correction types | Modelled to mirror the 9 validation categories (`NAME_KH_SPELLING, NAME_LATIN_SPELLING, SEX, DATE_OF_BIRTH, LUNAR_DATE_OF_BIRTH, PLACE_OF_BIRTH, REGISTRATION_ADDRESS, PARENT_DETAILS, DUPLICATE_REGISTRATION`). **TODO(policy): confirm against the official MOI list.** |
| "Clerical vs court order" thresholds | Heuristics: Latin name ≤ max(2, 20%) edits & same number of parts; Khmer ≤ 2 edits; DOB shift ≤ 31 days; parent NID: 1-digit typo only (adding a missing father allowed). |
| Romanisation check | First-consonant plausibility per name part (e.g. ច → CH/C/J), not full UNGEGN transliteration. |
| Authentication | Mocked. CamDigiKey login = “who are you” (NID, rootRecordId or demo user id), no credential. Member API keys stand in for X-Road mTLS certificates. **Clerk endpoints (`PATCH /moi/registrations/:id`, send-to-parents, corrections) are unauthenticated.** Parent confirmation is now done in CamDigiKey (session) and forwarded through CamDX — MOI no longer trusts a NID from the browser. |
| Teen identity | A 15+ young person without an NID has a CamDigiKey account linked to their `rootRecordId` (assumption). |
| Consent | 15-minute EdDSA JWT. The requester collects it **once** through CamDX (then it is deleted at CamDigiKey); the approving phone never receives it. A collected token is still **reusable by that requester for that subject until expiry**; **no revocation endpoint** (`revoked_at` unused). |
| Audit of bypass attempts | Direct calls that skip the gateway are refused by the provider but **never reach the gateway audit log** — TODO: provider-side security log. |
| Family audit view | `/citizen` → “Who used my data” reads `GET /audit?subject=` on the gateway, which is **unauthenticated** — TODO: require the CamDigiKey session and check the family link. |
| Demo-only endpoints | `POST /admin/reset` (both apps, `DEMO_ADMIN=true`), `/moeys/_probe/*` (`DEMO_PROBES=true`), `/camdigikey/demo-users`. Disable all three outside a demo. |
| Frontend | Remote-control commands use `BroadcastChannel` (same browser only). Supabase Realtime transport is implemented but **not tested against a real Supabase project** (SSE is what was rehearsed). Not yet deployed to Vercel (needs hosted backends). |
| Outbox worker | Single gateway instance assumed (no `FOR UPDATE SKIP LOCKED`); `DELIVERY_FAILED` after 6 attempts, no dead-letter UI. |
| Supabase | Pooled/direct URLs wired; Realtime migration publishes only the masked `exchange_feed` (anon read) and turns on RLS with no policy for `audit_log`/`outbox_event`/`delivery`; **not yet tested on Supabase**. |
| Reference data | Admin-area codes are real-style (2/4/6 digits) but illustrative; NID register is a mock table inside the `moi` schema. |
| Passport | Minimal: adult (18+) applications only. |
| Deployment | Six institutions run in one Nest process for convenience; isolation is enforced by schema/client separation, lint and gateway signatures — production would deploy them separately with a Postgres role per schema. |
| Demo probes | `GET /moeys/_probe/direct-moi/:id` and `/moeys/_probe/no-consent/:id` exist only to prove isolation; disabled unless `DEMO_PROBES=true`. |
