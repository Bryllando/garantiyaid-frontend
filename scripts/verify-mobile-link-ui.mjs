import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium, expect } from '@playwright/test'

// Synthetic accounts and mocked APIs only. No live account is linked.
const root = fileURLToPath(new URL('../', import.meta.url))
const artifacts = process.env.MOBILE_REQUEST_TEST_ARTIFACTS ?? `${root}/artifacts/mobile-link-ui`
const barangay = { barangayId: '11111111-1111-4111-8111-111111111111', barangayName: 'San Nicolas', city: 'Cebu City' }
const person = { beneficiaryId: '22222222-2222-4222-8222-222222222222', firstName: 'Maria', lastName: 'Santos', birthDate: '1990-01-12', barangayId: barangay.barangayId, barangay, address: '12 Test Street', status: 'ACTIVE' }
const account = { accountId: '33333333-3333-4333-8333-333333333333', firstName: 'Maria', lastName: 'Santos', birthDate: '1990-01-12', barangayId: barangay.barangayId, status: 'PENDING', revision: 1 }
const newAccount = { ...account, accountId: '77777777-7777-4777-8777-777777777777', firstName: 'Ana', lastName: 'Salvador' }
const newPersonId = '88888888-8888-4888-8888-888888888888'
const linkedMatchId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const submittedAt = '2026-11-29T18:00:00.000Z'
const intake = { intakeId: newAccount.accountId, kind: 'REGISTRATION', status: 'SUBMITTED', revision: 1, details: { ...newAccount, address: '20 Fixture Street', sex: 'FEMALE' },
  files: [{ fileId: '99999999-9999-4999-8999-999999999999', documentType: 'VALID_ID', originalFileName: 'Synthetic ID.png', mimeType: 'image/png', isPhotoId: true }], faceCheck: { result: 'NOT_CHECKED' } }
const user = { userId: '44444444-4444-4444-8444-444444444444', fullName: 'Fixture Reviewer', employeeId: 'SYS-TEST', role: 'SYSTEM_ADMIN', barangayId: barangay.barangayId, isActive: true, totpEnabled: true }
const fixture = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';import Page from '/src/pages/BeneficiaryManagementPage.jsx';import '/src/index.css';
const root=createRoot(document.getElementById('root')),noop=()=>{},user={...${JSON.stringify(user)},role:new URLSearchParams(location.search).get('role')||'SYSTEM_ADMIN'};
root.render(React.createElement(Page,{session:{user,accessToken:'fixture'},onLogout:noop,onNavigate:path=>location.assign('/__mobile-link'+new URL(path,location.origin).search),onSessionExpired:()=>{throw Error('Unexpected session expiry')}}));
</script></body></html>`
const vite = await createServer({ root, cacheDir: `${root}/node_modules/.vite-mobile-link`, logLevel: 'error', define: { 'import.meta.env.VITE_API_URL': JSON.stringify('https://mobile-link.example.test/api/v1') }, server: { host: '127.0.0.1', port: 0, hmr: false }, plugins: [{ name: 'mobile-link-fixture', configureServer(server) { server.middlewares.use(async (req, res, next) => { if (!req.url.startsWith('/__mobile-link')) return next(); res.setHeader('Content-Type', 'text/html'); res.end(await server.transformIndexHtml(req.url, fixture)) }) } }] })
let browser, listFailures = 1, detailFailures = 1, evidenceFailures = 1, conflict = true, configured = true, mutations = 0
let accounts = [{ ...account, createdAt: submittedAt }]
let pendingBurials = 0
let pendingListGate
const errors = []
const pagination = items => ({ page: 1, pageSize: 20, total: items.length, totalPages: items.length ? 1 : 0 })
try {
  await mkdir(artifacts, { recursive: true }); await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  await context.route('https://mobile-link.example.test/api/v1/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname.replace('/api/v1', '')
    const respond = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status === 200 ? { success: true, data } : { success: false, error: { code: 'FIXTURE_ERROR', message: data } }) })
    if (path === '/mobile-account-requests/summary') return respond({ pendingCount: accounts.filter(item => item.status === 'PENDING').length + pendingBurials })
    if (path === `/mobile-account-requests/intakes/${intake.intakeId}`) {
      if (evidenceFailures-- > 0) return respond('Could not load the submitted evidence.', 503)
      return respond({ intake })
    }
    if (path.endsWith('/face-check')) {
      const body = route.request().postDataJSON()
      if (body.beneficiaryId) {
        assert.deepEqual(body, { beneficiaryId: linkedMatchId, revision: 1 })
        return respond({ revision: 2, result: 'MATCHED', source: 'EXISTING_FACE', beneficiaryId: linkedMatchId })
      }
      assert.equal(body.revision, 2)
      return respond({ revision: 3, result: 'MATCHED', source: 'PHOTO_ID', beneficiaryId: null })
    }
    if (path.includes('/intakes/') && path.includes('/documents/')) return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6XcAAAAASUVORK5CYII=', 'base64') })
    if (path === '/mobile-account-requests') {
      if (listFailures-- > 0) return respond('Temporary fixture outage. Please retry.', 503)
      if (url.searchParams.get('status') === 'PENDING') await pendingListGate
      const items = accounts.filter(item => item.status === url.searchParams.get('status'))
      return respond({ accounts: items, mobileAuthenticationConfigured: configured, pagination: pagination(items) })
    }
    if (path.endsWith('/decision')) {
      const body = route.request().postDataJSON()
      if (conflict) { conflict = false; return respond('This request changed. Refresh before continuing.', 409) }
      mutations++
      assert.equal(body.revision, 1); assert.ok(body.note.length >= 5)
      if (body.decision === 'LINK') { assert.equal(body.confirmedIdentity, true); assert.equal(body.beneficiaryId, person.beneficiaryId) }
      const saved = accounts.find(item => path.includes(item.accountId))
      if (body.decision === 'REGISTER_AND_LINK') {
        assert.equal(saved.accountId, newAccount.accountId)
        assert.equal(body.confirmedIdentity, true)
        assert.equal(body.beneficiary.barangayId, newAccount.barangayId)
        assert.equal(body.beneficiary.firstName, newAccount.firstName)
        assert.equal(body.beneficiary.birthDate, newAccount.birthDate)
        assert.equal(body.beneficiary.address, '20 Fixture Street')
        assert.equal(body.intakeRevision, 3)
        Object.assign(saved, { status: 'LINKED', beneficiaryId: newPersonId, beneficiary: { ...body.beneficiary, beneficiaryId: newPersonId }, revision: 2 })
        return respond({ account: saved })
      }
      Object.assign(saved, { status: body.decision === 'LINK' ? 'LINKED' : 'REJECTED', revision: 2, reviewNote: body.note, ...(body.decision === 'LINK' ? { beneficiaryId: person.beneficiaryId, beneficiary: person } : {}) })
      await new Promise(resolve => setTimeout(resolve, 200))
      return respond({ account: saved })
    }
    const requestedAccount = accounts.find(item => path === `/mobile-account-requests/${item.accountId}`)
    if (requestedAccount) {
      if (requestedAccount.accountId === newAccount.accountId && detailFailures-- > 0) return respond('Could not load the request.', 503)
      return respond({ account: requestedAccount })
    }
    if (path === '/beneficiaries') {
      const search = url.searchParams.get('search')
      const linkedMatch = { ...person, firstName: newAccount.firstName, lastName: newAccount.lastName, beneficiaryId: linkedMatchId, mobileAccount: { status: 'LINKED' } }
      const items = search === newAccount.lastName ? [] : search === 'Linked fixture' ? [linkedMatch] : [person, { ...person, beneficiaryId: '55555555-5555-4555-8555-555555555555', firstName: 'Marta', mobileAccount: { status: 'LINKED' } }]
      return respond({ beneficiaries: items, pagination: pagination(items) })
    }
    if (path === `/beneficiaries/${newPersonId}`) return respond({ beneficiary: accounts.find(item => item.accountId === newAccount.accountId).beneficiary })
    if (path === `/beneficiaries/${newPersonId}/documents`) return respond({ documents: intake.files.map(file => ({ ...file, documentId: file.fileId, reviewStatus: 'SUBMITTED', uploadedByBeneficiaryId: newPersonId })) })
    if (path === '/barangays') return respond({ barangays: [barangay] })
    if (path === '/programs') return respond({ programs: [], pagination: pagination([]) })
    if (path.startsWith('/staff-notifications')) return respond({ notifications: [], unreadCount: 0, pagination: pagination([]) })
    return respond({})
  })
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message))
  await page.goto(`${origin}/__mobile-link`)
  const trigger = page.getByRole('button', { name: /^Mobile account requests/ })
  const badge = page.locator('button').filter({ hasText: /^Mobile account requests/ }).locator('.bg-brand-red')
  await expect(trigger).toHaveAccessibleName('Mobile account requests, 1 awaiting review')
  await trigger.click()
  const outer = page.getByRole('dialog', { name: 'Mobile account requests', exact: true })
  await expect(outer.getByRole('alert')).toContainText('Temporary fixture outage')
  await outer.getByRole('button', { name: 'Try again', exact: true }).click()
  const initialRow = outer.getByRole('button', { name: /Maria Santos.*Review request/ })
  await expect(initialRow).toBeVisible()
  assert.ok((await initialRow.boundingBox()).width > (await outer.boundingBox()).width * 0.9)
  await expect(initialRow.getByText('Registration', { exact: true })).toBeVisible()
  await expect(initialRow.locator('time')).toHaveText(/30/)
  await expect(outer.getByText('Choose a request to compare', { exact: false })).toHaveCount(0)
  await page.screenshot({ path: `${artifacts}/inbox-1440.png`, fullPage: true })
  await initialRow.click()
  const review = outer.getByRole('button', { name: 'Review account link', exact: true })
  await expect(review).toHaveCount(0)
  await outer.getByRole('radio').last().check()
  await expect(outer.getByText('The name differs from the mobile request.', { exact: false })).toBeVisible()
  await expect(review).toHaveCount(0)
  await outer.getByRole('radio').first().check()
  await page.screenshot({ path: `${artifacts}/comparison-1440.png`, fullPage: true })
  await review.click()
  let confirm = page.getByRole('dialog', { name: 'Link this mobile account?', exact: true })
  await expect(confirm.getByRole('button', { name: 'Confirm account link' })).toBeDisabled()
  await confirm.getByRole('checkbox').check()
  await confirm.getByLabel('Evidence checked and account ownership confirmed').fill('Official ID and account ownership checked in person.')
  await confirm.getByRole('button', { name: 'Confirm account link' }).click()
  await expect(confirm.getByRole('alert')).toContainText('Refresh')
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
  await outer.getByRole('button', { name: 'Back to requests' }).click()
  await outer.getByRole('button', { name: 'Refresh', exact: true }).click()
  await outer.getByRole('button', { name: /Maria Santos.*Review request/ }).click()
  await outer.getByRole('radio').first().check(); await review.click()
  confirm = page.getByRole('dialog', { name: 'Link this mobile account?', exact: true })
  await confirm.getByRole('checkbox').check(); await confirm.getByLabel('Evidence checked and account ownership confirmed').fill('Verified official ID and mobile account ownership.')
  let resumePendingList
  pendingListGate = new Promise(resolve => { resumePendingList = resolve })
  try {
    await confirm.getByRole('button', { name: 'Confirm account link' }).evaluate(button => { button.click(); button.click() })
    await expect(outer.getByRole('status').filter({ hasText: 'Mobile account linked' })).toBeVisible()
    await expect(initialRow).toHaveCount(0)
    await expect(outer.getByRole('heading', { name: 'No requests waiting for review' })).toBeVisible({ timeout: 2000 })
    await expect(badge).toHaveCount(0)
  } finally {
    resumePendingList()
    pendingListGate = undefined
  }
  await outer.screenshot({ path: `${artifacts}/success-empty-inbox.png`, animations: 'disabled' })
  assert.equal(mutations, 1)
  await outer.getByLabel('Request status').selectOption('LINKED')
  await outer.getByRole('button', { name: /Maria Santos.*Review request/ }).click()
  await expect(outer.getByRole('button', { name: 'Open beneficiary record' })).toBeVisible()
  await expect(outer.getByRole('button', { name: 'Review account link' })).toHaveCount(0)
  accounts.push({ ...account, accountId: '66666666-6666-4666-8666-666666666666', firstName: 'Mariel' })
  await outer.getByRole('button', { name: 'Back to requests' }).click()
  await outer.getByLabel('Request status').selectOption('PENDING')
  await outer.getByRole('button', { name: /Mariel Santos.*Review request/ }).click()
  await outer.getByRole('button', { name: 'Request correction', exact: true }).click()
  const correction = page.getByRole('dialog', { name: 'Request an identity correction', exact: true })
  await correction.getByLabel('Correction needed').fill('Bring the correct birth certificate to the barangay office.')
  await correction.getByRole('button', { name: 'Send correction request' }).click()
  await expect(outer.getByRole('status').filter({ hasText: 'Request returned' })).toBeVisible()
  assert.equal(mutations, 2)
  configured = false
  await outer.getByRole('button', { name: 'Refresh', exact: true }).click()
  await expect(outer.getByText('Mobile integration is not connected yet.', { exact: false })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await outer.getByLabel('Request status').selectOption('REJECTED')
  await outer.getByRole('button', { name: /Mariel Santos.*Review request/ }).click()
  await expect(outer.getByRole('button', { name: 'Back to requests' })).toBeVisible()
  await page.screenshot({ path: `${artifacts}/correction-390.png`, fullPage: true })
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.equal(await outer.evaluate(dialog => dialog.scrollWidth > dialog.clientWidth + 1), false)
  }
  await page.keyboard.press('Escape'); await expect(outer).not.toBeVisible()
  accounts.push({ ...newAccount, intakes: [{ intakeId: intake.intakeId }] })
  await page.goto(`${origin}/__mobile-link?mobileRequest=${newAccount.accountId}&requestType=REGISTRATION`)
  await expect(outer.getByRole('alert')).toContainText('Could not load the request')
  await outer.getByRole('button', { name: 'Retry request' }).click()
  await expect(outer.getByRole('alert')).toContainText('Could not load the submitted evidence')
  await outer.getByRole('button', { name: 'Retry evidence' }).click()
  await expect(outer.getByText('No records found.', { exact: false })).toBeVisible()
  await outer.getByRole('button', { name: 'Preview', exact: true }).click()
  const preview = page.getByRole('dialog', { name: 'Document preview', exact: true })
  await expect(preview.getByRole('img')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(preview).not.toBeVisible()
  await expect(outer).toBeVisible()
  const matchSearch = outer.getByLabel('Find an existing beneficiary in this barangay')
  await matchSearch.fill('Linked fixture')
  await outer.getByRole('button', { name: 'Search records' }).click()
  await expect(outer.getByText('A record with the same name and birth date already has a mobile account.', { exact: false })).toBeVisible()
  await expect(outer.getByRole('button', { name: 'Register and link beneficiary', exact: true })).toHaveCount(0)
  await outer.getByRole('radio').check()
  await outer.getByRole('button', { name: 'Check face for selected record' }).click()
  await expect(outer.getByText('Selfie matched the selected record’s face reference.')).toBeVisible()
  await expect(review).toHaveCount(0)
  await outer.getByRole('button', { name: 'Refer to account recovery' }).click()
  await page.getByRole('dialog', { name: 'Refer this person for assisted recovery?' }).getByRole('button', { name: 'Cancel' }).click()
  await matchSearch.fill(newAccount.lastName)
  await outer.getByRole('button', { name: 'Search records' }).click()
  await expect(outer.getByText('No records found.', { exact: false })).toBeVisible()
  await expect(outer.getByRole('button', { name: 'Register and link beneficiary', exact: true })).toBeDisabled()
  await outer.getByRole('button', { name: 'Check face against photo ID' }).click()
  await expect(outer.getByText('Selfie matched the submitted photo ID.')).toBeVisible()
  await outer.getByRole('button', { name: 'Register and link beneficiary', exact: true }).click()
  const registration = page.locator('dialog').filter({ has: page.locator('#beneficiary-form-title') })
  await expect(registration.getByLabel('First name')).toHaveValue(newAccount.firstName)
  await expect(registration.getByLabel('Last name')).toHaveValue(newAccount.lastName)
  await expect(registration.getByLabel('Birth date')).toHaveValue(newAccount.birthDate)
  await expect(registration.getByLabel('Barangay', { exact: true })).toBeDisabled()
  await expect(registration.getByLabel('Sex', { exact: true })).toHaveValue('FEMALE')
  await expect(registration.getByLabel('Complete address')).toHaveValue('20 Fixture Street')
  await registration.getByRole('button', { name: 'Review beneficiary details' }).click()
  await registration.getByText('View submitted evidence', { exact: true }).click()
  await registration.getByRole('button', { name: 'Preview', exact: true }).click()
  await expect(preview.getByRole('img')).toBeVisible()
  await preview.getByRole('button', { name: 'Close document preview' }).click()
  await expect(registration).toBeVisible()
  await registration.getByText('View submitted evidence', { exact: true }).click()
  await expect(registration.getByRole('button', { name: 'Register and link beneficiary' })).toBeInViewport()
  await registration.getByRole('button', { name: 'Register and link beneficiary' }).click()
  assert.equal(mutations, 2)
  await registration.getByLabel('Evidence checked').fill('Checked the official birth record and account ownership.')
  await registration.getByRole('checkbox').check()
  await registration.getByRole('button', { name: 'Register and link beneficiary' }).click()
  await expect(registration).not.toBeVisible()
  await expect(outer).not.toBeVisible()
  await expect(page).toHaveURL(new RegExp(`beneficiary=${newPersonId}`))
  await expect(page.getByText('Synthetic ID.png', { exact: true })).toBeVisible()
  await expect(page.getByText('Sent from mobile', { exact: true })).toBeVisible()
  assert.equal(mutations, 3)

  accounts.push(...Array.from({ length: 12 }, (_, index) => ({ ...account, accountId: `slide-fixture-${index}`, firstName: 'List', lastName: `Fixture ${index + 1}`, status: 'REJECTED', createdAt: submittedAt })))
  await page.goto(`${origin}/__mobile-link`)
  await trigger.click()
  const statusFilter = outer.getByLabel('Request status')
  await statusFilter.selectOption('REJECTED')
  const returnRow = outer.getByRole('button', { name: /List Fixture 10.*Review request/ })
  await returnRow.scrollIntoViewIfNeeded()
  const list = outer.getByRole('list', { name: 'Submitted requests' })
  const scrollTop = await list.evaluate(items => items.parentElement.scrollTop)
  assert.ok(scrollTop > 0)
  await returnRow.evaluate(row => row.click())
  await outer.getByRole('button', { name: 'Back to requests' }).click()
  await expect(statusFilter).toHaveValue('REJECTED')
  await expect(returnRow).toBeFocused()
  assert.equal(await list.evaluate(items => items.parentElement.scrollTop), scrollTop)

  const reviewedElsewhere = { ...account, accountId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', firstName: 'Other', lastName: 'Reviewer' }
  const staleRow = { ...account, accountId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', firstName: 'Stale', lastName: 'Request' }
  accounts.push(reviewedElsewhere, staleRow)
  pendingBurials = 1
  await page.clock.install()
  await page.goto(`${origin}/__mobile-link`)
  await expect(badge).toHaveText('3')
  await trigger.click()
  const externalRow = outer.getByRole('button', { name: /Other Reviewer.*Review request/ })
  await expect(externalRow).toBeVisible()
  Object.assign(reviewedElsewhere, { status: 'LINKED', beneficiaryId: person.beneficiaryId, beneficiary: person, revision: 2 })
  await page.clock.fastForward(10_100)
  await expect(externalRow).toHaveCount(0)
  await expect(badge).toHaveText('2')

  Object.assign(staleRow, { status: 'LINKED', beneficiaryId: person.beneficiaryId, beneficiary: person, revision: 2 })
  await outer.getByRole('button', { name: /Stale Request.*Review request/ }).click()
  await expect(outer.getByRole('heading', { name: 'Linked beneficiary record' })).toBeVisible()
  await expect(review).toHaveCount(0)
  await outer.getByRole('button', { name: 'Back to requests' }).click()
  await expect(outer.getByRole('heading', { name: 'No requests waiting for review' })).toBeVisible()
  await expect(badge).toHaveText('1')
  pendingBurials = 0
  await page.clock.fastForward(10_100)
  await expect(badge).toHaveCount(0)

  accounts.push({ ...account, accountId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', firstName: 'Waiting', lastName: 'Applicant', awaitingEvidence: true })
  await page.clock.fastForward(10_100)
  const waiting = outer.getByRole('button', { name: /Waiting Applicant.*Review request/ })
  await expect(waiting.getByText('Waiting for mobile documents')).toBeVisible()
  await waiting.click()
  await expect(outer.getByRole('heading', { name: 'Waiting for photo ID and selfie' })).toBeVisible()
  await expect(outer.getByRole('button', { name: 'Register and link beneficiary', exact: true })).toBeDisabled()
  await outer.getByRole('radio').first().check()
  await expect(review).toBeDisabled()

  for (const role of ['BARANGAY_FACILITATOR', 'DSWD_STAFF']) {
    await page.goto(`${origin}/__mobile-link?role=${role}`)
    await expect(trigger).toHaveCount(role === 'DSWD_STAFF' ? 0 : 1)
  }
  assert.deepEqual(errors, [])
  console.log('Passed: OTP-only requests wait for evidence, linked mobile documents appear in the beneficiary record, and the inbox and badge remain current. Also checked retries, correction, and scroll restoration. APIs mocked.')
} finally { await browser?.close(); await vite.close() }
