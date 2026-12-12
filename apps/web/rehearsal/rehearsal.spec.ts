/**
 * Demo rehearsal: drives /presenter in split view, scenario by scenario, like the presenter will.
 * After every step it checks that (1) the right panes updated by themselves and (2) /exchange
 * (open in a second window, as on the projector) shows the message. Timings and screenshots are
 * written to docs/rehearsal/.
 *
 * Follows the servers' feature flags (GET /health): with FEATURE_FAMILY_BOOK off (the MVP) there is no A5, B4 is the
 * plain confirm, and no family-book packet may appear; with it on, the family-book checks run instead.
 */
import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/rehearsal');
const GW = process.env.GATEWAY_URL ?? 'http://127.0.0.1:4000';
const INST = process.env.INSTITUTIONS_URL ?? 'http://127.0.0.1:4100';

type Check = { pane?: 'L' | 'R'; text: string | RegExp; within?: number } | { exchange: string | RegExp };

interface Plan {
  step: string;
  scenario: string;
  expect: Check[];
  /** true: only with the family book on; false: only with it off. */
  familyBook?: boolean;
}

/** Whether the servers run with the family book (FEATURE_FAMILY_BOOK), read once from /health. */
let FAMILY_BOOK = false;
test.beforeAll(async () => {
  const health = (await (await fetch(`${INST}/health`)).json()) as { features?: { familyBook?: boolean } };
  FAMILY_BOOK = health.features?.familyBook === true;
  console.log(`family book (FEATURE_FAMILY_BOOK): ${FAMILY_BOOK ? 'on' : 'off (MVP)'}`);
});

/** What must become visible after each step (English UI for stable assertions). */
const PLAN_ALL: Plan[] = [
  { scenario: 'A', step: 'A1', expect: [{ pane: 'L', text: 'Birth notice saved' }, { pane: 'L', text: 'Slip for the mother' }, { exchange: /sendBirthSignal/ }] },
  { scenario: 'A', step: 'A1b', expect: [{ pane: 'R', text: 'From the hospital notice' }, { pane: 'R', text: 'KEO SOVANN' }, { exchange: /getBirthNotice/ }, { exchange: /getParentIdentity/ }] },
  { scenario: 'A', step: 'A2', expect: [{ pane: 'L', text: 'Notice reference valid at MOH' }, { pane: 'R', text: 'Submitted' }, { exchange: /submitBirthRequest/ }] },
  { scenario: 'A', step: 'A3', familyBook: false, expect: [{ pane: 'L', text: 'Registered — birth record issued' }, { pane: 'L', text: /\b1\d{9}\b/ }, { exchange: /setBirthNoticeStatus/ }] },
  {
    scenario: 'A',
    step: 'A3',
    familyBook: true,
    expect: [{ pane: 'L', text: 'Registered — birth record issued' }, { pane: 'L', text: /\b1\d{9}\b/ }, { exchange: /setBirthNoticeStatus/ }, { exchange: /family-book-member-add/ }],
  },
  { scenario: 'A', step: 'A4', expect: [{ pane: 'L', text: 'សេចក្តីចម្លងសំបុត្រកំណើត' }, { pane: 'L', text: 'Copy of birth certificate — prototype' }, { pane: 'R', text: 'Valid certificate' }] },
  { scenario: 'A', step: 'A5', familyBook: true, expect: [{ pane: 'L', text: 'From MOI ✓ — no need to bring the birth certificate' }, { pane: 'L', text: 'KEO SOVANN' }, { exchange: /family-book-member-add/ }] },
  { scenario: 'B', step: 'B1', expect: [{ pane: 'R', text: 'NAME_ROMANISATION_MISMATCH' }] },
  { scenario: 'B', step: 'B2', expect: [{ pane: 'R', text: 'Submitted' }, { exchange: /submitBirthRequest/ }] },
  { scenario: 'B', step: 'B3', expect: [] },
  { scenario: 'B', step: 'B4', expect: [{ pane: 'L', text: 'Waiting for the parent to re-confirm your change' }, { pane: 'R', text: 'SOPHA' }] },
  { scenario: 'B', step: 'B5', expect: [{ pane: 'R', text: /\b1\d{9}\b/ }, { exchange: /reconfirmBirthRequest/ }] },
  { scenario: 'B', step: 'B6', expect: [{ pane: 'L', text: 'Correction requests' }, { exchange: /reportBirthNoticeMistake/ }] },
  { scenario: 'C', step: 'C1', expect: [{ pane: 'L', text: 'Enrolment form (QR)' }] },
  { scenario: 'C', step: 'C2', expect: [{ pane: 'R', text: 'Verified school' }, { pane: 'R', text: 'HENG DARA' }] },
  { scenario: 'C', step: 'C3', expect: [{ pane: 'R', text: 'Sent to the school' }, { exchange: /submitEnrollmentApplication/ }] },
  { scenario: 'C', step: 'C4', expect: [{ pane: 'L', text: 'Received by the school' }, { exchange: /getRecord/ }] },
  { scenario: 'C', step: 'C5', expect: [{ pane: 'L', text: 'Accepted' }, { pane: 'R', text: 'Accepted' }] },
  { scenario: 'C', step: 'C6', expect: [{ exchange: /CONSENT_REQUIRED/ }] },
  // The mother withdraws one school-enrolment consent: CamDX keeps the withdrawal (consent.revoked) and refuses the token from then on.
  { scenario: 'C', step: 'C7', expect: [{ pane: 'R', text: 'withdrawn' }, { exchange: /consent\.revoked/ }] },
  // Flow 3: no ID card yet → no CamDigiKey, so his father applies in the portal; GDI pulls the record from MoI.
  { scenario: 'D', step: 'D1', expect: [{ pane: 'R', text: /can get their first national ID card/ }] },
  { scenario: 'D', step: 'D2', expect: [{ pane: 'R', text: 'Sent to the ID office' }, { exchange: /submitIdApplication/ }] },
  { scenario: 'D', step: 'D3', expect: [{ pane: 'L', text: 'Awaiting photo & fingerprints' }, { pane: 'L', text: 'PICH MAKARA' }, { exchange: /getRecord/ }] },
  { scenario: 'D', step: 'D4', expect: [{ pane: 'L', text: /Issued: \d{9}/ }, { exchange: /registerNationalId/ }, { exchange: /national_id\.issued · delivery/ }] },
  // He opens CamDigiKey with the card (eKYC) and signs in to the portal; both show the card, read from the register.
  { scenario: 'D', step: 'D5', expect: [{ pane: 'L', text: 'PICH<<MAKARA' }, { pane: 'R', text: 'PICH<<MAKARA' }, { exchange: /getIdCard/ }] },
  { scenario: 'D', step: 'D6', expect: [{ pane: 'R', text: /Only .*PICH MAKARA.* can approve now/ }] },
  { scenario: 'D', step: 'D7', expect: [{ pane: 'L', text: 'under 15' }, { exchange: /SUBJECT_TOO_YOUNG/ }] },
  { scenario: 'E', step: 'E1', expect: [{ pane: 'L', text: 'TEP CHANMONEY' }, { pane: 'R', text: 'TEP CHANMONEY' }] },
  // Flow 5: the mother asks in the portal; MoI checks it (clerical) and keeps it for the clerk.
  { scenario: 'E', step: 'E2', expect: [{ pane: 'R', text: 'Waiting for the commune' }, { pane: 'L', text: 'Requests from the citizen portal' }, { exchange: /requestCorrection/ }] },
  // The clerk applies it. The notice names the field only; the school pulls the value (getRecordUpdate, holders only).
  {
    scenario: 'E',
    step: 'E3',
    expect: [{ pane: 'R', text: 'Updated from root record' }, { pane: 'R', text: 'TEP CHANMONY' }, { exchange: /record\.corrected · delivery/ }, { exchange: /getRecordUpdate/ }],
  },
  { scenario: 'E', step: 'E4', expect: [{ pane: 'R', text: 'Corrected: version 2' }] },
  { scenario: 'E', step: 'E5', expect: [{ pane: 'L', text: 'TEP CHANMONY' }] },
  { scenario: 'F', step: 'F1', expect: [{ pane: 'L', text: 'Court order required' }, { exchange: /COURT_ORDER_REQUIRED/ }] },
  // With the court decision number the change applies, and the holders pull it like any correction.
  { scenario: 'F', step: 'F2', expect: [{ pane: 'L', text: /Ordered by court decision/ }, { pane: 'R', text: 'SAO VICHEKA' }, { exchange: /getRecordUpdate/ }] },
  { scenario: 'G', step: 'G1', expect: [{ exchange: /remindBirthNotice/ }] },
  { scenario: 'G', step: 'G2', expect: [{ pane: 'L', text: 'Confirmed with a thumbprint' }, { exchange: /getBirthNotice/ }, { exchange: /getParentIdentity/ }] },
  { scenario: 'G', step: 'G3', expect: [{ pane: 'L', text: 'Registered — birth record issued' }, { exchange: /setBirthNoticeStatus/ }] },
  { scenario: 'G', step: 'G4', expect: [{ pane: 'L', text: 'Copy of birth certificate — prototype' }, { pane: 'R', text: 'Valid certificate' }] },
  { scenario: 'G', step: 'G5', expect: [{ pane: 'L', text: 'More than 30 days after the birth' }] },
  { scenario: 'G', step: 'G6', expect: [{ exchange: /NO_BIRTH_NOTICE|NOT_FOUND/ }] },
  { scenario: 'H', step: 'H1', expect: [{ pane: 'R', text: 'You can apply for an ordinary passport' }] },
  { scenario: 'H', step: 'H2', expect: [{ pane: 'R', text: 'Sent to the passport office' }, { exchange: /submitPassportApplication/ }] },
  { scenario: 'H', step: 'H3', expect: [{ pane: 'L', text: 'Issue the passport' }, { exchange: /getRecord/ }] },
  { scenario: 'H', step: 'H4', expect: [{ pane: 'L', text: 'Passport issued' }, { pane: 'R', text: 'Passport issued' }] },
  { scenario: 'H', step: 'H5', expect: [] },
  { scenario: 'H', step: 'H6', expect: [{ pane: 'R', text: 'Your passport differs from your corrected birth record' }, { exchange: /record\.corrected/ }] },
];

const frame = (page: Page, pane: 'L' | 'R'): FrameLocator => page.frameLocator('iframe').nth(pane === 'L' ? 0 : 1);

test('rehearse the full demo through /presenter', async ({ page, context, request }) => {
  mkdirSync(OUT, { recursive: true });
  const log: string[] = [];
  const findings: string[] = [];
  const note = (s: string) => {
    log.push(s);
    console.log(s);
  };

  // Fresh data, English UI for assertions.
  await request.post(`${GW}/admin/reset`);
  await request.post(`${INST}/admin/reset`);
  await context.addInitScript(() => localStorage.setItem('rr:prefs', JSON.stringify({ lang: 'en', khmerNumerals: false, showLunar: true })));

  // Projector window: /exchange.
  const exchange = await context.newPage();
  await exchange.goto('/exchange');
  await expect(exchange.getByText('Live').first()).toBeVisible({ timeout: 10_000 });

  await page.goto('/presenter');
  await expect(page.getByTestId('presenter-bar')).toBeVisible();
  page.on('dialog', (d) => void d.accept());

  const PLAN = PLAN_ALL.filter((p) => p.familyBook === undefined || p.familyBook === FAMILY_BOOK);
  for (const p of PLAN) {
    await page.getByTestId(`scenario-${p.scenario}`).click();
    const li = page.locator(`li[data-step="${p.step}"]`);
    const rowsBefore = await exchange.locator('tbody tr').count();
    const t0 = Date.now();
    await li.getByRole('button', { name: `Run ${p.step}` }).click();
    await expect(li).toHaveAttribute('data-status', /done|failed/, { timeout: 60_000 });
    const stepMs = Date.now() - t0;
    const status = await li.getAttribute('data-status');
    const message = (await li.getByTestId('step-message').textContent().catch(() => '')) ?? '';
    if (status === 'failed') findings.push(`BROKEN ${p.step}: step failed — ${message}`);

    const checks: string[] = [];
    for (const c of p.expect) {
      const c0 = Date.now();
      try {
        if ('exchange' in c) {
          await expect(exchange.locator('tbody').getByText(c.exchange).first()).toBeVisible({ timeout: 8_000 });
          checks.push(`exchange ✓ ${c.exchange} (+${Date.now() - c0}ms)`);
        } else {
          await expect(frame(page, c.pane!).getByText(c.text).first()).toBeVisible({ timeout: c.within ?? 10_000 });
          const ms = Date.now() - c0;
          checks.push(`${c.pane} ✓ ${String(c.text)} (+${ms}ms)`);
          if (ms > 4000) findings.push(`SLOW ${p.step}: pane ${c.pane} took ${ms}ms to show "${String(c.text)}"`);
        }
      } catch {
        const where = 'exchange' in c ? 'exchange' : `pane ${c.pane}`;
        findings.push(`BROKEN ${p.step}: ${where} never showed "${String('exchange' in c ? c.exchange : c.text)}"`);
        checks.push(`✘ ${where} ${String('exchange' in c ? c.exchange : c.text)}`);
      }
    }
    // The CamDX lane between the panes is the main view: the step's messages must land there too.
    // MVP (family book off): MOI never calls the commune police, so no police packet may reach the lane.
    if (!FAMILY_BOOK && (p.step === 'A3' || p.step === 'B5')) {
      if ((await page.getByTestId('lane-packet').filter({ hasText: 'family-book' }).count()) === 0) checks.push('lane ✓ no family-book packet (MVP)');
      else findings.push(`BROKEN ${p.step}: a family-book packet reached the lane with FEATURE_FAMILY_BOOK off`);
    }
    if (p.step === 'A5') {
      try {
        await expect(page.getByTestId('lane-packet').filter({ hasText: 'family-book-member-add' }).first()).toBeVisible({ timeout: 8_000 });
        checks.push('lane ✓ MOI → commune police family-book-member-add');
      } catch {
        findings.push('BROKEN A5: lane never showed family-book-member-add');
      }
    }
    if (p.step === 'F1') {
      const refused = page.getByTestId('lane-packet').filter({ hasText: 'COURT_ORDER_REQUIRED' }).first();
      try {
        await expect(refused).toBeVisible({ timeout: 8_000 });
        await expect(refused).toHaveAttribute('data-status', 'rejected');
        checks.push('lane ✓ refused packet (red)');
      } catch {
        findings.push('BROKEN F1: lane never showed the refused correction in red');
      }
    }
    const newRows = (await exchange.locator('tbody tr').count()) - rowsBefore;
    if (stepMs > 6000) findings.push(`SLOW ${p.step}: step took ${stepMs}ms`);
    note(`${p.step} [${status}] ${stepMs}ms · exchange +${newRows} rows · "${message.trim()}"\n    ${checks.join('\n    ')}`);
    await page.screenshot({ path: path.join(OUT, `${p.step}-presenter.png`) });
    if (['A1b', 'A5', 'C1', 'C6', 'D4', 'D5', 'D7', 'E2', 'E3', 'F1', 'F2'].includes(p.step)) await exchange.screenshot({ path: path.join(OUT, `${p.step}-exchange.png`) });
  }

  // Exchange drill-down: signed headers + stripped fields on a minimised read.
  const getRecordRow = exchange.locator('tbody tr', { hasText: 'getRecord' }).filter({ hasText: 'stripped' }).first();
  if (await getRecordRow.count()) {
    await getRecordRow.click();
    await expect(exchange.getByText('X-Road-Signature')).toBeVisible();
    await exchange.waitForTimeout(800); // let the drawer finish sliding in
    await exchange.screenshot({ path: path.join(OUT, 'exchange-detail.png') });
    note('exchange detail ✓ signed headers + stripped fields');
  } else {
    note('exchange detail: no minimised getRecord row with stripped fields in this run');
  }

  // Khmer screenshots of the main screens.
  await context.addInitScript(() => localStorage.setItem('rr:prefs', JSON.stringify({ lang: 'km', khmerNumerals: true, showLunar: true })));
  for (const [name, url] of [
    ['km-commune', '/commune?tab=records'],
    ['km-citizen', '/citizen?as=U-100000004'],
    ['km-portal', '/portal?as=U-100000004'],
    ['km-school', '/school?school=S-PP-002'],
    ['km-exchange', '/exchange'],
    ...(FAMILY_BOOK ? ([['km-police', '/police?q=FB-120101-0035']] as const) : []),
  ] as const) {
    const p2 = await context.newPage();
    await p2.goto(url);
    await p2.waitForTimeout(1500);
    await p2.screenshot({ path: path.join(OUT, `${name}.png`) });
    await p2.close();
  }

  writeFileSync(path.join(OUT, 'rehearsal-log.txt'), [...log, '', 'FINDINGS:', ...(findings.length ? findings : ['none'])].join('\n'));
  console.log('\nFINDINGS:\n' + (findings.join('\n') || 'none'));
  expect(findings.filter((f) => f.startsWith('BROKEN'))).toEqual([]);
});

test('CamDX lane: A1b puts the pull MOI → MOH on the lane; it opens with headers and its hash-chain entry', async ({ page, context, request }) => {
  await request.post(`${GW}/admin/reset`);
  await request.post(`${INST}/admin/reset`);
  await context.addInitScript(() => {
    localStorage.setItem('rr:prefs', JSON.stringify({ lang: 'en', khmerNumerals: false, showLunar: true }));
    sessionStorage.removeItem('rr:presenter');
  });
  await page.goto('/presenter');
  const lane = page.getByTestId('exchange-lane');
  await expect(lane).toBeVisible();
  await expect(lane.getByText('Waiting for messages…')).toBeVisible();

  // A1: the hospital saves the notice; it stays at MoH, so nothing crosses CamDX.
  const li = page.locator('li[data-step="A1"]');
  await li.getByRole('button', { name: 'Run A1' }).click();
  await expect(li).toHaveAttribute('data-status', 'done', { timeout: 60_000 });
  await expect(lane.getByTestId('lane-packet').filter({ hasText: /createDraft|findBirthNotices/ })).toHaveCount(0);

  // A1b: the mother asks in the portal; MOI pulls the notice from MOH. Signed, with its consent chip and the service name.
  const lib = page.locator('li[data-step="A1b"]');
  await lib.getByRole('button', { name: 'Run A1b' }).click();
  await expect(lib).toHaveAttribute('data-status', 'done', { timeout: 60_000 });
  const packet = lane.getByTestId('lane-packet').filter({ hasText: 'findBirthNotices' }).first();
  await expect(packet).toBeVisible({ timeout: 10_000 });
  await expect(packet).toHaveAttribute('data-status', 'ok');
  await expect(packet.getByTestId('chip-consent')).toBeVisible();
  await expect(packet.getByTestId('chip-signed')).toHaveText('✓ signed');
  await expect(packet.getByTestId('chip-service')).toHaveText('moh-birth-notify/findBirthNotices');
  await expect(packet.getByText('MOI')).toBeVisible();

  // Click → drawer: X-Road headers, minimised payload, hash-chain entry.
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, 'lane-A1b.png') });
  await packet.click();
  const drawer = page.getByTestId('message-drawer');
  await expect(drawer.getByText(/X-Road-Client: CAMBODIA\/GOV\/MOI\//)).toBeVisible();
  await expect(drawer.getByTestId('payload-shape')).toBeVisible();
  await expect(drawer.getByTestId('chain-entry')).toContainText('Unchanged and linked');
  await expect(drawer.getByTestId('chain-status')).toContainText('intact');
  await page.waitForTimeout(400); // let the drawer finish sliding in
  await page.screenshot({ path: path.join(OUT, 'lane-A1b-message.png') });
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
});

test('backup plan: realtime stream down → polling, manual refresh, paste instead of camera', async ({ page, context, request }) => {
  mkdirSync(OUT, { recursive: true });
  await context.addInitScript(() => localStorage.setItem('rr:prefs', JSON.stringify({ lang: 'en', khmerNumerals: false, showLunar: true })));
  // Simulate Realtime/SSE failure (e.g. venue Wi-Fi proxy kills long-lived connections).
  await context.route('**/exchange/stream', (route) => route.abort());

  await page.goto('/school?school=S-PP-003');
  await expect(page.getByText('Polling').first()).toBeVisible({ timeout: 15_000 });

  // Drive a consent round-trip from "outside" and check the school screen still catches up by polling.
  const recs = await (await request.get(`${INST}/moi/clerk/records?q=HENG`)).json();
  const rid = recs[0].kidc as string;
  const ar = await (await request.post(`${INST}/moeys/access-requests`, { data: { schoolId: 'S-SR-001', rootRecordId: rid } })).json();
  await page.goto('/school?school=S-SR-001');
  await expect(page.getByText('Waiting for a parent to approve')).toBeVisible({ timeout: 10_000 });
  // Sign in to the portal with CamDigiKey (identity assertion), then approve there.
  const cdk = await (await request.post(`${INST}/camdigikey/login`, { data: { userId: 'U-100000004' } })).json();
  const assertion = await (await request.post(`${INST}/camdigikey/me/identity-assertion`, { headers: { authorization: `Bearer ${cdk.sessionToken}` } })).json();
  const portal = await (await request.post(`${INST}/portal/sessions`, { data: { assertion: assertion.identityAssertion } })).json();
  const t0 = Date.now();
  await request.post(`${INST}/portal/consent-requests/${ar.consentRequestId}/approve`, { headers: { authorization: `Bearer ${portal.sessionToken}` } });
  await expect(page.getByText('Filled from the root record via CamDX')).toBeVisible({ timeout: 12_000 });
  console.log(`polling fallback: school updated ${Date.now() - t0}ms after approval (stream blocked)`);

  // Manual refresh button exists on every institution screen.
  await page.getByRole('button', { name: 'Refresh' }).click();

  // Paste instead of camera on /verify (no camera on the projector laptop).
  const cert = await (await request.get(`${INST}/moi/clerk/records/${rid}/certificate`)).json();
  await page.goto('/verify');
  await page.getByLabel('Paste code').fill(cert.qrToken);
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.getByText('Valid certificate')).toBeVisible();
  await page.screenshot({ path: path.join(OUT, 'backup-verify-paste.png') });
});


/**
 * The two demo paths, clicker only (ArrowRight) from a reset: 3 minutes = A, C, E; 5 minutes adds D and F. B is on neither.
 * The family-book step A5 is on both paths only with FEATURE_FAMILY_BOOK on.
 */
const PATH_RUNS: { key: '3' | '5'; minutes: number; steps: (fb: boolean) => string[] }[] = [
  { key: '3', minutes: 3, steps: (fb) => ['A1', 'A1b', 'A2', 'A3', 'A4', ...(fb ? ['A5'] : []), 'C1', 'C2', 'C3', 'C4', 'C5', 'E1', 'E2', 'E3'] },
  { key: '5', minutes: 5, steps: (fb) => ['A1', 'A1b', 'A2', 'A3', 'A4', ...(fb ? ['A5'] : []), 'C1', 'C2', 'C3', 'C4', 'C5', 'D1', 'D2', 'D3', 'D4', 'D5', 'E1', 'E2', 'E3', 'F1'] },
];
for (const run of PATH_RUNS) {
  test(`${run.minutes}-minute path: clicker only (ArrowRight), from reset to the end of the path`, async ({ page, context, request }) => {
    await request.post(`${GW}/admin/reset`);
    await request.post(`${INST}/admin/reset`);
    await context.addInitScript(() => {
      localStorage.setItem('rr:prefs', JSON.stringify({ lang: 'km', khmerNumerals: true, showLunar: true }));
      sessionStorage.removeItem('rr:presenter');
    });
    await page.goto('/presenter');
    await page.getByTestId(`path-${run.key}`).click();
    await expect(page.getByTestId(`path-${run.key}`)).toHaveAttribute('aria-checked', 'true');
    const steps = run.steps(FAMILY_BOOK);
    // The picker shows the number of presses (Khmer numerals here) and an estimate within the slot.
    const estimate = (await page.getByTestId(`path-${run.key}-estimate`).textContent()) ?? '';
    const latin = estimate.replace(/[០-៩]/g, (d) => String('០១២៣៤៥៦៧៨៩'.indexOf(d)));
    expect(latin).toContain(`${steps.length} `);
    const [, mm, ss] = /(\d+):(\d\d)/.exec(latin) ?? [];
    expect(Number(mm) * 60 + Number(ss)).toBeLessThanOrEqual(run.minutes * 60);
    await expect(page.getByTestId('scenario-B')).toHaveAttribute('data-on-path', 'false');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); // focus back on the page, as with a clicker
    await page.waitForTimeout(1000); // a human never presses within the first second
    const t0 = Date.now();
    for (const id of steps) {
      await expect(page.getByTestId('next')).toBeEnabled({ timeout: 60_000 });
      await page.waitForTimeout(300); // human click cadence
      await page.keyboard.press('ArrowRight');
      await expect(page.locator(`li[data-step="${id}"]`)).toHaveAttribute('data-status', 'done', { timeout: 60_000 });
    }
    // The end of the path: nothing left for "Next", and B was never run.
    await expect(page.getByTestId('next')).toBeDisabled();
    const ms = Date.now() - t0;
    console.log(`${run.minutes}-minute path: ${steps.length} presses (${latin.trim()}), machine time ${Math.round(ms / 1000)}s, leaving about ${Math.round((run.minutes * 60_000 - ms) / 1000)}s for talking`);
    await page.screenshot({ path: path.join(OUT, `path-${run.key}-end-km.png`) });
    expect(ms).toBeLessThan(run.minutes * 20_000);
  });
}
