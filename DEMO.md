# Root Record: demo scripts (3 and 5 minutes)

Everything runs **on the presenting laptop**: backends, database and frontend. No internet is needed. You drive the demo from **`/presenter`**. Each press of **→** (a clicker, **PageDown** or **Space** also work) runs the next step **of the path you picked** in the top bar. The two panes switch to the right screens by themselves, and every screen updates live.

The demo shows the **MVP**: the seven core flows (README, *MVP scope*). The family book is a future-plan prototype and is **off** (`FEATURE_FAMILY_BOOK=false`); see *How to show the family book if asked* at the end of the script.

| Path (top bar) | Scenarios | Presses | Estimated time |
|---|---|---|---|
| **៣ នាទី / 3 min** (default) | A birth → certificate + verify, C school with consent, E correction | 9 | ≈ 2:55 |
| **៥ នាទី / 5 min** | the 3-minute path + D hand-over at 15 + F court-order refusal | 15 | ≈ 4:30 |
| **ទាំងអស់ / All** | A–F with every optional step (rehearsal, Q&A) | 26 | ≈ 6:55 |

B (errors caught before saving) is on neither path: its tab stays one click away.

Rehearsed end to end with a scripted browser (`pnpm rehearse`):
- **Full run:** 26/26 steps passed, with no broken or slow steps and no family-book packet on the lane.
- **3-minute path:** 9 presses, about **19 s of machine time**, which leaves about 2⅔ minutes for talking.
- **5-minute path:** 15 presses, about **34 s of machine time**, which leaves about 4½ minutes for talking.
- **Fallback:** with the live stream blocked, screens still updated by polling within about 3.5 s.

Screenshots are in [docs/rehearsal/](docs/rehearsal/).

---

## T-15 min: setup checklist

| # | Do | Check |
|---|---|---|
| 1 | Start Docker Desktop, then `pnpm db:up` | `docker ps` shows `root-record-db` |
| 2 | `.env` has `FEATURE_FAMILY_BOOK=false` (or no such line), then `pnpm start:all` (gateway :4000, institutions :4100, web :5173) | three `[gateway] / [institutions] / [web]` log prefixes, no errors |
| 3 | Open **http://127.0.0.1:5173/presenter** in Chrome, full screen (F11) | the dark top bar says **● ផ្សាយផ្ទាល់ / Live** (green); the CamDX lane sits between the two screens |
| 4 | Optional second screen: **http://127.0.0.1:5173/exchange**, full screen | counters visible; six members around CamDX |
| 5 | **⚙** (top right) → **press and hold** the red reset button for 2 s (the ring fills) on the day itself | toast "Demo reset". Teen D must turn 15 *today*, and the reset re-seeds relative to today. A single click never resets |
| 6 | In the top bar, pick the path: **៣ នាទី** (3 min) or **៥ នាទី** (5 min). In **⚙**, leave **Auto-switch screens** ✓ ticked | the picked path is white and shows *9 ជំហាន · ≈ ២:៥៥* or *១៥ ជំហាន · ≈ ៤:៣០*; scenarios off the path have a dashed border; steps off the path are greyed out |
| 7 | Language: Khmer by default. **⚙** switches language, numerals and lunar dates for all panes at once, and **text size 100 / 115 / 125 %** for the projector (remembered on this laptop) | at 1366×768 keep 100 % |
| 8 | Silence notifications; disable sleep / screen saver | — |

> Do not run any steps after the reset: the story starts from the seeded state. If you do a warm-up run, reset again (⚙, hold 2 s).

---

## 3-minute path (A, C, E): ≈ 2:55, 9 presses

L = left pane, R = right pane. They switch automatically when you press →.

| Time | Press → | Screens (L \| R) | Say (one line) | Audience sees |
|---|---|---|---|---|
| 0:00 | — | Hospital \| Commune | “Today a Cambodian child needs paper copies of the birth certificate at every office. Root Record: register once at birth, reuse for life.” | Two separate systems, each with its own colours |
| 0:15 | **A1** Hospital sends notice | Hospital \| Commune | “A boy is born at Calmette, in Wat Phnom. His family lives in Tonle Basak, so the hospital notifies Tonle Basak through CamDX. His weight stays at the hospital.” | The button reads *ផ្ញើទៅសង្កាត់ទន្លេបាសាក់*; the notice appears in the commune inbox addressed to Tonle Basak, pre-filled from the parents’ ID records, with the **lunar date computed** and **0 issues** |
| 0:35 | **A2** Registrar sends to parents | Commune \| Mother’s phone | “One click sends it to the parents.” | Card arrives on the phone: *Confirm your baby’s birth registration* |
| 0:47 | **A3** Mother confirms | Commune \| Mother’s phone | “The mother confirms, and the birth record is issued.” | Commune shows **Registered — birth record issued** and a new 10-digit **KIDC (prototype)**, e.g. `1xxxxxxxxx` |
| 1:02 | **A4** Certificate & QR check | Certificate \| Verify | “The certificate has the Khmer solar date and the sangkat chief’s title. Anyone can check the QR: valid, which commune, which date. Nothing personal.” | Left: the certificate copy in the layout of the official form (សេចក្តីចម្លងសំបុត្រកំណើត): register book `01/<year>`, certificate no. and date, child, father \| mother side by side, residence at birth (never the hospital), date of birth as a solar date only, “ធ្វើនៅ … ថ្ងៃទី …”, **ចៅសង្កាត់** and signature box, QR captioned *ស្កេនដើម្បីផ្ទៀងផ្ទាត់ (prototype verify page)*, *Prototype — not an official document* watermark. Right: **Valid certificate** with only the certificate no., child’s name, issue date and commune |
| 1:24 | **C1** School tries without consent | School \| Exchange | “Six years later, school. Without consent, CamDX refuses.” | **Red dot** bounces at the gateway; *No consent* counter goes up |
| 1:39 | **C2** School requests access | School \| Mother’s phone | “The school asks for the child’s names, date of birth and gender, and the parents’ names — not their ID numbers.” | Phone shows who is asking, the purpose, the exact field list and 15-minute validity |
| 1:55 | **C4** Mother approves | School \| Mother’s phone | “One tap, and the school form fills itself. Read-only, no typing.” | School: *Filled from the root record via CamDX* with locked names, date of birth, gender and the parents’ names (no ID numbers); the lane packet carries **✓ signed** and **✓ consent** |
| 2:11 | **E1** Setup: school + ID office | School (high school) \| ID office | “Chanmony’s Latin name was misspelt at birth. Her school and the ID office both have it.” | Both show `TEP CHANMONEY` |
| 2:23 | **E2** Clerk corrects the spelling | Commune (corrections) \| School | “The commune fixes it once. Only the offices that already have her record are told which field changed, and they fetch the new spelling through CamDX.” | Before/after diff; on the lane the notice `record.corrected` (field names only) goes to the school and the ID office, then each pulls with `getRecordUpdate` (chip **✓ holder**, fields 2/2); the school shows the badge **Updated from root record** with `CHANMONEY → CHANMONY` |
| 2:43 | — | (point at the CamDX lane or /exchange) | “Every access is signed, minimised and audited. Families can see who used their data.” | Counters: requests, refused (no consent / under age), corrections pushed |
| 2:53 | end | | | |

---

## 5-minute path (A, C, D, E, F): ≈ 4:30, 15 presses

The 3-minute path plus the hand-over at 15 (D) and the court-order refusal (F). Rows marked “as above” use the line from the 3-minute table.

| Time | Press → | Screens (L \| R) | Say (one line) | Audience sees |
|---|---|---|---|---|
| 0:00 | — | Hospital \| Commune | as above (opening line) | |
| 0:15 | **A1** → **A4** | as above | as above | as above |
| 1:24 | **C1**, **C2**, **C4** | as above | as above | as above |
| 2:11 | **D1** Fast-forward to 15 | ID office \| Father’s phone | “Fifteen years later. Makara has no ID card yet, so no CamDigiKey.” | Full-screen “១៥ ឆ្នាំក្រោយមក…” |
| 2:19 | **D2** ID office requests consent | ID office \| Father’s phone | “Without CamDigiKey he can’t approve, so the request goes to his parents.” | Father’s phone: the request, with *PICH MAKARA is 15 but has no ID card yet, so no CamDigiKey account: a parent decides until then.* |
| 2:34 | **D3** Father approves | ID office \| Father’s phone | “His father approves. The application fills itself; Makara comes in person.” | ID application pre-filled; **Awaiting photo & fingerprints** |
| 2:49 | **D4** Photo, fingerprints → ID card | ID office \| Exchange | “At the counter: photo, fingerprints, height. The national ID register gives Makara his number.” | Capture tiles tick, height is entered, *Issue ID card*: the card preview appears with a **new 9-digit ID number**, Khmer and Latin names and the machine-readable lines |
| 3:09 | **D5** Makara opens CamDigiKey with his card | ID office \| Makara’s phone | “With his new card he opens his own CamDigiKey. From now on, he decides — not his parents.” | The phone types in the card details and takes a selfie (simulated); his account opens on the **ID card** tab |
| 3:27 | **E1**, **E2** | as above | as above (E2: “…only the offices that already have her record are told, and they fetch the new spelling…”) | as above |
| 3:59 | **F1** A completely different name | Commune \| Exchange | “…but a new name is not a correction. The commune cannot apply it until a court has decided.” | Large red **Court order required** panel; red dot on the exchange and a red packet on the lane |
| 4:19 | — | (point at the CamDX lane or /exchange) | closing line as above | Counters, now also *court order* refused |
| 4:29 | end | | | |

---

## If you have more time or get Q&A

Pick **ទាំងអស់ / All** in the top bar (Next then walks A–F with every step), or press a step’s ▶ directly:
- **B1–B4:** mistakes are caught before saving (`KHAN` for `ចាន់`, a gender typo), then the fixed draft is confirmed.
- **C3:** a stranger tries to approve.
- **C5:** enrol in grade 1.
- **C6:** the mother withdraws her consent on her phone (**ដកវិញ / Withdraw** under *Recent decisions*). The lane shows `consent.revoked`; from then on CamDX refuses the school’s token, even before its 15 minutes are up (`CONSENT_REVOKED`), and a school that has not enrolled yet loses the pre-filled form.
- **D** and **F** on the 3-minute path.
- **D6:** a high school asks about Makara. His father sees the request but can no longer approve it: 🔒 *Only PICH MAKARA can approve now (age 15)*.
- **D7:** a 6-year-old at the ID office gets nothing released.
- **E3:** the ID office is updated too.
- **F2:** the court has decided: the clerk enters decision number **១២៣/២០២៦** with the new name in Khmer and Latin. The change applies as v3 with the badge *Ordered by court decision ១២៣/២០២៦*, the number stays in the history, and the school pulls **SAO VICHEKA** like any correction.

Good things to show live:
- **Click any packet in the CamDX lane** (or any row on /exchange). It shows the X-Road headers, the **signed response headers**, the minimised payload (field names only) with the fields **stripped by minimisation** struck through (e.g. the school read), and the message’s **hash-chain entry** (✓ unchanged and linked; whole chain intact).
- **On a parent’s phone, open “Who used my data”** to see the child’s audit trail.
- **Commune → Root records → Birth certificate → Print** produces the A4 certificate copy (official form layout).

## How to show the family book if asked

The family book (សៀវភៅគ្រួសារ) is a future-plan prototype: right after a birth is registered, MOI adds the child to the parents’ family book at the commune police post over CamDX. It is off for the pitch. To show it, **set `FEATURE_FAMILY_BOOK=true` and restart**:

1. In `.env`, set `FEATURE_FAMILY_BOOK=true`.
2. In the terminal: `Ctrl+C`, then `pnpm start:all` (≈ 5 s). No rebuild is needed: the web app reads the flag from the servers.
3. Reload `/presenter` and reset (⚙, hold 2 s). Both paths now include **A5 Family book updated automatically**:
   - The left pane shows the police post with family book `FB-120101-0035`. KEO SOVANN is highlighted as line 3, **កូន**, with the badge **ពី MOI ✓ — មិនបាច់យកសំបុត្រកំណើតមក**.
   - The lane shows `MOI → Police family-book-member-add`, carrying only the KIDC, names, sex, date of birth and the parents’ IDs.
   - In B, **B4** sends the left pane to the police post with the task **ត្រូវបង្កើតសៀវភៅគ្រួសារ**: the mother has no family book, and the birth is registered anyway.
   - The pane picker offers the police post, and /exchange has seven members.
4. To go back: `FEATURE_FAMILY_BOOK=false`, restart, reset.

Screenshots from a run with it on are in [docs/rehearsal/future/](docs/rehearsal/future/).

---

## Backup plan

| Problem | What you see | Do this |
|---|---|---|
| **Wi-Fi down / no internet** | nothing | Nothing to do. Everything runs on `127.0.0.1`, fonts are bundled, and Supabase is not used. **Don’t use a Vercel URL** for the pitch. |
| **Realtime / SSE drops** (e.g. a venue proxy kills long connections) | Header pill turns amber, **Polling** | Keep talking. Screens refresh by themselves every 3–4 s (rehearsed: ≈ 3 s). To make one update instantly, press **↻** in that pane’s header. |
| **A pane looks stale or blank** | old content | **↻** in the pane header, or click the coloured pane header and pick another screen. |
| **A step shows a red ✕** | red message in the step | Press the step again. Scenarios **C–F only need the seed data**. If anything is confused, reset (⚙, hold 2 s) and start at the scenario’s first step (A2–A4 need A1, and B2 onward need B1). |
| **A remote-controlled step doesn’t act in the pane** (A1, B1–B3, E2, F1 type into the hospital or commune pane) | pane didn’t change | Nothing to do. After 6 s the presenter does the same thing through the API and the pane updates live. |
| **Camera doesn’t work** | — | All QR inputs **default to paste**: the 📷 button is optional. Paste a KIDC (cheat sheet below) into School / ID office, or the verify code into /verify. The code is in the `/verify?code=…` link under the certificate. |
| **Backend crashed** | toasts “Cannot reach the server” | In the terminal: `Ctrl+C`, then `pnpm start:all` (≈ 5 s). Data is kept in Postgres. Reset (⚙, hold 2 s) if the story is out of order. |
| **Database down** | errors everywhere | `pnpm db:up`, wait 5 s, then reset (⚙, hold 2 s). |
| **Everything fails** | — | Show the recorded run instead: the screenshots in `docs/rehearsal/` (in step order) and the CLI demo output `docs/demo-output.txt` (103 checks). Or run `pnpm demo` in a terminal: it tells the whole story in text. |

---

## Cheat sheet

**Keyboard:** **→** / **PageDown** / **Space** = next step on the picked path (the blue **បន្ទាប់ →** button shows which; at the end of the path it shows ✓). The path buttons in the top bar switch between 3 min, 5 min and All. The scenario tabs **A–F** jump between scenarios. Each step’s ▶ runs that step (↻ re-runs it). The top-bar clock times the current scenario.

**KIDCs (prototype, NSPI 2017–2026).** Root record IDs are KIDCs: 10 digits = reserved digit 1 (citizen) + 8 random digits + Mod 11 check digit. The seeded people keep the same KIDC after every reset; new births get a random one. If a judge asks: no commune, year or sequence is inside the ID, and a mistyped digit is rejected by the check digit.

| Who | KIDC | Story |
|---|---|---|
| C · HENG DALIN (6) | `1760895687` | school enrolment |
| D · PICH MAKARA (turns 15 on reset day) | `1155679172` | first ID card |
| E · TEP CHANMONEY → CHANMONY (16) | `1479837113` | correction |

**If a judge asks "is this the real CamDigiKey / MoI API?"** The CamDigiKey KYC endpoints (`info-v2.1`, `info-face-v2.1`, `ocr-idcard-v2.1` under `/r1/CAMBODIA/GOV/CAMDX-20201222/CAMDIGIKEY_KYC/`) mirror the published API: same paths, request fields and `{ error, message, data: { idNumber, score, incorrectFields } }` response (`pnpm demo` section G). Consent requests and tokens are our extension and are labelled *Root Record extension (not part of the real CamDigiKey API)*. MoI civil registry, MoH, MoEYS and verify have no public spec: their contracts are in `docs/openapi/`, each marked *Assumed contract — to confirm with the ministry*. The birth record follows the official certificate copy form (child, father, mother, residence at birth, register book, certificate no., registrar).

**Demo accounts (CamDigiKey picker).** In the URL these are `/citizen?as=U-…`:

| Account | Role |
|---|---|
| SOK CHANNARY | mother, A |
| CHAN SREYMOM | mother, B |
| LIM SOPHAL | mother, C |
| SAM VEASNA | stranger |
| PICH SAMBATH | father, D (approves Makara’s first-ID application) |
| NOU SREYLEAK | mother, E (approves for Chanmony) |
| PICH MAKARA | teen, D: no account until D5, when he registers with his new ID card |
| TEP CHANMONY | teen, E: no ID card, so no account (her mother approves) |

**URLs:** `/presenter` · `/exchange` · `/hospital` · `/commune` · `/citizen` · `/school` · `/id-office` · `/verify`

**Re-rehearse after any change:** `pnpm build && pnpm start:all`, then in another terminal `pnpm rehearse`. The rehearsal resets the data itself, so reset (⚙, hold 2 s) before presenting.
