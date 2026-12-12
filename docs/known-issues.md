# Known issues

Open problems found while building the prototype, to fix later. Each entry says what goes wrong, who it affects, and
where to start.

## Flow 1 (getting a birth certificate)

### 1. Families without a phone are not told the outcome

- **What happens:** "please re-confirm" and "registered" reach a parent only as a portal notification. A family
  without a phone (no CamDigiKey, so no portal account) is told nothing. They must come back and ask, or the clerk
  must remember to call them in.
- **Who:** families who use the commune office and have no portal account.
- **Where:** `notifiesRequester` and the `notifyCitizen` calls in
  `apps/institutions/src/moi-registry/birth-requests.service.ts` and `moi.service.ts`. `notifyCitizen` returns how
  many people it reached (0 = no account), but nothing records or shows that.
- **Suggested fix:**
  - Record whether the parent was reached.
  - Give the commune a status list of office requests: "registered, waiting for pickup" and "waiting for the
    thumbprint", flagged "no portal account: contact the family".
  - Print a paper notice to collect the certificate.

### 2. The village chief reminder is only a label

- **What happens:** for a notice unclaimed for 20 days or more, "រំលឹក" returns `VILLAGE_CHIEF` when the mother has no
  portal account. The commune sees "contact via the village chief", but:
  - there is no list of families for the chief;
  - nothing records that the family was reached;
  - the reminder cannot be sent again or followed up.
- **Who:** families without a portal account whose notice is not claimed.
- **Where:** MOH `remind` in `apps/institutions/src/moh/moh.module.ts`; the commune's unclaimed list
  (`UnclaimedNotices` in `apps/web/src/routes/Commune.tsx`).
- **Suggested fix:** a per-village list for the chief (reference and village only: MoI does not know the mother's
  name), and a "family reached" mark with a date.

### 3. A parent without a national ID card

- **What happens:** the parents' identity comes from GDI by ID number. A mother with no ID card shows "not in the
  register" in the preview, and the flow does not say what to do next.
  - The automatic check "IDs valid at GDI" fails, so the clerk cannot approve.
  - She also has no CamDigiKey, so she cannot use the portal.
- **Who:** mothers (or fathers) without a national ID card.
- **Needs a decision first:** is it the late or declaration route, a witness or village chief statement, or a
  registration with the identity marked as unverified?
- **Where:** `getParentIdentity` / `autoChecks` (`IDS_VALID_AT_GDI`) in
  `apps/institutions/src/moi-registry/birth-request-flow.ts`; the preview's "not in the register" badge in
  `apps/web/src/ui/BirthRequestPreview.tsx`.

## Flow 2 (school enrolment)

### 4. A parent without a phone cannot approve the school's request

- **What happens:** without a phone, the parent tells the school the child's ID (KIDC) and the school requests the
  record itself (the school-starts-it flow). That request still waits for a parent to approve it in the citizen
  portal. A parent without a phone has no CamDigiKey, so no portal: the request waits forever, unless the other
  parent, named on the birth record, approves it.
- **Who:** families where no parent named on the birth record has a phone.
- **Needs a decision first:** may a school record consent for a parent, for example with a thumbprint at the school
  office as at the commune office in Flow 1? That would need MoEYS to record the thumbprint, and the citizen portal
  to accept an "assisted consent" from the school. It is a trust and policy question, not only code.
- **Where:** consent approval in `apps/institutions/src/portal/portal.service.ts` (`approve`, `decideApprover`); the
  school's request in `apps/institutions/src/moeys-school/moeys.module.ts` (`access-requests`).

## Tests and tooling

### 5. The e2e test server sometimes stops answering mid-run

- **What happens:** in 2 of 5 `pnpm test:future` runs, the institutions test server (port 4600) refused connections
  partway through. Many e2e tests then failed with `ECONNREFUSED`. It did not happen with server logging on.
- **Where to start:**
  - Run with `E2E_LOG=<file>` (in `tests/e2e/global-setup.ts`) to keep the server output and the exit code.
  - `tests/e2e/global-teardown.ts` kills the servers without waiting for them to exit. A run started right after
    another may find the old server still on the port.

### 6. The browser rehearsal has not been run since Flow 1 changed

- **What happens:** `pnpm rehearse` (`apps/web/rehearsal/rehearsal.spec.ts`) has updated expectations for presenter
  scenarios A, B and G, but has not been run against them.
- **Where to start:**
  - Run `pnpm --filter @rr/web rehearse` with the stack up.
  - The Playwright browser must be downloaded first (`npx playwright install chromium`), or set
    `channel: 'chrome'` in its config.

## Future plan

Moved out of the MVP on 2026-12-13 to reach it sooner. Not built; listed so they are not lost.

- **National ID (Flow 3):**
  - fees;
  - lost, stolen or renewed cards;
  - time slots at the ID office (today the teen comes during opening hours);
  - checking the current address against the commune police's residence book through CamDX (today the office checks
    it at the counter);
  - a teen with no parent on the birth record.
- **Corrections (Flow 5):**
  - replacing an ID card or passport that differs from the corrected birth record (today it is only marked and the
    holder is told);
  - uploading documents with a request (today the clerk asks the family to bring them to the commune office);
  - asking in the portal for a court-ordered change (a new name), or for other corrections: sex, the address at birth,
    a parent's details, a duplicate registration (today these are made at the commune office);
  - a parent's name spelled wrong on the child's record: it comes from the parent's own ID card, so it is corrected
    there (GDI), not on the child's record;
  - withdrawing a request before the clerk decides.
- **Passport (Flow 4):** minors' passports, fees and payment, express service, passport types other than ordinary,
  renewal, lost or stolen passports, home delivery.
- **Flow 2:** a parent without a phone approving the school's request (known issue 4).
- **Other documents (moved to the future plan on 2026-12-13):** the family book (behind `FEATURE_FAMILY_BOOK`), the
  residence book, marriage and death. Paper certificates and declared births stay built (Flow 1 uses the declaration
  form) but are not confirmed yet. They work in
  the prototype but were designed before the "portal only, no personal data in the portal" rules.
