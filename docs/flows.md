# Root Record — system flows

Root Record registers a child's birth once at the commune. Schools, the ID office and the passport office then read
that birth record through CamDX, with the family's consent, instead of asking for paper copies. These diagrams show
how the prototype works. See the [README](../README.md) for the data model and API details.

1. [System overview](#1-system-overview)
2. [Birth registration](#2-birth-registration)
   - [Who owns which data](#who-owns-which-data)
   - [Main flow](#main-flow)
   - [Who fixes which mistake](#who-fixes-which-mistake)
   - [Exceptions](#exceptions)
   - [Parents at the commune office](#parents-at-the-commune-office)
   - [The portal stores no personal data](#the-portal-stores-no-personal-data)
   - [Existing paper certificate](#existing-paper-certificate)
   - [Birth declared at the commune](#birth-declared-at-the-commune)
   - [Who confirms in the portal](#who-confirms-in-the-portal)
   - [Family book after birth (future plan)](#family-book-after-birth-future-plan)
3. [Reusing the record (school, ID office, passport)](#3-reusing-the-record-school-id-office-passport)
   - [Enrolling at school from the school's QR form (Flow 2)](#enrolling-at-school-from-the-schools-qr-form-flow-2)
   - [First national ID card, applied for in the portal (Flow 3)](#first-national-id-card-applied-for-in-the-portal-flow-3)
   - [A passport, applied for in the portal (Flow 4)](#a-passport-applied-for-in-the-portal-flow-4)
4. [Corrections](#4-corrections)
   - [A correction asked for in the portal (Flow 5)](#a-correction-asked-for-in-the-portal-flow-5)
   - [After a correction: ID cards and passports already issued](#after-a-correction-id-cards-and-passports-already-issued)
5. [CamDigiKey KYC](#5-camdigikey-kyc)

## 1. System overview

Institutions only talk to each other through the CamDX gateway. Each one has its own database schema, and a direct
call that skips the gateway is refused.

```mermaid
flowchart LR
  subgraph Web["Web demo :5173"]
    P[Presenter]
    EX[CamDX exchange view]
  end

  subgraph GW["CamDX gateway :4000"]
    direction TB
    A1[Who is calling?<br/>member key] --> A2[Allowed?<br/>access rules]
    A2 --> A3[Consent token valid?]
    A3 --> A4[Forward to provider<br/>signed request]
    A4 --> A5[Age rule]
    A5 --> A6[Remove fields not allowed<br/>access rules ∩ consent]
    A6 --> A7[Sign response + audit log]
    EV[Events outbox<br/>push to record holders]
  end

  subgraph INST["Institutions :4100 (one schema each)"]
    MOH[MoH hospital]
    MOI[MoI commune registry<br/>owns the birth record,<br/>drafts and consent]
    PTL[Citizen portal<br/>front door, stores no personal data]
    CDK[CamDigiKey<br/>identity only: eKYC, sign-in, ID card]
    MOEYS[MoEYS school]
    GDI[GDI ID office]
    PASS[Passport office]
    POL[Commune police<br/>family books<br/>future plan: FEATURE_FAMILY_BOOK]
  end

  MOH <--> GW
  MOEYS <--> GW
  GDI <--> GW
  PASS <--> GW
  POL <--> GW
  CDK <--> GW
  PTL <--> GW
  CDK -. identity assertion, once .-> PTL
  GW <--> MOI
  MOEYS -. direct call refused 403 .-> MOI
  Web --> INST
  EX --> GW
```

## 2. Birth registration

Getting a birth certificate (Flow 1). The hospital keeps its notice and gives the mother a slip. The commune gets only a
birth signal. The parent starts the request in the citizen portal with the slip and types only the child's name. MoI
pulls everything else from the institution that owns it. The parent submits with CamDigiKey, and the commune checks and
approves.

### Who owns which data

| Data | Owner | Where it is stored | Who may change it |
|---|---|---|---|
| Birth notice: sex, date and time of birth, weight, place of delivery | Hospital (MOH) | MOH schema, with a version number | Only the hospital, through a correction request |
| Parents' identity: names, date of birth, nationality, ID number | GDI (national ID register) | GDI | Only GDI, through its own correction process |
| Birth record, request draft, informant's confirmation, consent | Commune (MoI) | MoI schema (a draft is `DRAFT_UNSUBMITTED`) | The parent: the child's name, before submitting. The clerk: the record, then the parent re-confirms once |
| Who is signing in | CamDigiKey | CamDigiKey | eKYC only: it proves who the person is |
| Session, account link, notifications, settings | Citizen portal | Portal schema, with no personal data | — |

CamDX connects these systems. Every call is signed and logged in the gateway's audit log, which stores field names only.

### Main flow

```mermaid
sequenceDiagram
  autonumber
  participant H as Hospital (MOH)
  participant G as CamDX gateway
  participant M as Commune (MoI)
  participant I as GDI (ID register)
  participant C as CamDigiKey
  participant W as Citizen portal
  participant P as Parent

  H->>H: Save the notice (RECORDED, version 1)
  H-->>P: Slip: reference BN-… and a QR
  H->>G: sendBirthSignal { noticeRef, residenceCommuneCode, birthDate }
  G->>M: signal only, no names and no ID numbers
  M->>M: Unclaimed notice
  P->>W: Login with CamDigiKey (or the clerk opens the same form at the commune office)
  C-->>W: identity assertion (eKYC)
  P->>W: Reference from the slip (fallback: mother ID + birth date + hospital)
  W->>G: startBirthRequest { requesterNid = the signed-in person }
  G->>M: signed request
  M->>G: getBirthNotice (read-only)
  G->>H: only a parent named on the notice gets it
  H-->>M: notice (version n) → preview "ពី MOH ✓", locked
  M->>G: getParentIdentity (mother, father)
  G->>I: by ID number
  I-->>M: identity → preview "ពី GDI ✓", locked
  M-->>W: DRAFT_UNSUBMITTED in the MOI DB (the portal stores nothing of it)
  P->>W: Child's name (Khmer + Latin) → full preview
  P->>C: Approve in CamDigiKey = the informant's confirmation
  W->>G: submitBirthRequest { assertion }
  G->>M: confirmedAt, method CAMDIGIKEY → SUBMITTED, notice claimed
  M->>G: setBirthNoticeStatus CLAIMED
  G->>H: claimed
  M->>M: Automatic checks: ref valid at MOH, IDs valid at GDI,<br/>30-day rule, duplicate, marriage record
  alt The clerk approves
    M->>M: KIDC + record + certificate + signed QR (CONFIRMED)
  else The clerk changes a field
    M-->>W: AWAITING_RECONFIRMATION with old → new
    P->>W: Re-confirm once with CamDigiKey (office request: in the portal too, or a thumbprint at the counter)
    W->>G: reconfirmBirthRequest
    G->>M: registered: KIDC + record + certificate + QR
  end
  M->>G: setBirthNoticeStatus REGISTERED
  G->>H: registered (linked to the KIDC)
  M->>G: notifyCitizen BIRTH_REGISTERED (a kind and a link only)
  G->>W: notification
```

The CamDX lane in the presenter shows these calls: the birth signal (`sendBirthSignal`), the notice pull
(`getBirthNotice`), the GDI pull (`getParentIdentity`), the status updates (`setBirthNoticeStatus`) and the hospital
correction request (`reportBirthNoticeMistake`).

### Who fixes which mistake

| Mistake | Who fixes it | How |
|---|---|---|
| The child's name | The parent | Before submitting: it is the only field the parent types. A Latin spelling that does not match the Khmer name is refused (`NAME_ROMANISATION_MISMATCH`) |
| Hospital data (sex, birth time, weight, place of delivery) | The hospital | The parent clicks "រាយការណ៍កំហុស". A correction request appears in the hospital's "សំណើកែតម្រូវ" panel. The hospital corrects its notice (new version), and the preview pulls the new version. Neither the parent nor the clerk can edit these fields (`FIELD_OWNED_BY_MOH`) |
| The parents' identity | GDI | The preview links to the GDI correction process (`FIELD_OWNED_BY_GDI`) |
| A change by the clerk | The parent confirms | The request goes back to the parent with an old → new diff, for one re-confirmation |

```mermaid
sequenceDiagram
  autonumber
  participant P as Parent (portal)
  participant G as CamDX gateway
  participant H as Hospital (MOH)
  participant M as Commune (MoI)

  P->>G: reportBirthNoticeMistake { field: birthAt, note }
  G->>H: correction request OPEN ("សំណើកែតម្រូវ")
  Note over P,M: Submit waits: 409 HOSPITAL_CORRECTION_OPEN
  H->>H: Correct the notice → version 2 (or reject: the notice was right)
  P->>M: Open the preview again
  M->>G: getBirthNotice
  G->>H: version 2
  H-->>M: corrected birth time → the parent submits
```

### Exceptions

- **Unclaimed for 20 days or more:** the commune's list highlights the signal with a "រំលឹក" button. MOH knows who the
  mother is and MoI does not, so MoI asks MOH (`remindBirthNotice`). MOH sends a portal notification if she has an
  account. Otherwise the commune contacts her through the village chief.
- **More than 30 days after the birth:** the online request is refused (`409 LATE_REGISTRATION`). The commune registers
  the birth under the late-registration rules, with the declaration form.
- **Home birth:** there is no hospital notice. The commune uses the birth declaration form (see below).
- **Unmarried father:** out of scope.

### Parents at the commune office

The clerk never signs in to a parent's account. A parent with a phone does the request in the portal with their own
CamDigiKey. At the office, the clerk opens the same form in the commune system (slip reference, or the mother's ID
number + birth date + hospital) and the informant confirms with a thumbprint (`THUMBPRINT`). If that parent has a
portal account, the office request also shows there: "please re-confirm" and "registered" reach them as portal
notifications, and they may re-confirm a clerk change with CamDigiKey instead of coming back. Without an account
nothing is delivered and the commune contacts the family.

### The portal stores no personal data

- No portal table for notices, identities, records or consent (a schema test enforces this, in
  `apps/institutions/src/portal/portal.spec.ts`).
- Drafts live in the MoI database as `DRAFT_UNSUBMITTED`.
- The preview is fetched on every view and the portal never saves it.
- Consent is stored by MoI.
- The portal keeps only: the session token, the account link (CamDigiKey sub ↔ ID number), notifications (a kind and a
  link, no personal data) and user settings.

### Existing paper certificate

A person born before the system has no hospital notice, but usually has a paper document: a birth certificate or,
before 2025, a birth confirmation certificate (`legacyType: BIRTH_CERTIFICATE | BIRTH_CONFIRMATION`). The commune
clerk enters it (`POST /moi/registrations/paper`). Before it can go for confirmation, **the issuing commune** (the
commune on the certificate) checks its own register book and records the entry it found
(`registerBookCheck: { checked, entryNo?, note? }`). After that it is the path above: the same checks, clerk edits,
and a confirmation in the citizen portal. The record gets a KIDC and a signed QR, but keeps the certificate's own register
book, certificate number, registration date and signing chief instead of a new entry.

| Register book check | Draft status | Can be sent for confirmation |
|---|---|---|
| checked by the issuing commune, entry no. matches the certificate no. | `DRAFT` | yes |
| not checked, or the entry no. does not match | `NEEDS_VERIFICATION` | no (`409 NEEDS_VERIFICATION`) |
| draft entered by another commune | `NEEDS_VERIFICATION`, shown as “ត្រូវការការបញ្ជាក់ពីឃុំ/សង្កាត់ដែលចេញសំបុត្រ” | no, until the issuing commune records its check (`POST /moi/registrations/:id/register-book-check`; any other commune → `403 NOT_ISSUING_COMMUNE`) |

The same certificate cannot be entered twice: issuing commune + register book no. + certificate no. → `409`.

```mermaid
sequenceDiagram
  autonumber
  participant K as Commune clerk
  participant I as Issuing commune
  participant M as Commune (MoI)
  participant G as CamDX gateway
  participant W as Citizen portal
  participant P as Parent or person (15+)

  K->>M: Paper document (type, book, number, date, chief)<br/>child, residence at birth, parent ID numbers,<br/>own ID card no. (15+, optional), register book check
  M->>M: Same certificate already in? → 409
  M->>M: Fill parents from the ID register, validate<br/>+ registered on or after the birth, not in the future
  M-->>K: Draft: DRAFT, or NEEDS_VERIFICATION (errors → 422, nothing saved)
  opt NEEDS_VERIFICATION
    I->>M: register-book-check (entry found, entry no.)
    M->>M: Issuing commune and entry no. = certificate no.? → DRAFT
  end
  M->>G: event registration.awaiting_parent (who confirms)
  G->>W: deliver
  W->>P: "Confirm the birth registration"
  P->>W: Confirm
  W->>G: confirmRegistration
  G->>M: signed request
  M->>M: Issue KIDC + signed QR<br/>keep the paper book, number and date
  M->>G: event record.created (source PAPER_CERTIFICATE)
```

### Birth declared at the commune

A child born at home, or never registered at all, has neither a hospital notice nor a certificate. The clerk declares
the birth at the counter (`POST /moi/registrations/declaration`) with evidence, and from then on it is the usual path.
On confirmation the record gets the next entry in this year's register book, like a hospital birth. The place of
birth on the certificate is the parents' permanent residence (the same rule as hospital births); where the child was
actually born is kept only as declaration evidence. What evidence is needed depends on how late the birth is declared
(*based on the MoI civil registration handbook and 2024 GDI guidance — verify with GDI*):

| Declared | Evidence |
|---|---|
| within 30 days | a village chief statement (default) **or** 2 witnesses |
| 31 days to 1 year | 2 witnesses **and** a village chief statement **and** the reason for late registration |
| over 1 year | the same as 31 days to 1 year. **No court decision**: a court is only needed to change an existing record, not to register late |

Witnesses must be in the national ID register, aged 18 or over, and not a parent; each one's confirmation method is
recorded (`THUMBPRINT` on the declaration, or `CAMDIGIKEY`). Fees are not modelled: the form says
“ថ្លៃសេវាតាមបទប្បញ្ញត្តិជាធរមាន” (as set by the regulations in force).

```mermaid
sequenceDiagram
  autonumber
  participant K as Commune clerk
  participant M as Commune (MoI)
  participant G as CamDX gateway
  participant W as Citizen portal
  participant P as Parent or person (15+)

  K->>M: Declaration: child, residence, parents, where born,<br/>witnesses + method, village chief, reason if late
  M->>M: Witnesses in the ID register, 18+, not a parent
  M->>M: Lateness = birth → today: which evidence is needed
  M-->>K: Draft (errors → 422, nothing saved)
  M->>G: event registration.awaiting_parent (who confirms)
  G->>W: deliver
  W->>P: "Confirm the birth registration"
  P->>W: Confirm
  W->>G: confirmRegistration
  G->>M: signed request
  M->>M: Issue KIDC + register book 01/<year> + signed QR
  M->>G: event record.created (source BIRTH_DECLARATION)
```

### Who confirms in the portal

After either form, the event says who may confirm (`confirmerRole`):

| The person | Confirms |
|---|---|
| under 15 | a parent named on the record |
| 15 or over, with their own ID card number entered on the draft | only the person themself; a parent gets `403 SUBJECT_MUST_CONFIRM` |
| 15 or over, no ID card yet | a parent named on the record |

### Family book after birth (future plan)

> Prototype outside the MVP, off unless `FEATURE_FAMILY_BOOK=true`. Off, MoI does not make this call and the commune
> police services do not exist on the gateway.

With the flag on, right after the record is issued, MoI adds the child to the parents' family book at the commune police post
(ប៉ុស្តិ៍នគរបាលរដ្ឋបាល). It sends only what the book needs. If neither parent holds a book (as head of family or
spouse), the police post gets a task instead; the registration stands either way.

```mermaid
sequenceDiagram
  autonumber
  participant M as Commune (MoI)
  participant G as CamDX gateway
  participant PO as Police post
  participant W as Citizen portal

  M->>G: family-book-member-add<br/>record ref + version, KIDC, names, sex, DOB, parents' IDs
  Note over M,G: No informant, no occupation, no place of birth (any other field → 400)
  G->>PO: signed request (MoI only, per access rules)
  alt a parent holds a family book
    PO->>PO: Add the child as កូន<br/>evidence: certificate no., record version, CamDX request id
    PO-->>M: ADDED (book no., line)
  else no family book
    PO->>PO: Task "ត្រូវបង្កើតសៀវភៅគ្រួសារ"
    PO-->>M: PENDING_TASK
  end
  W->>G: family-book-get (the signed-in holder)
  G->>PO: signed request (the portal only)
  PO-->>W: the holder's family book
```

## 3. Reusing the record (school, ID office, passport)

The institution asks for exact fields. A parent approves for a child under 15. From 15, the young person decides,
but only once they have signed in to the citizen portal, and signing in with CamDigiKey needs a national ID card.
Until then a parent still approves. The portal holds the requests and signs the consent token; CamDigiKey takes no
part (the gateway refuses a token from any issuer but the portal). The gateway releases only what the access rules allow **and** the family approved. The token is bound to the
requester, the child, the purpose (one the access rules accept for that service) and the fields; it expires after 15
minutes, and the family can withdraw it before that.

```mermaid
sequenceDiagram
  autonumber
  participant I as School / GDI / Passport
  participant G as CamDX gateway
  participant W as Citizen portal
  participant A as Approver (signed in with CamDigiKey)
  participant M as Commune (MoI)

  I->>G: createConsentRequest (purpose, exact fields, KIDC)
  G->>W: forward (requester = calling institution)
  W->>G: getGuardians
  G->>M: signed request
  M-->>W: guardians + date of birth

  alt Under 15, or 15+ who has not signed in to the portal (no ID card, so no CamDigiKey)
    W->>A: Parent on the birth record approves
  else 15+ who has signed in to the portal
    W->>A: Only the young person approves
  end
  A->>W: Approve
  W->>W: Sign the consent token (iss PORTAL)
  W->>G: event consent.decided
  G->>I: deliver

  I->>G: getConsentToken (once, 15 min)
  G->>W: forward
  W-->>I: consent token

  I->>G: getRecord/KIDC + consent token
  G->>G: Check token (signed by the portal; requester, child, purpose, fields, expiry),<br/>not withdrawn, access rules, age rule (GDI 15+, Passport 18+)
  G->>M: signed request
  M-->>G: full birth record
  G->>G: Keep only access rules ∩ consent<br/>(down to mother.lastNameKh…)
  G-->>I: filtered, signed record
  Note over I: School gets parents' names only,<br/>not their ID numbers or DOB

  opt The family changes its mind
    A->>W: Withdraw
    W->>G: event consent.revoked
    G->>G: Record the withdrawal (before answering)
    G->>I: deliver (only to the requester)
    I->>G: getRecord/KIDC + the same token
    G-->>I: 403 CONSENT_REVOKED
  end
```

What each institution can receive:

| Who | Receives |
|---|---|
| School | Child's names, date of birth, gender, and the parents' names only |
| ID office (15+) | The whole record, both parents in full |
| Passport (18+) | Names, date of birth, gender, place of birth, nationality, the parents' names and nationality |

### Enrolling at school from the school's QR form (Flow 2)

Here the parent starts, not the school. The school publishes its enrolment form as a QR. The parent scans it with the
citizen portal and ticks one or more children. The form fills itself from the birth record. The parent confirms once,
and the application is sent to the school. That one tap in the portal is the consent: one consent per child, for this
school, these fields and the purpose "school enrolment". The school then pulls each record from MoI itself, exactly as
when it asks on its own (above), so the record never passes through the portal or the phone.

```mermaid
sequenceDiagram
  autonumber
  participant S as School (MoEYS)
  participant P as Parent
  participant W as Citizen portal
  participant G as CamDX gateway
  participant M as Commune registry (MoI)

  S->>S: Enrolment form EF-… (year, grades, the fields it asks for) as a QR
  P->>W: Scan the QR → /portal?enrol=EF-… → Login with CamDigiKey
  W->>G: getEnrollmentForm
  G->>S: the school's own form → "verified school"
  W->>G: getChildren (her children, with the parents' names)
  G->>M: signed request
  W->>G: listEnrollmentApplications (applications already made)
  G->>S: signed request
  W-->>P: children filled from the record (not stored); already applied or 15+ with own account → greyed out
  P->>W: Tick children, grade, contact phone → Confirm (= consent)
  W->>G: storeConsentRequest per child (requester MOEYS, SCHOOL_ENROLLMENT, the form's fields)
  W->>G: submitEnrollmentApplication { formId, children + consent request ids, contact phone }
  G->>S: application(s): SENT
  W->>G: approve each consent (portal-signed token) → event consent.decided
  G->>S: consent.decided
  S->>G: getConsentToken (once) → getRecord with the token
  G->>M: ACL ∩ consent: names, date of birth, sex, parents' names (no ID numbers)
  M-->>S: the record → application RECEIVED
  S->>G: notifyCitizen { subjects: [KIDC], kind, link } (never a parent's ID number)
  G->>W: the portal finds the child's parents at MoI → notification to those with an account
  S->>S: Accept (class) → student record, or Refuse (reason)
  S->>G: notifyCitizen ACCEPTED / REFUSED
  P->>W: My school applications (listEnrollmentApplications, fetched each time)
```

**Who builds what.** The team owns only the citizen portal. The other parts are what we assume the ministries
provide (mocked in the prototype, to confirm with them):

| Owner | What | New or existing |
|---|---|---|
| **Citizen portal** (ours) | The QR landing page, the children picker (greyed out when not allowed), the auto-filled preview, one-tap Confirm (= one consent per child), "My school applications" | New |
| **MoEYS must** | Serve the enrolment form (`getEnrollmentForm`); take a parent's application (`submitEnrollmentApplication`); report status (`listEnrollmentApplications`); notify the family by child (`notifyCitizen`) | New |
| | Pull each record from MoI with the consent token (`getConsentToken`, `getRecord`) | Existing |
| **MoI must** | List a parent's children (`getChildren`), now with the parents' names (names only) | Small change |
| | Send the record to the school (ACL ∩ consent); store the consent | Existing |
| **CamDX** | Register the three MoEYS services for the portal; let MoEYS use `notifyCitizen` | New entries |

**Rules.**
- Only a parent named on the child's birth record can apply.
- A child of 15 or older with their own portal account applies themself.
- A child already applied or enrolled at that school can't be picked again; after a refusal they can.
- Younger than usual for the grades is only a warning: the school decides.
- A parent without a phone gives the school the child's KIDC, and the school asks itself (the flow above). That still
  needs a parent to approve in the portal: see [known issue 4](known-issues.md).

### First national ID card

The teen has no ID card yet, so no CamDigiKey account and no portal sign-in: a parent approves the application. The teen comes in person;
the ID office takes the photo and fingerprints, measures the height and notes any identifying marks. The national ID
register (MoI) gives the new card number; nobody types the names or the date of birth again. With the new card the
teen opens their own CamDigiKey account, signs in to the citizen portal with it, and from then on only they approve
requests about themself.

```mermaid
sequenceDiagram
  autonumber
  participant D as ID office (GDI)
  participant G as CamDX gateway
  participant M as National ID register (MoI)
  participant C as CamDigiKey
  participant T as Teen's phone
  participant W as Citizen portal

  Note over D: A parent approved the application
  D->>G: registerNationalId/KIDC<br/>height, identifying marks
  G->>M: signed request
  M->>M: Check age 15+ and no card yet<br/>New 9-digit ID number<br/>Card filled from the birth record
  M-->>D: card + machine-readable zone
  M->>G: event national_id.issued
  G->>C: deliver
  C->>C: Add the card to the ID card table (KYC)
  T->>C: Register: details printed on the card + selfie
  C->>C: Check the details against the ID card table
  C-->>T: Own account, linked to the birth record (digital ID card)
  T->>W: Login with CamDigiKey (identity assertion)
  Note over W: The teen has a portal account:<br/>from now on only the teen approves
```

### First national ID card, applied for in the portal (Flow 3)

From 15 the parent's portal shows a reminder ("Makara can get his first national ID card"). The parent opens the
application, sees the child's details from the birth record (read-only), picks an ID office, types the current
address, and confirms once: that is the consent for GDI. GDI pulls the record from MoI itself, the teen goes to the
office for the photo and fingerprints, and the register gives the number and prints the address the office checked.
With the card, the teen opens CamDigiKey and signs in; from then on the teen decides (the hand-over above).

```mermaid
sequenceDiagram
  autonumber
  participant P as Parent
  participant W as Citizen portal
  participant G as CamDX gateway
  participant D as ID office (GDI)
  participant M as Commune registry (MoI)

  W->>G: getChildren · getIdApplicationForm · listIdApplications
  W-->>P: "Makara is 15: apply for his first card" (under 15: not yet; applied or issued: status)
  P->>W: ID office, current address → Confirm (= consent)
  W->>G: storeConsentRequest (requester GDI, NATIONAL_ID_APPLICATION)
  W->>G: submitIdApplication { office, current address, consent request }
  G->>D: application SENT
  W->>G: approve (portal-signed token) → consent.decided
  G->>D: consent.decided
  D->>G: getConsentToken (once) → getRecord
  G->>M: the record (GDI's ACL ∩ consent)
  D->>G: notifyCitizen { subjects: [KIDC], ID_APPLICATION_READY }
  Note over D: The teen comes in: photo, fingerprints, height
  D->>G: registerNationalId { height, marks, current address }
  G->>M: new 9-digit number, card filled from the record, address as checked
  D->>G: notifyCitizen ID_CARD_ISSUED
```

| Owner | What | New or existing |
|---|---|---|
| **Citizen portal** (ours) | Reminder from 15, the application (child read-only from MoI, office, current address), one Confirm = consent, status up to the hand-over | New |
| **GDI must** | Serve its offices and fields (`getIdApplicationForm`); take a parent's application (`submitIdApplication`); report status (`listIdApplications`); notify the family by child | New |
| | Pull the record with the consent; counter biometrics; issue the card | Existing |
| **MoI must** | Register the card with the current address GDI checked (`registerNationalId` takes `residenceVillageCode`) | Small change |
| **CamDX** | Register the three GDI services for the portal; let GDI use `notifyCitizen` | New entries |

Today's office-starts flow (the ID office types the KIDC and asks for consent) stays as the fallback. Fees, lost or
renewed cards, time slots and a teen with no parent on the birth record are a future plan (see
[known-issues.md](known-issues.md#future-plan)).

### A passport, applied for in the portal (Flow 4)

The adult applies for themself: from 18 they have an ID card, so CamDigiKey and a portal account. Their details come
from their ID card (the register at MoI) and their ID number was verified by CamDigiKey at sign-in; they pick a
passport office and confirm once (their own consent). The passport office pulls the birth record from MoI (CamDX
releases it only for 18+), the person comes in for the photo and fingerprints, and the office issues the passport
(valid 10 years). Notifications go to the person only: for an adult, never to the parents.

```mermaid
sequenceDiagram
  autonumber
  participant A as Adult (18+)
  participant W as Citizen portal
  participant G as CamDX gateway
  participant P as Passport office
  participant M as Commune registry (MoI)

  A->>W: Login with CamDigiKey (ID number verified)
  W->>G: getPassportApplicationForm · listPassportApplications · getIdCard
  W-->>A: My details (from my ID card), may I apply (18+, a birth record, once)
  A->>W: Passport office → Confirm (= my consent)
  W->>G: storeConsentRequest (requester PASSPORT, PASSPORT_APPLICATION)
  W->>G: submitPassportApplication { office, my ID number, consent request }
  G->>P: application SENT
  W->>G: approve → consent.decided
  P->>G: getConsentToken (once) → getRecord
  G->>M: the record (PASSPORT's ACL ∩ consent, 18+ only)
  P->>G: notifyCitizen { subjects: [KIDC], PASSPORT_APPLICATION_READY }
  Note over P: Photo, fingerprints at the counter
  P->>P: Issue: number, valid 10 years
  P->>G: notifyCitizen PASSPORT_ISSUED (the person, not the parents)
```

| Owner | What | New or existing |
|---|---|---|
| **Citizen portal** (ours) | Passport section (my details from my ID card, office, one confirm = my consent, status) | New |
| **Passport office must** | Serve its offices (`getPassportApplicationForm`); take the person's application (`submitPassportApplication`); report status (`listPassportApplications`); notify the person; issue at the counter | New |
| | Pull the record with the consent (18+) | Existing |
| **MoI must** | Send the record with consent; the person's own ID card to the portal | Existing |
| **CamDX** | Register the passport office's three services; let it notify by person | New entries |
| **Web** | A minimal passport office screen (`/passport`) | New |

Minors' passports, fees, express service, other passport types, renewal, lost passports and delivery are a future plan.

## 4. Corrections

The commune corrects a record once. Only institutions that already hold the record are told, and only about the fields
they hold: the notice carries the field **names**, never the values. Each holder then pulls the new values through
CamDX (`getRecordUpdate`), which only a holder may call and which returns only the fields it holds. A change only a
court may order is refused until the clerk enters the court decision number.

```mermaid
flowchart TD
  K[Clerk requests a correction] --> T{One of the 9 types?}
  T -- No --> CN{Court decision<br/>number entered?}
  T -- Yes --> S{Small, clerical change?<br/>e.g. ≤ 2 letters in a name,<br/>DOB within 31 days}
  S -- No --> CN
  CN -- No --> CO[422 COURT_ORDER_REQUIRED]
  CN -- Yes --> V
  S -- Yes --> V[Re-validate the whole record]
  V --> R[Save version N+1 + history<br/>+ court decision number, if any]
  R --> E[Notice record.corrected:<br/>version + changed field NAMES]
  E --> F{Which institutions hold<br/>this person's record?}
  F --> Sc[School: told the fields it holds]
  F --> Gd[GDI: told the fields it holds]
  F -. never received it .-> X[Passport: not told]
  Sc --> P[getRecordUpdate via CamDX<br/>holders only, fields held only]
  Gd --> P
  P --> U[Update the copy + change log]
```

### A correction asked for in the portal (Flow 5)

The family no longer has to go to the commune to report a mistake. Whoever decides for the person asks in the portal:
a parent on the record for a child, or the person themself from 15 once they have a portal account (the same rule as
consent). Only the commune's clerical fixes can be asked for there: the spelling of the name (Khmer or Latin), the date
of birth and the place of birth. The portal checks it first with MoI, using the same rules as the commune's own
corrections, and shows old → new. A change only a court may order is refused at that point. A commune clerk always
decides: applies it (an ordinary correction, so holders are told and pull as above), asks the family to bring documents
to the office, or refuses it. The family is told each answer. Families without a phone still ask at the commune office,
and the clerk starts the correction there.

```mermaid
sequenceDiagram
  autonumber
  participant F as Parent (or the person, 15+)
  participant W as Citizen portal
  participant G as CamDX gateway
  participant M as Commune registry (MoI)
  participant K as Commune clerk
  participant H as Holders (school, GDI…)

  F->>W: Login with CamDigiKey (ID number verified)
  W->>G: getChildren · listCorrectionRequests · getGuardians
  W-->>F: The records I decide for, with the details I may ask to correct
  F->>W: What is wrong, the right value, why → Check
  W->>G: previewCorrectionRequest { record, change, my ID number, my role }
  G->>M: Parent on the record (or the card holder)? Clerical? (commune rules)
  M-->>W: old → new (or 422 COURT_ORDER_REQUIRED)
  F->>W: Send to the commune
  W->>G: requestCorrection → kept at MoI (PENDING)
  K->>M: Requests from the portal: who asked, old → new, why
  alt Proof needed
    K->>M: Ask for documents (brought to the office)
    M->>G: notifyCitizen CORRECTION_DOCUMENTS_REQUESTED
  end
  K->>M: Apply (or refuse, with the reason)
  M->>M: Version N+1 + history (an ordinary correction)
  M->>G: record.corrected (field names) → holders pull (getRecordUpdate)
  G->>H: notice, then the values they hold
  M->>G: notifyCitizen { subjects: [KIDC], CORRECTION_APPLIED }
  G->>W: tell whoever decides for the person
```

| Owner | What | New or existing |
|---|---|---|
| **Citizen portal** (ours) | "Fix a mistake on a birth record": the records I decide for, what may be asked for, check (old → new), send, status and the commune's answer | New |
| **MoI must** | Accept a correction request from the portal (`previewCorrectionRequest`, `requestCorrection`); check the requester against the record; keep it for a clerk; report status (`listCorrectionRequests`); let the clerk apply, ask for documents or refuse; notify the family | New |
| | Clerical vs court rules, new version, holders told and pulling, the issued card flagged | Existing |
| **CamDX** | Register MoI's three new services for the portal | New entries |
| **Web** | Requests from the citizen portal in the commune's Corrections tab | New |

Uploading documents, court-ordered changes in the portal, other kinds of correction (sex, parents, the address at
birth) and withdrawing a request are a future plan.

### After a correction: ID cards and passports already issued

A printed ID card or passport cannot change itself. When a correction changes a field printed on it (names, sex, date
or place of birth, nationality), it stays valid but now differs from the birth record:

- **The national ID register (MoI)** marks the person's card ("differs from the birth record: replacement needed") and
  tells whoever decides for the person in the portal (`ID_CARD_REPLACEMENT_NEEDED`).
- **The passport office** (a holder, told by the usual `record.corrected` notice) marks an issued passport and tells
  the person (`PASSPORT_REPLACEMENT_NEEDED`).
- **The portal** shows the warning on "My national ID card" and on the passport.
- **CamDigiKey** keeps checking against the card as printed, which still matches the card in the person's pocket.

Replacing the card or passport is a future plan (with lost and renewed cards).

## 5. CamDigiKey KYC

These endpoints copy the published CamDigiKey KYC API (paths, request fields, response format). The scoring and the
ID card table are mock data.

```mermaid
sequenceDiagram
  participant I as MoH / MoI / GDI
  participant G as CamDX gateway
  participant K as CamDigiKey KYC

  I->>G: POST /r1/CAMBODIA/GOV/CAMDX-20201222/CAMDIGIKEY_KYC/info-v2.1<br/>idNumber, names Kh/En, gender, dob, issuedDate, expiredDate
  G->>K: signed request
  K->>K: Compare 8 fields with the ID card table
  K-->>I: { error: 0, data: { score, incorrectFields } }
  Note over I,G: A school calling this gets 403 ACCESS_DENIED
```

The same paths work for `info-face-v2.1` and `ocr-idcard-v2.1`.
