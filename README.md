# Root Record — register once at birth, reuse for life

CamDX Hackathon 2026 prototype ("Data Exchange for Better Public Services", Cambodia): mock services for each
institution, a CamDX-style exchange gateway, and a demo frontend with a presenter screen. Everything runs on one laptop.

A child's birth is registered once at the commune as a verified digital **root record**. Later services (school,
National ID, passport) **read** it through a CamDX-style exchange gateway instead of asking for paper copies. Parents
approve access in the **citizen portal**, a CamDX member of its own (the birth record itself proves who the parents
are). **CamDigiKey is the identity provider only (eKYC)**: people sign in to the portal with it, and it keeps the
digital ID card, but it takes no part in consent. From 15 the young person approves for themself once they have signed
in to the portal, which needs a CamDigiKey account, which is opened with a national ID card. Consent is bound to who asks, about whom, for what purpose and which fields, expires after 15 minutes, and can be
withdrawn. Corrections are made once: every service that holds a copy is told which fields changed (names only) and
pulls the new values through CamDX. Every access is written to an audit log.

**Version to present: `main` = tag `demo-v2`**, where all core checks pass. `demo-v1` is the earlier MVP cut, before
consent withdrawal, name-only correction notices and court decision numbers. The click-by-click scripts are in
[DEMO.md](DEMO.md), and the flow diagrams in [docs/flows.md](docs/flows.md).

## MVP scope

The demo, the default test run and `pnpm demo` cover seven core flows. Every message goes through the CamDX-style
gateway: signed, consent-checked where personal data is involved, minimised to the fields allowed, and written to a
hash-chained audit log (the CamDX lane in the presenter shows it live).

| # | Flow | Scenario |
|---|---|---|
| 1 | **Hospital notice and slip, then a request.** The hospital saves the notice and gives the mother a slip (reference + QR). The commune gets only a birth signal (reference, commune, date). The parent signs in to the citizen portal with CamDigiKey and starts the request with the reference; MoI pulls the notice from MOH and the parents from GDI, read-only, on every view. The parent types only the child's name and sees the full preview. The portal stores no personal data (see [docs/flows.md](docs/flows.md#2-birth-registration)) | A1–A1b, G |
| 2 | **Confirmation and registration.** Submitting with CamDigiKey is the informant's confirmation (at the commune office: a thumbprint, with the request also visible in the parent's portal if they have an account). The commune runs automatic checks (ref valid at MOH, IDs valid at GDI, 30-day rule, duplicate, marriage record) and the clerk approves: KIDC (prototype), register-book entry, certificate and QR, and MOH is told. A clerk change goes back to the parent for one re-confirmation (old → new). Hospital data is corrected only by the hospital ("រាយការណ៍កំហុស" → "សំណើកែតម្រូវ") | A2–A3, B |
| 3 | **Certificate and public QR check.** Khmer solar date, the chief's title from the commune type (ចៅសង្កាត់ / មេឃុំ), and a QR to the prototype verify page, which shows minimal fields only: valid / superseded / revoked / invalid | A4 |
| 4 | **School enrolment with consent.** The school asks, a parent approves in the citizen portal, and the school receives a read-only form with only the fields it may have. The consent token is bound to the requester, the child, the purpose and the fields, expires after 15 minutes, and the family can withdraw it: CamDX then refuses it | C6–C7, D |
| 4b | **Enrolment from the school's QR (Flow 2).** The school publishes its enrolment form as a QR. The parent scans it with the citizen portal, ticks one or more children, sees the form filled from the birth record, and confirms once: that is the consent, one per child. The school pulls each record from MoI itself and answers (accepted with a class, or refused); the parent sees it in the portal. See [docs/flows.md](docs/flows.md#enrolling-at-school-from-the-schools-qr-form-flow-2) | C |
| 5 | **First ID card at 15 (Flow 3), and the hand-over.** From 15 the parent's portal reminds them; the parent applies in the portal (the child's details read-only from MoI, an ID office, the current address) and confirms once, which is the consent. GDI pulls the record from MoI, the teen comes in for the photo and fingerprints, and the register gives the number and prints the checked address. With the card, the teen opens CamDigiKey, signs in to the portal, and from then on only the teen decides. See [docs/flows.md](docs/flows.md#first-national-id-card-applied-for-in-the-portal-flow-3) | D |
| 5b | **Passport (Flow 4).** The adult applies for themself in the portal: details from their ID card, their ID number verified by CamDigiKey, a passport office, one confirm (their own consent). The passport office pulls the record from MoI (CamDX releases it only for 18+), the person comes in for the photo and fingerprints, and the office issues the passport. Notifications go to the person, never to the parents. See [docs/flows.md](docs/flows.md#a-passport-applied-for-in-the-portal-flow-4) | H |
| 6 | **Correction asked for in the portal (Flow 5), made once.** Whoever decides for the person (a parent for a child, the person themself from 15 with an account) asks in the portal for a clerical fix (name spelling, date or place of birth). MoI checks it with the commune's own rules (old → new; a new name needs a court), and a commune clerk always decides: applies it, asks the family to bring documents, or refuses it; the family is told. The commune can still start a correction itself. Only the institutions that already received the record are told, with the names of the changed fields they hold and no values; each one pulls the new values through CamDX. See [docs/flows.md](docs/flows.md#a-correction-asked-for-in-the-portal-flow-5) | E |
| 7 | **A new name needs a court.** A change beyond a clerical correction is refused at the commune (`COURT_ORDER_REQUIRED`) until the clerk enters the court decision number. The change then applies, the number is kept with the record, and holders are told like any correction | F |

**Children with no hospital notice.** The commune clerk can also start a registration at the counter (`/commune`),
in two ways. Both are checked like a hospital draft, and neither is on the demo paths. A parent named on the record
confirms in the citizen portal; a person aged 15 or over whose own ID card number is on the draft confirms for themself:
- *Paper certificate* (`POST /moi/registrations/paper`): a person born before the system, with a birth certificate or
  (before 2025) a birth confirmation certificate. The issuing commune must check its register book first
  (`POST /moi/registrations/:id/register-book-check`); until then the draft is `NEEDS_VERIFICATION` and cannot be sent.
  The record keeps the certificate's own book, number and date.
  See [docs/flows.md](docs/flows.md#existing-paper-certificate).
- *Declare a birth* (`POST /moi/registrations/declaration`): a child born at home, or never registered. Within 30 days
  a village chief statement or 2 witnesses; later, 2 witnesses and a village chief statement and the reason for late
  registration. No court decision is needed to register late. The certificate's place of birth is the parents'
  permanent residence. See [docs/flows.md](docs/flows.md#birth-declared-at-the-commune).

**Demo paths** (picked in the presenter's top bar, which shows the number of presses and the estimated time):
**3 minutes** = A, C, E. **5 minutes** = A, C, D, E, F. B (errors caught) is on neither path; open it from its tab when asked.
Everything else is a prototype or a plan: see **Future plan** below.

## Future plan

| Item | Where it stands |
|---|---|
| **Family book** (សៀវភៅគ្រួសារ) | **Prototype behind `FEATURE_FAMILY_BOOK` (default `false`).** With it on, MOI adds the newborn to the parents' family book at the commune police post over CamDX, and the post gets a task when there is no book. See *Family book after birth* below. Not done yet: updates after a correction, working the tasks from the screen, the official book layout |
| **Residence book** (សៀវភៅស្នាក់នៅ) | Tables exist in the `police` schema and the seed fills them; no flow uses them yet |
| **Marriage** | Not modelled. A marriage is what creates a family book, so it comes before the family book can leave the prototype |
| **Death** | Not modelled: a death record that closes the root record and tells the institutions that hold it |
| **Parent view** | The family on the parent's phone: the family book and the children's records together. The API exists behind the flag (`GET /portal/me/family-book`); there is no screen yet |
| **Real CamDX integration** | Today the gateway is a mock security server: member API keys stand in for X-Road certificates, and all institutions run in one process. Next: real X-Road security servers and certificates, and the contracts in `docs/openapi/` confirmed with each ministry |

## Architecture

```
                    ┌──────────────────────── apps/gateway :4000 (CamDX security-server mock) ─────────────────────────┐
  MOEYS ─┐          │  /r1/CAMBODIA/GOV/{member}/{subsystem}/{service}[/{KIDC}]                                        │
  GDI ───┤  HTTP +  │  client auth → ACL → consent token (requester, subject, purpose, fields, expiry,                 │
  PASSPORT┤ member  │    not withdrawn) → forward (Ed25519-signed) → age policy → field filter                         │
  MOH ───┤  key     │  → signed response (X-Road-Request-Id / -Timestamp / -Signature) → hash-chained audit            │
  PORTAL ┤          │  consent tokens: signed by the citizen portal only (iss PORTAL, PORTAL_PUBLIC_KEY)               │
  CAMDIGIKEY┘       │  POST /events → outbox → notices only to members that HOLD the subject (field names)             │
                    │  holders pull corrected values: getRecordUpdate (holders only, fields held only)                 │
                    └───────────────────────────────────────────────┬──────────────────────────────────────────────────┘
                                                                    │ X-Gateway-Signature (providers reject anything else)
                    ┌──────────────────── apps/institutions :4100 ──▼──────────────────────────────────────────────────┐
                    │ moh │ moi-registry (ROOT RECORD owner) │ portal │ camdigikey (eKYC) │ moeys-school │ gdi │ passport │
                    │ commune-police: future plan, registered only with FEATURE_FAMILY_BOOK=true                       │
                    │ each: own Prisma client + own Postgres schema; may import only src/common + @rr/shared           │
                    └──────────────────────────────────────────────────────────────────────────────────────────────────┘
                    Postgres: schemas gateway · moh · moi · portal · camdigikey · moeys · gdi · passport · police (each with its own _prisma_migrations)
```

**Sign-in and consent.** The citizen portal (member `PORTAL`, subsystem `CITIZEN_SERVICES`, schema `portal`) holds the
consent requests, the decisions and the birth confirmations, signs consent tokens with its own key, and calls MOI for
its signed-in user. CamDigiKey (member `CAMDIGIKEY`, subsystem `IDENTITY`) only proves who someone is: after *Login with
CamDigiKey* it signs a 2-minute **identity assertion** (`iss CAMDIGIKEY`, `aud PORTAL`, ID number, root record, names,
date of birth) that the portal exchanges **once** at `POST /portal/sessions` for a portal session. A reused, forged or
expired assertion → `401`. CamDigiKey keeps the KYC API, account registration with an ID card and the digital ID card.

The web frontend (`apps/web`, :5173) holds every institution screen, the CamDigiKey phone, the presenter and the
`/exchange` dashboard; it calls both apps over HTTP. Prototype features are switched by flags in the root `.env`
(today only `FEATURE_FAMILY_BOOK`, default `false`), and `GET /health` on both apps reports them.

## Data model

### Root record ID = KIDC (prototype)

Each root record is identified by a Khmer Identification Code, following the
National Strategic Plan on Identification (NSPI) 2017–2026. The format here is our prototype reading of that plan:

| Part | Digits | Value |
|---|---|---|
| Reserved digit | 1 | `1` citizen, `9` foreigner |
| Random part | 8 | cryptographically random; **no commune code, year or sequence** inside the ID |
| Check digit | 1 | Modulus 11: weights 10, 9, …, 2 over the first 9 digits, check = (11 − sum mod 11) mod 11. If that gives 10, the random part is drawn again |

Example: `1760895687`. MOI assigns the KIDC **only when the parent confirms the registration** (drafts have none). Every
issued KIDC is kept in `moi.issued_kidc`, which is never wiped (not even by the demo reset), so a KIDC is never reused.
`generateKidc()` / `isValidKidc()` live in `packages/shared/src/kidc.ts`. Every API that takes a KIDC checks the check
digit, and the gateway refuses a malformed subject with `400 INVALID_SUBJECT`.

### Birth record (follows the official សេចក្តីចម្លងសំបុត្រកំណើត form)

| Part | Fields |
|---|---|
| Child | `lastNameKh`, `firstNameKh`, `lastNameEn`, `firstNameEn`, `gender` (`M`/`F`), `dob` (yyyy-MM-dd), `lunarDob` (optional, computed), `nationality`, `placeOfBirth {village, commune, district, province, country}` |
| Father, mother (each) | `lastNameKh`, `firstNameKh`, `lastNameEn`, `firstNameEn`, `nationality`, `dob`, `placeOfBirth {…}`, `idNumber` (optional). The father may be absent (`null`). |
| Residence at birth | `residenceAtBirth {village, commune, district, province}` |
| Registration | `registerBookNo` (e.g. `01/2026`, one book per commune and year), `certificateNo` (`0001`, numbered in that book), `registeredAt`, `issuedAtPlace` (the commune), `registrarName`, `kidc` |

Place names are released in Khmer. MOI stores the child's place of birth and the residence as admin-area codes + village
text and resolves them on read. Parents are filled from the national ID register when the hospital gives their ID
number; the clerk can edit them, and a new ID number refills the parent from the register. The birth notice carries
the **parents’ permanent residence** (ទីលំនៅអចិន្ត្រៃយ៍របស់ឪពុកម្តាយ): it is delivered to that commune/sangkat, which issues
the record, and it becomes both the place of birth and the residence at birth. The **place of delivery**
(ទីកន្លែងសម្រាល: the hospital and its village) **stays at MoH**: MOI shows it to the clerk, but it is never on the birth
record or the certificate.

Validation covers every part, grouped by the 9 correction types: names per part (Khmer script, Latin script,
romanisation — an error for the child, a warning for a parent, whose register spelling wins), gender and date vs the
hospital notification, lunar date, place of birth vs residence at birth (MoI handbook: the place of birth is the parents' permanent residence at the time of birth — never the hospital, which stays in MoH), residence code hierarchy, nationality, and for
each parent: names, nationality, date of birth, **age at the birth** (under 10 → error `PARENT_AGE_IMPOSSIBLE`; outside
15–60 → warning `PARENT_AGE_IMPLAUSIBLE`), place of birth, ID number format / found in the register / details match the
register / plausible gender; plus duplicate detection (same mother + same date of birth + similar name).

### National ID card (អត្តសញ្ញាណប័ណ្ណសញ្ជាតិខ្មែរ)

The national ID register (`moi.national_id_citizen`, mock) holds what the card prints: ID number (9 digits), Khmer and
Latin names, sex, date of birth, nationality, **height** (`heightCm`), place of birth, address, **identifying marks**
(ភិនភាគ, `distinguishingMarks`, may be empty), issue date and expiry date (issue + 10 years). Every person in it is made up.

A first card is issued at the ID office (GDI) from the age of 15. The teen has no ID card yet, so no CamDigiKey account
and no portal sign-in, and a parent on the birth record approves the request. GDI gets the application pre-filled
from the birth record, takes photo and fingerprints, enters height and marks, and calls `registerNationalId` through
CamDX. MOI checks the age (`422 SUBJECT_TOO_YOUNG` under 15), refuses a second card for the same root record
(`409 ALREADY_EXISTS`), **assigns a new random 9-digit number**, fills the card from the root record and returns it with
its **machine-readable zone** (ICAO 9303 TD1: 3 × 30 characters with check digits, document code `ID`, state `KHM`;
see `packages/shared/src/id-card.ts`). MOI then publishes `national_id.issued`, and CamDigiKey adds the card to its
KYC table. The card address is the residence at birth (the only address in the root record).

**Who approves.** CamDigiKey accounts are opened with a national ID card, as in the real app: `POST /camdigikey/register`
takes the details printed on the card, checks them against the KYC table (the face match is simulated) and refuses a
mismatch with `422 IDENTITY_NOT_VERIFIED` (`details.incorrectFields`) or a second account with `409`. There is no
login by birth record number. The portal decides who approves: a person "has an account" once they have signed in to
the portal (with CamDigiKey). So for a consent request about someone:

| Subject | Approves |
|---|---|
| under 15 | a parent on the birth record |
| 15+ who has not signed in to the portal (no ID card, so no CamDigiKey account, or not signed in yet) | a parent on the birth record (the portal says why) |
| 15+ who has signed in to the portal | only the young person; a parent gets `403 SUBJECT_MUST_APPROVE` |

The rule is checked when the request is made and again at approval. In scenario D, Makara's father approves the
first-ID application; with his new card Makara opens his own CamDigiKey account (linked to his root record), signs in to the portal and decides
from then on.

### Family book after birth (សៀវភៅគ្រួសារ): future plan, off by default

> **Behind `FEATURE_FAMILY_BOOK` (default `false`).** With it off (the MVP):
> - MOI does not call `family-book-member-add`, and the confirm answer has `familyBook: null`.
> - The commune police module and its routes are not registered.
> - The gateway hides and refuses both services (`404 SERVICE_NOT_FOUND`).
> - The web app has no `/police` screen, and the presenter has no A5 and no police packets on the lane.
>
> **To show it:** set `FEATURE_FAMILY_BOOK=true` in `.env` and restart `pnpm start:all`. The web app follows the servers;
> `VITE_FEATURE_FAMILY_BOOK` can fix the flag at build time instead.
>
> **Its tests:** `pnpm test:future` runs them with the flag on.

The commune administrative police post (ប៉ុស្តិ៍នគរបាលរដ្ឋបាល, member `COMMUNE_POLICE`, subsystem `HOUSEHOLD_REGISTRY`,
schema `police`: `household`, `family_book`, `family_book_member`, `residence_book`, `residence_book_member`,
`pending_task`) keeps each household's family book and residence book. It publishes two services:

| Service | Caller (ACL) | What it does |
|---|---|---|
| `family-book-member-add` | MOI only | Body: `recordRef {communeCode, registerBookNo, certificateNo, version}`, `kidc`, the child's four name parts, `gender`, `dob`, `motherNid`, `fatherNid`; **nothing else** (no informant, no occupation, no place of birth: any other field → `400`). Finds the book in which a parent is the head (មេគ្រួសារ) or spouse (ប្រពន្ធ / ប្តី), adds the child as កូន and keeps the evidence (service, calling member, CamDX request id, record reference and version). Sent again → `ALREADY_MEMBER`. **No book → `PENDING_TASK`**: a task “ត្រូវបង្កើតសៀវភៅគ្រួសារ” for the police post, never an error (parents holding different books → “ត្រូវជ្រើសរើសសៀវភៅគ្រួសារ”). A parent listed only as a child in their own parents' book holds no book. |
| `family-book-get` | Citizen portal only | The book the signed-in holder keeps (head of family or spouse): `GET /portal/me/family-book` |

MOI calls `family-book-member-add` through CamDX right after the parent confirms and the record is issued. It is best
effort: the registration stands whatever the police post answers, and the outcome comes back on the confirm response
(`familyBook.status`: `ADDED` / `ALREADY_MEMBER` / `PENDING_TASK` / `FAILED`). The seed gives families A, C, D and E a
family book and a residence book (family A in Tonle Basak: KEO RITHY, head; SOK CHANNARY, wife); scenario B's mother
has none, so registering her baby opens the task. Run `pnpm db:reset` after pulling (new `police` schema and member key:
run `pnpm keys:gen` first to add `MEMBER_KEY_COMMUNE_POLICE` to `.env`).

## Quick start (local)

Prereqs: Node ≥ 22, pnpm 10, Docker.

```bash
pnpm install
pnpm keys:gen            # creates .env from .env.example and fills Ed25519 keys + member API keys
pnpm db:up               # Postgres 16 on 127.0.0.1:54329 (docker compose)
pnpm db:generate         # 8 Prisma clients (gateway + one per institution schema)
pnpm db:reset            # drop all 8 schemas → migrate each → seed
pnpm build
pnpm start               # gateway :4000 + institutions :4100   (Swagger: /docs on both)

# in another terminal
pnpm demo                # full story over HTTP, 103 self-checks (105 with the family book on), exits 1 on any failure
```

**Pitch setup (backends + web frontend in one command):** `pnpm build && pnpm start:all`, then open
http://127.0.0.1:5173/presenter. See **[DEMO.md](DEMO.md)** for the 3- and 5-minute click-by-click scripts and the backup plan.

**Updating an existing checkout:** after `git pull`, run `pnpm install && pnpm keys:gen && pnpm build && pnpm db:reset`.
`keys:gen` keeps existing values and only adds missing keys (e.g. `PORTAL_PRIVATE_KEY`, `PORTAL_PUBLIC_KEY`, `MEMBER_KEY_PORTAL`). Several migrations
reshape tables and **truncate demo data** (`moi/0003_birth_certificate_shape`, `moi/0006_national_id_card`,
`moh/0002_name_parts`, `moeys/0002_name_parts`, `camdigikey/0002_kyc_and_place_of_birth`,
`camdigikey/0003_register_with_id_card`), `camdigikey/0005_identity_only` drops CamDigiKey's consent tables (consents now
live in the new `portal` schema, which starts empty: sign in again), and the gateway seed changes with `gateway/0004_consent_revocation_and_pull`
(the `getRecordUpdate` service, the ACL purposes and the `consent.revoked` subscriptions).

Re-run `pnpm db:reset` before each `pnpm demo` (the demo creates new births; on a dirty DB duplicate detection would
— correctly — flag them). A captured run is in [docs/demo-output.txt](docs/demo-output.txt).

| Command | What it does |
|---|---|
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | turbo across shared, gateway, institutions (unit tests) |
| `pnpm test:e2e` | builds nothing — run `pnpm build` first. Creates/uses DB `rootrecord_test`, migrates + seeds it, starts both apps on :4500/:4600 with the family book **off**, runs the HTTP tests (32; the 3 family-book tests are skipped) |
| `pnpm test:future` | the future plan, with `FEATURE_FAMILY_BOOK=true`: every unit test incl. the family book, the e2e suite against servers with the flag on (34), then `pnpm demo` against them (105 checks). Same needs as `test:e2e` |
| `pnpm start:all` | gateway :4000 + institutions :4100 + the built web frontend on :5173 (`vite preview`): the pitch setup |
| `pnpm rehearse` | Playwright rehearsal of the presenter against `pnpm start:all` (rebuild the web first); timings and screenshots in `docs/rehearsal/` |
| `pnpm web:gen-api` | after `pnpm build`: regenerates the web app's typed API client from both Swagger specs |
| `pnpm openapi:split` | after `pnpm build`: writes one OpenAPI file per mock service to `docs/openapi/` (see below) |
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
| `/presenter` | Scenario stepper A–G (→ / PageDown / Space = next step); **A** walks the confirmed Flow 1 (slip → request → name → submit with CamDigiKey → the clerk approves → the portal shows the KIDC, certificate and QR), **C** walks Flow 2 (the school's QR → the mother sees the verified school and her children → ticks both and confirms once → the school receives them filled from MoI → accepts, and she sees it; optional: a school without consent is refused, she withdraws a consent), **H** walks Flow 4 (Chantha opens Passport → picks the office, confirms once → the passport office receives it filled from MoI → photo and fingerprints → passport; his mother is not told), **E** walks Flow 5 (the mother asks in the portal to fix the Latin spelling CHANMONEY → CHANMONY, MoI checks it is clerical → the clerk sees who asked, old → new and why, and applies it → the school and the ID office pull the new spelling, and she sees “Corrected”), **D** walks Flow 3 (the father's portal reminds him that Makara is 15 → he applies: ID office, current address, one confirm → GDI receives it filled from MoI → photo and fingerprints → card with the typed address → Makara opens CamDigiKey and from then on decides), **B** who fixes which mistake (name rule, clerk change → re-confirm, hospital correction), **G** Flow 1 at the commune office for a family with no slip and no phone (រំលឹក via the village chief → the clerk finds the notice with the mother's ID, birth date and hospital, she gives the name and confirms with a thumbprint → automatic checks, approve → certificate and QR; optional: more than 30 days, a stranger refused). The top bar picks the demo path: **3 min** (A, C, E), **5 min** (A, C, D, E, F) or **All**, each with its number of presses and estimated time; B, G and the optional steps stay one click away. Next to two screens in iframes, with the **CamDX lane** between them: every message animates sender → security server → CamDX → security server → receiver with chips (✓ signed, ✓ consent / ✗ no consent / ✓ holder, fields n/total, service); click one for its X-Road headers, minimised payload and hash-chain entry. The coloured pane headers pick the screen; ⚙ holds the options, language, numerals, zoom (100/115/125 %) and a 2-second hold-to-reset. “15 years later” transition | neutral bar |
| `/hospital` | MoH birth notice: gender, birth time, weight, parent ID lookup via CamDX, the parents' residence, presets A/B/G (no child names: the parent gives them). **Save birth notice** keeps it at MoH, sends the birth signal and prints the **slip** (reference `BN-…` + QR to the portal). Recent notices by reference and status (*Kept at MoH*, *Claimed by a parent*, *Registered*). **សំណើកែតម្រូវ**: mistakes parents reported; the hospital corrects its notice (new version) or answers that it is right | teal |
| `/commune` | MoI registrar: live inbox, pre-filled form (child, father \| mother side by side) with inline rule messages, admin-area drop-downs; for a submitted request: the informant's confirmation, the automatic checks and **Approve**, with hospital fields and register-backed parents locked (a change goes back to the parent with old → new); **birth signals not claimed yet** (from 20 days highlighted with **រំលឹក**); **Request at the office** (the same form, thumbprint confirmation); send to parents for paper certificates and declarations, records, A4 certificate copy in the layout of the official form (`/commune/certificate/:id`), corrections with preview diff + court-order panel; **requests from the citizen portal** (Flow 5: who asked, ID verified by CamDigiKey, old → new, their reason → apply, ask for documents, or refuse); a court decision number applies a change only a court may order (e.g. *Change of name (court decision)*) | indigo |
| `/citizen` | CamDigiKey phone (390 px frame), **identity only**: demo login picker (`?as=U-…`), register with an ID card (`?register=1`: card details + simulated selfie), *Scan QR* to approve a *Login with CamDigiKey*, the digital ID card, and a link to the citizen portal (where requests, confirmations and consents are) | dark blue |
| `/portal` | Citizen portal (website): **Login with CamDigiKey**: the portal shows a QR code and a 6-digit code (valid 3 minutes); the holder taps *Scan QR* in the CamDigiKey phone (or types the code, or opens it on the same device), checks the code and approves, and the portal receives a one-time identity assertion from CamDigiKey, which it exchanges for its own session (a *demo shortcut* list skips the phone). Then: **Enrol at school** (Flow 2, opened by the school's QR: `?enrol=EF-…`): the verified school and what it asks for, your children from MoI (already applied or 15+ with their own account greyed out), the filled preview, grade, contact phone and one Confirm; **My school applications** with the school's answer. **Passport** (Flow 4): my details from my ID card, a passport office, one confirm, and the status up to the passport number. **Fix a mistake on a birth record** (Flow 5): the records I decide for, what is wrong (name spelling, date or place of birth), the right value and why, **Check** (old → new; a new name needs a court) and **Send to the commune**, then the commune's answer (corrected with the new version, bring documents, or refused). **National ID card** (Flow 3): from 15 a reminder under For you, the application (child read-only from MoI, ID office, current address, one Confirm) and its status up to the hand-over. **Waiting for your decision**: birth confirmations and consent requests (who / purpose / exact fields / validity; why a parent decides for a 15+ teen who has not signed in, or “Only X can approve now”), approve or deny; **Notifications** (a kind and a link only). **Request a birth certificate online**: the reference from the slip (`?notice=` from its QR), or without a slip the mother's ID number + birth date + hospital. The preview is pulled on every view and never stored by the portal: hospital data locked with "ពី MOH ✓" and a **រាយការណ៍កំហុស** form, the parents locked with "ពី GDI ✓" and a link to the GDI correction process. The parent types the child's name (Khmer + Latin, rule messages inline), then **Submit with CamDigiKey** (the confirmation); after a clerk change, old → new and **Re-confirm with CamDigiKey**; once registered, the KIDC, the certificate and its QR. Also **My consents** (withdraw an approved one), the person's birth registrations with a *Confirm* button, the family's birth records with the certificate (`/portal/certificate/:id`) and QR check, “who used my data”, and the person's national ID card | rose |
| `/school` | MoEYS: **Enrolment form (QR)** (Flow 2: the QR a parent scans with the citizen portal) and **Applications from parents** (filled from MoI once the record arrived; accept with a class, or refuse with a reason); scan/paste ID → request access → live wait → read-only pre-filled form, grade/class only; student list with “Updated from root record” change log; a consent withdrawn before enrolment closes the request | green |
| `/id-office` | GDI: request consent (goes to the parents in the portal: a first-time applicant has no ID card, so no CamDigiKey and no portal sign-in) → pre-filled application, *Awaiting photo & fingerprints* → counter: photo, fingerprints, height, identifying marks → *Issue card*: the register assigns the number and the card preview appears (Khmer + Latin, MRZ); clear under-15 refusal | amber |
| `/passport` | Passport office (Flow 4): applications people made in the citizen portal, filled from MoI with their consent and their ID number verified by CamDigiKey; at the counter, photo and fingerprints → **Issue the passport** (number, valid 10 years) | cyan |
| `/police` | **Only with `FEATURE_FAMILY_BOOK=true`.** Commune police post: pending tasks (“ត្រូវបង្កើតសៀវភៅគ្រួសារ”), family books (search by KIDC, ID number, book no. or name), the book with every line; a line added from MOI is highlighted with “ពី MOI ✓ — មិនបាច់យកសំបុត្រកំណើតមក” and its evidence (certificate no., register book, record version). `?q=` opens the matching book | brown |
| `/verify` | Public QR check: valid / revoked / superseded / invalid, certificate no., child name (Khmer + Latin), issue date, issuing commune — no parents' data, no KIDC | slate |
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

**Rehearsal.** `pnpm rehearse` (Playwright, with `pnpm start:all` running) drives `/presenter` through A–G, asserts that
the right panes, the CamDX lane and `/exchange` update (A1 puts a signed packet with its consent chip on the lane; F1’s
refusal shows in red), opens a packet’s headers and hash-chain entry, blocks the live stream to prove the polling
fallback, walks the 3- and 5-minute paths with the keyboard only (checking each path's step count and time estimate), and
saves timings + screenshots to `docs/rehearsal/`. It follows the servers' flags: with the family book off, it also checks
that no family-book packet reaches the lane (screenshots of the family book: `docs/rehearsal/future/`).

Deploy target is Vercel (`apps/web/vercel.json`, env in `apps/web/.env.example`) — but for the pitch run everything locally.

## Stack

Turborepo + pnpm, TypeScript strict (5.9.3 — pinned for Nest decorator metadata), NestJS 11, Prisma **7.10.1**
(`prisma-client` generator, `prisma.config.ts`, driver adapter; `multiSchema` is GA so no preview flag; npm `latest`
currently points at 8.0 RC, deliberately not used), class-validator on all DTOs, Swagger on both apps, Jest + supertest.

```
apps/gateway/          prisma/schema.prisma (schema "gateway"), src/{proxy,registry,audit,events,consent}
apps/institutions/     prisma/<schema>/{schema.prisma,prisma.config.ts,migrations}, prisma/{seed,fixtures}.ts
                       src/{common,moh,moi-registry,portal,camdigikey,moeys-school,gdi-id,passport,commune-police}
apps/web/              Vite + React demo frontend: src/routes (one per screen + presenter), rehearsal/ (Playwright)
packages/shared/       constants, RecordField enum, record/consent/event types, Ed25519 + JWT, dates, text utils
scripts/               gen-keys, db-reset, start-all, demo, test-future
tests/e2e/             cross-app HTTP tests
```

## Isolation (the point of the demo)

1. **Separate schemas + clients** — every institution module generates its own Prisma client from a schema that lists
   only its own Postgres schema; it has no types or delegates for anyone else's tables.
2. **Lint rule** — `apps/institutions/eslint.config.mjs` fails on any import from another institution module
   (verified: an import of `moi-registry` from `moeys-school` is reported as an error).
3. **Gateway-only provider endpoints** — MOI `records/*`, `birth-requests/*`, `birth-signals` (POST), MOH `notices/*` and every `/…/events` endpoint
   require a fresh `X-Gateway-Signature` (Ed25519 over method, path, request id, timestamp, client, body hash).
   A direct call gets `403 GATEWAY_SIGNATURE_REQUIRED`; a forged one `403 GATEWAY_SIGNATURE_INVALID`.
4. Cross-institution calls use `src/common/gateway-client.ts`, which also **verifies the gateway's response signature**.

## Gateway routes

| Route | Clients (ACL) | Consent | Notes |
|---|---|---|---|
| `POST /r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/sendBirthSignal` | MOH | — | **Flow 1, step 2.** The birth signal: exactly `{ noticeRef, residenceCommuneCode, birthDate }`. Any other field → `400` (and `422 PERSONAL_DATA_NOT_ACCEPTED` inside MoI). MoI keeps an *unclaimed notice*. MOH can no longer push a draft (`createDraft` is gone) |
| `GET  …/MOH/BIRTH_NOTIFY/getBirthNotice/{noticeRef}` | MOI | no (ACL) | Read-only pull of one notice, for a parent named on it (`?requesterNid`). Fallback: `?motherNid&birthDate&hospitalId`. Pulled again on every preview, with the notice `version` and its correction requests. Not a parent → `404 NO_BIRTH_NOTICE` |
| `POST …/MOH/BIRTH_NOTIFY/setBirthNoticeStatus/{noticeRef}` | MOI | — | `CLAIMED` when the parent submits, `REGISTERED` (with the KIDC) when the record is issued |
| `POST …/MOH/BIRTH_NOTIFY/remindBirthNotice/{noticeRef}` | MOI | — | "រំលឹក" on a notice unclaimed for 20 days or more. MOH knows who the mother is: it sends a portal notification (`notifyCitizen`). Without an account, the answer is `VILLAGE_CHIEF` (contact via the village chief) |
| `POST …/MOH/BIRTH_NOTIFY/reportBirthNoticeMistake/{noticeRef}` | PORTAL | — | "រាយការណ៍កំហុស": a correction request at the hospital (`childGender`, `birthAt`, `birthWeightGrams` or `placeOfDelivery`). Only the hospital corrects its notice (`POST /moh/correction-requests/:id/resolve` → version + 1) |
| `GET  …/GDI/ID_REGISTRY/getParentIdentity/{nid}` | MOI | no (ACL) | A parent's identity from the national ID register, shown read-only ("ពី GDI ✓") |
| `POST …/PORTAL/CITIZEN_SERVICES/notifyCitizen` | MOH, MOI, MOEYS, GDI, PASSPORT | — | A notification for people with a portal account: a kind and a link only (no personal data). By ID number (`nids`, MOH and MOI), or by child (`subjects`: KIDCs; the portal finds the parents at MoI). MoEYS, GDI and PASSPORT may only use `subjects` (never an ID number); the portal notifies whoever decides for the person: the parents for a child, the person themself from 15 once they have a portal account |
| `GET  …/MOEYS/SIS/getEnrollmentForm/{formId}` · `POST submitEnrollmentApplication` · `GET listEnrollmentApplications?kidcs=` | PORTAL | — | **Flow 2.** The school's enrolment form behind its QR; a parent's application (one per child, each with the consent request the portal created: requester MOEYS, `SCHOOL_ENROLLMENT`, the form's fields; already applied at that school → `409 ALREADY_APPLIED`); the applications and places of the parent's own children. The record itself still goes MoI → MoEYS with `getRecord` and the consent token |
| `GET  …/GDI/ID_REGISTRY/getIdApplicationForm` · `POST submitIdApplication` · `GET listIdApplications?kidcs=` | PORTAL | — | **Flow 3.** GDI's ID offices and the fields it receives; a parent's application for a child's first card (office, current address as a village code, the consent request the portal created: requester GDI, `NATIONAL_ID_APPLICATION`; already open → `409 ALREADY_APPLIED`, card issued → `409 HAS_CARD`); the status of the parent's own children's applications. The record still goes MoI → GDI with `getRecord` and the consent token; `registerNationalId` takes the checked `residenceVillageCode` |
| `GET  …/PASSPORT/PASSPORT_REGISTRY/getPassportApplicationForm` · `POST submitPassportApplication` · `GET listPassportApplications?kidc=` | PORTAL | — | **Flow 4.** The passport offices and the fields the office receives; the adult's own application (office, their ID number verified by CamDigiKey, the consent request the portal created: requester PASSPORT, `PASSPORT_APPLICATION`; already open → `409 ALREADY_APPLIED`, issued → `409 HAS_PASSPORT`); the person's own applications. The record still goes MoI → PASSPORT with `getRecord` and the consent token (18+) |
| `POST …/MOI/CIVIL_REGISTRY/previewCorrectionRequest` · `POST requestCorrection` · `GET listCorrectionRequests?kidcs=` | PORTAL | — | **Flow 5.** A correction asked for in the portal by whoever decides for the person: the record, the type (`NAME_KH_SPELLING`, `NAME_LATIN_SPELLING`, `DATE_OF_BIRTH`, `PLACE_OF_BIRTH`; other types → `422 NOT_IN_PORTAL`), the change, the reason, the requester's ID number from the portal session and their role (`GUARDIAN`: a parent on the record; `SUBJECT`: the holder of the card linked to it; otherwise `403`). MoI checks it with the commune's rules (beyond a clerical fix → `422 COURT_ORDER_REQUIRED`); `requestCorrection` keeps it for a clerk (one open request per record → `409 ALREADY_REQUESTED`); the list gives the correctable details now and the requests. The clerk decides at `/moi/clerk/correction-requests` (apply → an ordinary correction; ask for documents; refuse), and MoI tells the family with `notifyCitizen` (`subjects`) |
| `POST …/MOI/CIVIL_REGISTRY/startBirthRequest` · `GET listBirthRequests` · `GET getBirthRequest/{id}` · `PATCH updateBirthRequest/{id}` | PORTAL | — | The request lives in the MOI DB (`DRAFT_UNSUBMITTED`); `requesterNid` is always the signed-in person. The parent enters only the child's name (and the father's ID number when the notice has none). Hospital fields → `422 FIELD_OWNED_BY_MOH`, parents → `422 FIELD_OWNED_BY_GDI`. More than 30 days → `409 LATE_REGISTRATION` |
| `POST …/MOI/CIVIL_REGISTRY/submitBirthRequest/{id}` · `reconfirmBirthRequest/{id}` | PORTAL | — | Body `{ requesterNid, confirmation: { method: CAMDIGIKEY, ref } }`. The portal checks a fresh CamDigiKey assertion first (single use). Submit → `SUBMITTED` and the notice is claimed. Re-confirm (after a clerk change, old → new) → registered |
| `POST …/MOI/CIVIL_REGISTRY/storeConsentRequest` · `listStoredConsents` · `getStoredConsent/{id}` · `decideStoredConsent/{id}` · `revokeStoredConsent/{id}` · `collectStoredConsent/{id}` | PORTAL | — | The portal captures consent decisions; MoI stores them (the portal keeps no consent table) |
| `GET  /r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/getRecord/{kidc}` | MOEYS, GDI, PASSPORT | **yes** | fields = ACL ∩ consent; the token must name the purpose the ACL accepts (`SCHOOL_ENROLLMENT` / `NATIONAL_ID_APPLICATION` / `PASSPORT_APPLICATION`, else `CONSENT_INVALID (WRONG_PURPOSE)`) and must not be withdrawn (`CONSENT_REVOKED`); age policy; invalid KIDC → `400 INVALID_SUBJECT` |
| `GET  …/MOI/CIVIL_REGISTRY/getRecordUpdate/{kidc}?since={version}` | MOEYS, GDI, PASSPORT | no: **holders only** | after a `record.corrected` notice: the current values of the fields changed since `version`, narrowed to the fields this member already holds. A member that never received the record → `403 NOT_A_HOLDER` |
| `GET  /r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/getGuardians/{kidc}` | PORTAL | no (ACL) | guardian ID numbers + DOB for approval rules |
| `GET  …/MOI/CIVIL_REGISTRY/lookupParent/{nid}` | MOH | no (ACL: names + residence) | mother/father lookup on the hospital form; the mother’s registered residence pre-fills the parents’ residence |
| `GET  …/MOI/CIVIL_REGISTRY/getChildren/{nid}` | PORTAL | no (ACL) | the portal's family records |
| `POST …/MOI/CIVIL_REGISTRY/confirmRegistration/{registrationId}` | PORTAL | — | paper certificates and declared births: a parent (or the person, 15+) confirms in the citizen portal; MOI accepts confirmations **only** from the portal |
| `POST …/MOI/CIVIL_REGISTRY/registerNationalId/{kidc}` | GDI | no (the applicant is at the counter) | body `{ heightCm, distinguishingMarks? }`; MOI assigns the ID number and returns the card + MRZ; under 15 → `422 SUBJECT_TOO_YOUNG`, second card → `409 ALREADY_EXISTS` |
| `GET  …/MOI/CIVIL_REGISTRY/getIdCard/{nid}` | CAMDIGIKEY, PORTAL | no (ACL) | the holder’s own card, for the digital ID card in CamDigiKey and the portal (registration itself is checked inside CamDigiKey, not through CamDX) |
| `POST …/PORTAL/CITIZEN_SERVICES/createConsentRequest` | MOEYS, GDI, PASSPORT | — | Requester = the calling member (never the body); the portal looks up guardians + age at creation. CamDigiKey has no such service (`404 SERVICE_NOT_FOUND`) and may not call it (`403`) |
| `GET  …/PORTAL/CITIZEN_SERVICES/getConsentToken/{requestId}` | MOEYS, GDI, PASSPORT | — | The requester collects its token **once**; the citizen's browser never holds it. The gateway accepts only tokens the portal signed (a CamDigiKey-signed token → `CONSENT_INVALID`) |
| `POST /r1/CAMBODIA/GOV/CAMDX-20201222/CAMDIGIKEY_KYC/{info-v2.1 \| info-face-v2.1 \| ocr-idcard-v2.1}` | MOH, MOI, GDI | no | **mirrors the real CamDigiKey KYC API** (see below) |
| `POST /events` | MOI, PORTAL | — | `record.created`, `record.corrected`, `registration.awaiting_parent` (MOI → portal), `correction.rejected`, `national_id.issued` (MOI → CamDigiKey); `consent.decided` and `consent.revoked` (portal only, delivered only to the requester; on `consent.revoked` the gateway first records the withdrawal and refuses the token from then on) |
| `GET /audit?subject=` · `GET /registry` · `GET /health` | — | — | family view; ACL matrix with purposes; liveness and feature flags |
| `GET /exchange/feed` · `/exchange/stats` · `/exchange/requests/:id` · `/exchange/stream` (SSE) | — | — | masked live dashboard data; drill-down shows the X-Road request headers, signed response headers, field names sent / released / stripped, and the entry’s place in the hash chain |
| `GET /exchange/chain` | — | — | re-computes the audit hash chain: `{ entries, intact, brokenAtSeq, headSeq, headHash }` |
| `POST /admin/reset` (both apps) | — | — | demo only, requires `DEMO_ADMIN=true` |

### ACL matrix (getRecord) — field-level minimisation

ACL and consent entries are top-level fields or **dotted paths into a parent** (`mother.lastNameKh`). The gateway
releases ACL ∩ consent down to that level, so asking for `mother` gives a school only the parent paths its ACL allows.
The audit log records returned and stripped paths (e.g. returned `mother.lastNameKh`, stripped `mother.idNumber`).

**Tamper-evident audit log.** Every audit row is chained in write order: `hash = sha256(prevHash + "\n" + canonical entry)`,
starting from 64 zeros. Writes are serialised with a Postgres advisory lock, so concurrent requests can’t fork the chain.
Editing, deleting or reordering any past row breaks every hash after it; `GET /exchange/chain` re-checks the whole log and
each message drill-down re-checks its own link. The log also keeps the gateway’s signature on the request it forwarded
(`X-Gateway-Signature`) and the **names** of the fields the client sent, never their values (migration
`gateway/0003_audit_hash_chain`; rows written before it are skipped by the check).

| Field | MOEYS | GDI | PASSPORT |
|---|:-:|:-:|:-:|
| kidc, 4 name parts, dob, gender | ✓ | ✓ | ✓ |
| father / mother: 4 name parts | ✓ | ✓ | ✓ |
| father / mother: nationality | – | ✓ | ✓ |
| father / mother: dob, placeOfBirth, idNumber | – | ✓ | – |
| placeOfBirth, nationality | – | ✓ | ✓ |
| lunarDob, residenceAtBirth, registerBookNo, certificateNo, registeredAt, issuedAtPlace, registrarName | – | ✓ | – |
| **min subject age** (checked on the provider's answer *before* anything is released) | – | 15 | 18 |
| **consent purpose** (the only one a token may name, else `WRONG_PURPOSE`) | `SCHOOL_ENROLLMENT` | `NATIONAL_ID_APPLICATION` | `PASSPORT_APPLICATION` |

PORTAL → getGuardians: `kidc, 4 name parts, dob, guardians`. MOH → lookupParent: `nid, 4 name parts, residence` (admin codes). Flow 1: MOH → sendBirthSignal (3 fields, nothing else); MOI → getBirthNotice, setBirthNoticeStatus, remindBirthNotice, getParentIdentity; PORTAL → reportBirthNoticeMistake and the birth-request services (only the signed-in parent's own requests).
GDI → registerNationalId and CAMDIGIKEY or PORTAL → getIdCard: the 15 card fields (`NATIONAL_ID_CARD_FIELDS`); no one else may call them.
MOEYS, GDI, PASSPORT → getRecordUpdate: the same fields as getRecord, narrowed further to the fields each one holds.

### Corrections: a notice, then a pull

Corrections are announced only to members that previously received that subject's record (`subject_holder`) and
only for changed fields they actually hold. The notice carries the version, the correction type, the legal basis
(`ADMINISTRATIVE` or `COURT_DECISION`) and the **names** of those fields, never their values. Each holder then pulls the
values itself through `getRecordUpdate` (holders only, fields held only), so every value it receives is a logged,
signed CamDX read.

### CamDigiKey KYC (mirrors the published API)

`POST /r1/CAMBODIA/GOV/CAMDX-20201222/CAMDIGIKEY_KYC/{info-v2.1 | info-face-v2.1 | ocr-idcard-v2.1}` with JSON
`{ idNumber, firstNameKh, lastNameKh, firstNameEn, lastNameEn, gender: "M"|"F", dob, issuedDate, expiredDate }` returns
`{ error: 0, message, data: { idNumber, score, incorrectFields } }`. The mock compares the 8 fields with its ID-card
table (`camdigikey.kyc_identity`, seeded from the 10 adults; a newly issued card is added on `national_id.issued`): `score` = share of matching fields (0–100),
`incorrectFields` = the ones that differ. Assumptions: error codes other than `0` (`1001` invalid request, `1002` ID not
found); the face and ID-card images of `info-face` / `ocr-idcard` are not modelled. The provider member
`CAMDX-20201222` never calls CamDX, so it has a random, discarded API key.

Everything else under `/camdigikey/*` (login, register, *Login with CamDigiKey* for websites (`/camdigikey/login-requests`), the identity assertion, ID card) is a **Root Record
extension, not part of the real CamDigiKey API**, and is labelled so in Swagger and the gateway registry.

### CamDX Hackathon sandbox import (optional)

The commune screen can import a birth from the **CamDX Hackathon sandbox** (`https://sbh-api.tsc.gov.kh`, read-only,
fictional data; docs at https://sbh-wiki.tsc.gov.kh). Off by default. To turn it on, put in the root `.env`
`SANDBOX_ENABLED=true` and `SANDBOX_API_TOKEN=<your team token>` (the public wiki token is refused on these routes),
then restart. `GET /health` → `features.camdxSandbox` says whether it is on.

`/commune` → **Import from CamDX sandbox** lists the sandbox's **birth registration requests** (MoI
`service-applications` for a `BIRTH` service) that are `SUBMITTED`: a parent asked and the commune has not decided
yet (today 1 of 27; the others are completed, rejected or a draft). **Import as draft** makes MoI read, server side
(the token never reaches the browser):

| Sandbox call | Used for |
|---|---|
| MoI `service-applications/{id}`, `service-definitions/{id}` | the request: a birth service, still `SUBMITTED`, who asked, which birth notice |
| MoH `birth-notices/{id}`, `facilities/{id}` | the birth, and where it happened (kept for the clerk, never on the record) |
| MoI `civil-records?birth_notice_id=` | already registered in the sandbox → `409 SANDBOX_ALREADY_REGISTERED` |
| MoI `people/{id}` | the child's and parents' Khmer and Latin names, sex, date of birth |
| MoI `residences`, `households/{id}` | the family's commune, and the other parent (see below) |
| MoI `identity-documents` | the parents' valid national ID cards |
| MoP `geo-areas` | the commune and its parents, matched to our admin areas (Khmer name first, then Latin; district breaks ties) |

The result goes through the usual `createDraft` (same checks, editor, confirmation); importing again returns the same
draft (`notificationRef = SBX-<notice id>`). The parent who asked is recorded as the requester, like a portal request
but with channel `CAMDX_SANDBOX`: the commune editor shows *Asked for by the father in the CamDX sandbox*. A request
with no birth notice → `422 SANDBOX_NO_BIRTH_NOTICE`; one not `SUBMITTED` → `409 SANDBOX_REQUEST_NOT_SUBMITTED`. The panel lists every sandbox call and what the import had to assume:
- **One parent per notice.** The sandbox names one parent; they take the slot of their sex. The other parent is taken
  from the household only when exactly one adult (18+) of the other sex lives there who is not their child, with a
  note for the clerk; otherwise the clerk enters them.
- **ID numbers.** A parent with a valid sandbox ID card is added to our mock national ID register as `8` + the person
  number (`PERSON-0007` → `800000007`); a parent without one is filled in by name and date of birth, with no ID number.
- **Areas come from the sandbox too.** With the sandbox on, `pnpm db:seed` (and the presenter reset) reads its MoP
  `geo-areas` (Phnom Penh only: 1 province, 7 khans, 14 sangkats, 8 villages) and adds them to the sample admin-area
  list: an area with a namesake under the same parent keeps our code (Tonle Basak `120101`; the sandbox's Wat Phnom is
  our Voat Phnum by its Khmer name), a new one gets the next free code under its parent (7 Makara `1203` … Sen Sok
  `1207`, Tuk Thla `120701`). The sandbox has `AREA-00xx` ids, not MoP codes, so these codes are illustrative; a
  sangkat with no sandbox village gets an illustrative "Phum 1". Sandbox off or unreachable → sample list only (logged;
  the seed does not fail). A residence outside the list → `422 SANDBOX_AREA_UNMAPPED`.
- **Village.** A sandbox residence is usually a commune, so our first village in it is assumed (the clerk can change it).
- **Confirmation.** The imported parents have no CamDigiKey account in this mock, so they cannot sign in to the portal
  to confirm; the import shows the clerk's side (draft, checks, send).
- The sandbox calls are listed in the panel, not in the gateway audit log (they do not go through our CamDX mock).

### OpenAPI files

`pnpm openapi:split` writes `docs/openapi/`: `moi-civil-registry.json`, `moh.json`, `moeys.json`, `commune-police.json`, `verify.json` — each
marked **"Assumed contract — to confirm with the ministry"** (`info.x-contract-status: assumed`), because no public
specification exists for these services — and `camdigikey-kyc.json` (`x-contract-status: mirrors-published-api`) with
the three published CamDX paths. The full specs stay at `/docs` on both apps.

## Demo walkthrough (`pnpm demo`)

| # | Scenario | What you see |
|---|---|---|
| A | Confirmed Flow 1 | MOH saves the notice and prints the slip (`BN-…` + QR). MoI gets only the birth signal `{ noticeRef, residenceCommuneCode, birthDate }`; an extra field is refused, and MOH can no longer push a draft. Refused requests: a stranger using the slip → `404 NO_BIRTH_NOTICE`; a direct MOI call → `403 GATEWAY_SIGNATURE_REQUIRED`; MOH or CamDigiKey calling the request services → `403`. The mother signs in with CamDigiKey and enters the reference. MoI pulls the notice from MOH (`getBirthNotice`, locked, "ពី MOH ✓") and the parents from GDI (`getParentIdentity`, "ពី GDI ✓"); changing hospital or identity data → `422 FIELD_OWNED_BY_MOH` / `FIELD_OWNED_BY_GDI`. She types the child's name and submits with CamDigiKey (`confirmedAt`, method `CAMDIGIKEY`) → `SUBMITTED`, notice `CLAIMED`. Automatic checks pass (ref valid at MOH, IDs valid at GDI, 30 days, no duplicate, marriage record); the clerk approves → a new KIDC, register book `01/<year>`, certificate `0001`, signed QR, MOH told `REGISTERED`, a portal notification (kind + link). Delivered at Calmette (សង្កាត់វត្តភ្នំ), family in សង្កាត់ទន្លេបាសាក់ → Tonle Basak issues the record, with the parents' residence as place of birth; the certificate copy has both parents and the residence, the date of birth as `ថ្ងៃ… ទី… ខែ… ឆ្នាំ…` in Khmer numerals (no lunar date) and the chief's title from the commune type (ឃុំ → មេឃុំ, សង្កាត់ → ចៅសង្កាត់, + ស្តីទី when acting); `record.created` links the MOH notification; QR verify returns only `status / certificateNo / childNameKh / childNameEn / issueDate / issuingCommune`; forged or re-encoded QR → `status: invalid`; with the family book on, MOI → commune police `family-book-member-add`: the baby is line 3 (កូន) of family book `FB-120101-0035`, evidence = certificate no. + record version 1, and the gateway logged only the minimal body fields |
| B | Who fixes which mistake | **B:** the mother types `KHAN` for `ចាន់` → `422 NAME_ROMANISATION_MISMATCH`, nothing saved; she fixes it and submits. The clerk cannot change the sex (`FIELD_OWNED_BY_MOH`); the clerk corrects `SOPHEA → SOPHA` → `AWAITING_RECONFIRMATION`; the mother gets a notification, sees old → new and re-confirms once → registered. **B2:** seeded `BN-FIX00303` says 03:15; the mother clicks "រាយការណ៍កំហុស" → a correction request at MOH; submit waits (`409 HOSPITAL_CORRECTION_OPEN`); the hospital corrects it (version 2) and the preview pulls 13:15. **B3:** seeded `BN-OLD00025` (25 days) is highlighted with "រំលឹក" → a portal notification, or `VILLAGE_CHIEF` without an account; the clerk opens the same form at the office and mother E confirms with a thumbprint (`THUMBPRINT`); more than 30 days → `409 LATE_REGISTRATION` |
| C | School enrolment (6-year-old) | MOEYS direct call to MOI → `403 GATEWAY_SIGNATURE_REQUIRED`; gateway call without consent → `403 CONSENT_REQUIRED`; stranger approval → `NOT_A_GUARDIAN`; mother approves; school over-asked for whole parents + `placeOfBirth` → gets the parents' **names only** (ID numbers, DOB, place of birth stripped); token replayed by GDI → `CONSENT_INVALID (WRONG_REQUESTER)`; a token approved for `MARKETING` → `CONSENT_INVALID (WRONG_PURPOSE)`; the mother withdraws her consent (a stranger cannot: `NOT_A_GUARDIAN`) → the same unexpired token → `403 CONSENT_REVOKED` |
| D | First ID at 15 (born exactly 15 years ago) | no ID card → no CamDigiKey account (login by record ID → `400`), so no portal sign-in and the rule is `GUARDIAN`: a stranger → `NOT_A_GUARDIAN`, the father approves; GDI application pre-filled with the whole birth record incl. both parents, `AWAITING_BIOMETRICS`; photo, fingerprints and height → card issued: MOI assigns a 9-digit ID number, card + MRZ; a second card → `409`; `national_id.issued` → KYC knows the card (score 100); the teen registers in CamDigiKey with the card (wrong DOB → `422 IDENTITY_NOT_VERIFIED`; account linked to his record; digital card; same card again → `409`); registered but not yet in the portal, the rule is still `GUARDIAN`; he signs in to the portal and now only he decides: passport (18+) asks, father → `SUBJECT_MUST_APPROVE`, teen approves, gateway → `403 SUBJECT_TOO_YOUNG`, nothing released |
| E | Correction propagates | 16-year-old has no ID card, so her mother consents to school + GDI; clerk fixes `firstNameEn` `CHANMONEY → CHANMONY` once → v2 → the outbox tells MOEYS and GDI only, with the field name and no value; each pulls `firstNameEn` (+ kidc) through `getRecordUpdate` (both keep change logs); PASSPORT, which never held the record, → `403 NOT_A_HOLDER`; the QR of the v1 copy now verifies as `superseded`, the reprint as `valid` |
| F | Different name | `TEP CHANMONY → SAO VICHEKA` as a spelling fix, or `NAME_CHANGE` without a court decision number → `422 COURT_ORDER_REQUIRED`; with decision `១២៣/២០២៦` the `NAME_CHANGE` (Khmer + Latin) applies as v3, `legalBasis: COURT_DECISION`, the number is kept with the revision, and the school pulls the new name |
| G | CamDigiKey KYC | `info-v2.1` with matching card data → `error 0, score 100, incorrectFields []`; wrong DOB + Latin family name → `incorrectFields [lastNameEn, dob]`, score 75; unknown ID → `error ≠ 0`; MOEYS (not on the KYC ACL) → `403 ACCESS_DENIED` |
| H | Flow 2: enrolment from the school's QR | Mother C opens Tonle Basak Primary School's form `EF-S-PP-003` in the portal: the form comes from MoEYS, her two children (HENG DALIN 6 → grade 1, HENG DARA 8 → grade 3) from MoI with the parents' names and no ID numbers. She confirms once → 2 consents, 2 applications `SENT`; the school pulls each record from MoI (`RECEIVED`, filled, no ID numbers), accepts one and refuses the other; the portal shows both answers and the notifications; a stranger applying for her child → `403 NOT_A_GUARDIAN` |
| I | Flow 3: first national ID card in the portal | Mother A sees that KEO SOPHEAP (15) can apply and younger children cannot (`TOO_YOUNG`); she picks the ID office and the current address and confirms once → `SENT`; GDI pulls the record from MoI → `READY_FOR_COUNTER` and a notification; at the counter the card is issued with the typed address; the portal shows `ISSUED` and `HAS_CARD` |
| J | Flow 4: passport in the portal | TEP CHANTHA (20) sees his details from his ID card and may apply; he picks the office and confirms once → `SENT`; the passport office pulls his record from MoI → `READY_FOR_COUNTER` (his verified ID number, no parents' ID numbers); at the counter the passport is issued (`N…`, 10 years); he is notified, his mother is not |
| K | Flow 5: a correction asked for in the portal | Mother A sees her baby (section A) with the details she may ask to correct; a new name → `422 COURT_ORDER_REQUIRED`; she checks `SOVANN → SOVAN` (clerical, version 2) and sends it → `PENDING`; MOEYS calling `requestCorrection` → `403`; the clerk sees her name, role and ID number, applies it → an administrative correction, v2; she is told (`CORRECTION_APPLIED`) |
| — | Audit + minimisation | audit tables for C and D; per-institution "received ⊆ ACL" report at path level; MOEYS never received a parent ID number or DOB |

Seed (Khmer + Latin): a sample of 7 provinces / 9 districts / 12 communes and sangkats / 14 villages (each commune with a
registrar name; the Ministry of Planning 2023 list replaces it once its CSVs are added to `data/admin`), 2 hospitals, 3 schools,
10 adult citizens with ID numbers, place of birth, height, identifying marks and ID-card dates (also the KYC identity table), existing birth records
C, D, E with both parents and register-book entries (dates relative to today), three hospital notices for Flow 1 (`BN-RDY00001` ready to request, `BN-OLD00025` unclaimed for 25 days, `BN-FIX00303` with a wrong birth time), for Flow 2 an enrolment form per school (`EF-<school>`, with a fourth school, Tonle Basak Primary `S-PP-003`) a second child in family C (HENG DARA, 8), for Flow 3 a 15-year-old in family A (KEO SOPHEAP), and for Flow 4 an adult in family E with a birth record, an ID card and a CamDigiKey account (TEP CHANTHA, 20), family books and residence books for
families A, C, D, E (A and C in Tonle Basak; used only with the family book on). See `apps/institutions/prisma/fixtures.ts`.

## TODOs, stubs and simplifications

Open bugs and gaps to fix later are listed in [docs/known-issues.md](docs/known-issues.md).

| Area | Status |
|---|---|
| **Lunar date** | **Real, not stubbed.** npm has no package named `momentkh`; uses `@thyrith/momentkh@3.0.3` (`fromGregorian` + `format`), computed at local noon. Fallback string `UNAVAILABLE(date)` only on library error. TODO: spot-check against an official Khmer calendar. |
| 9 correction types | Modelled to mirror the 9 validation categories (`NAME_KH_SPELLING, NAME_LATIN_SPELLING, GENDER, DATE_OF_BIRTH, LUNAR_DATE_OF_BIRTH, PLACE_OF_BIRTH, REGISTRATION_ADDRESS, PARENT_DETAILS, DUPLICATE_REGISTRATION`). **TODO(policy): confirm against the official MOI list.** |
| "Clerical vs court order" thresholds | Heuristics on the full name (family + given): Latin ≤ max(2, 20%) edits & same number of parts; Khmer ≤ 2 edits; DOB shift ≤ 31 days; parent ID number: 1-digit typo only (adding a missing father allowed). |
| Birth record shape | Follows the official certificate copy form; field names are ours. Register book numbering (`01/<year>` per commune, certificates numbered from `0001`) and the parent age limits (10 / 15–60) are assumptions. MoI, MoH, MoEYS and verify contracts are assumed (`docs/openapi/`). |
| Request a birth certificate online | MOI trusts the requester ID number that the portal sends (the portal's session comes from a CamDigiKey identity assertion); it accepts requests only from the portal CamDX member. Pulling with only the parent's ID number is our design: the real MoH/MoI exchange is not public. The first parent who asks is the requester (only they may change the names); the other parent sees the request. A notice stays pullable until the child is registered. Neither the portal nor CamDigiKey stores the request: MoH keeps the notice, MoI the draft. |
| CamDigiKey = identity only | Our design for this prototype: CamDigiKey proves identity (eKYC, sign-in, digital ID card) and the citizen portal is a separate CamDX member that holds consent and acts for its signed-in user. Whether the real portal would be one member or several is not decided. |
| CamDigiKey KYC | Paths, request fields and response wrapper mirror the published API; scoring, non-zero error codes and the identity table are mock. Face / ID-card images are not modelled. |
| Romanisation check | First-consonant plausibility per name part (e.g. ច → CH/C/J), not full UNGEGN transliteration. |
| Authentication | Mocked. CamDigiKey login = “who are you” (NID or demo user id), no credential; the identity assertion it signs is real (EdDSA, 2 minutes, single use at the portal). Member API keys stand in for X-Road mTLS certificates. **Clerk endpoints (`PATCH /moi/registrations/:id`, `POST /moi/registrations/paper`, `POST /moi/registrations/declaration`, `POST /moi/registrations/:id/register-book-check`, send-to-parents, corrections) are unauthenticated.** Parent confirmation is done in the citizen portal (session) and forwarded through CamDX — MOI never trusts a NID from the browser. |
| KIDC (prototype) | Follows NSPI 2017–2026 as far as the public plan describes it (10 digits: reserved digit, 8 random, Mod 11 check). The exact official weights and issuing process are not published, so the Mod 11 weights (10…2) are our assumption. Foreigner codes (`9…`) are supported by `generateKidc('foreigner')` but no demo flow issues one. The certificate QR carries no KIDC (only an opaque token, commune and issue date); the child's record card QR on the parent's phone is `KIDC:<code>`. |
| Birth declarations | **Based on the MoI civil registration handbook and 2024 GDI guidance — verify with GDI** (`validation.ts`): within 30 days a village chief statement *or* 2 witnesses; from 31 days (including over a year) 2 witnesses *and* a village chief statement *and* a reason for late registration. No court decision (a court only changes an existing record). Witnesses must be in the ID register, 18+, not a parent; their confirmation method (thumbprint or CamDigiKey) is recorded but not checked. The chief's statement is a name and a date (no document is stored). The evidence, including where the child was actually born, stays on the registration, not on the record or the certificate. Fees are not modelled (“ថ្លៃសេវាតាមបទប្បញ្ញត្តិជាធរមាន”) |
| Paper certificates | **Based on the MoI civil registration handbook and 2024 GDI guidance — verify with GDI.** `BIRTH_CONFIRMATION` is expected only before 2025 (a warning otherwise). The register book check is the clerk's statement (entry no. compared with the certificate no.); the book itself is not digitised. The issuing commune is the residence commune on the draft, and the acting commune is chosen in the form (no clerk login). Duplicate key: issuing commune + register book no. + certificate no. |
| Who confirms a clerk-started draft | A parent named on the record; from 15, the person themself if their own ID card number is on the draft and matches the register (name-free check: ID found and same date of birth). 15+ without a card: a parent |
| Teen identity | A CamDigiKey account needs a national ID card, so a 15+ young person without one has no account and a parent approves for them. After the first card they register with it (card details checked against the KYC table; the selfie / face match is simulated, and any other steps of the real registration are not modelled); the account is linked to their `rootRecordId` through the card’s `national_id.issued` event. They take over their own consents once they sign in to the portal with it. |
| Consent | 15-minute EdDSA JWT bound to requester, subject, purpose and fields. Signed by the citizen portal (`iss PORTAL`); the gateway refuses any other issuer. The requester collects it **once** through CamDX (then it is deleted at the portal); the approving browser never receives it. A collected token is reusable by that requester for that subject until expiry **unless withdrawn**: `POST /portal/consent-requests/:id/revoke` (by whoever approved, or decides for the person now) publishes `consent.revoked`, which the gateway records before answering. Withdrawal does not undo what was already received (an enrolled student stays enrolled). Purposes per requester are fixed in the ACL (one each, `CONSENT_PURPOSE`). |
| Court decisions | The commune applies a court-ordered change when the clerk enters the decision number (3–40 characters with a digit, e.g. `១២៣/២០២៦`); the number is kept with the revision. It is **not checked against a court register** (none is reachable), and the decision document itself is not attached. Court-only type: `NAME_CHANGE` (Khmer + Latin together); the 9 administrative types also accept a number for changes beyond their limits. |
| Audit of bypass attempts | Direct calls that skip the gateway are refused by the provider but **never reach the gateway audit log** — TODO: provider-side security log. |
| Family audit view | `/portal` → “Who used my data” reads `GET /audit?subject=` on the gateway, which is **unauthenticated** — TODO: require the portal session and check the family link. |
| Demo-only endpoints | `POST /admin/reset` (both apps, `DEMO_ADMIN=true`), `/moeys/_probe/*` (`DEMO_PROBES=true`), `/camdigikey/demo-users`. Disable all three outside a demo. |
| Frontend | Remote-control commands use `BroadcastChannel` (same browser only). Supabase Realtime transport is implemented but **not tested against a real Supabase project** (SSE is what was rehearsed). Not yet deployed to Vercel (needs hosted backends). |
| Outbox worker | Single gateway instance assumed (no `FOR UPDATE SKIP LOCKED`); `DELIVERY_FAILED` after 6 attempts, no dead-letter UI. |
| Supabase | Pooled/direct URLs wired; Realtime migration publishes only the masked `exchange_feed` (anon read) and turns on RLS with no policy for `audit_log`/`outbox_event`/`delivery`; **not yet tested on Supabase**. |
| National ID card | Number = 9 random digits (the real numbering rule isn’t public); validity 10 years; MRZ follows ICAO 9303 TD1 with `ID` + `KHM` (layout checked against the ICAO specimen; Cambodian specifics assumed); card address = residence at birth; photo, fingerprints and the card’s security printing are not modelled (the preview is marked SPECIMEN). |
| Reference data | Admin-area codes are real-style (2/4/6 digits) but illustrative; registrar names and villages are invented; the ID register is a mock table inside the `moi` schema. |
| Passport | Minimal: adult (18+) applications only. |
| Family book | **Future plan, off by default (`FEATURE_FAMILY_BOOK`).** Contract assumed (`docs/openapi/commune-police.json`); book numbers, house numbers and the household model are invented. Only the newborn is added automatically: a record correction does **not** update the family book yet (it would need the police post to subscribe to `record.corrected`), the residence book is not updated, and tasks are listed but cannot be worked from the screen. The book layout follows no official form yet. Marriage registration, which creates a book in reality, is not modelled. |
| Deployment | Six institutions (seven with the family book on) run in one Nest process for convenience; isolation is enforced by schema/client separation, lint and gateway signatures — production would deploy them separately with a Postgres role per schema. |
| Demo probes | `GET /moeys/_probe/direct-moi/:id` and `/moeys/_probe/no-consent/:id` exist only to prove isolation; disabled unless `DEMO_PROBES=true`. |
