import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'

// All endpoints, including AI inference and saving, use synthetic fixtures.
const output = resolve(process.env.AI_SCHEDULE_TEST_ARTIFACTS ?? '../output/ai-schedule')
await mkdir(output, { recursive: true })
const vite = await createServer({ logLevel: 'error', cacheDir: 'node_modules/.vite-ai-schedule', define: { 'import.meta.env.VITE_API_URL': JSON.stringify('/api/v1') }, server: { host: '127.0.0.1', port: 0, hmr: false } })
const errors = []
let browser
try {
  await vite.listen()
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  for (const role of ['SYSTEM_ADMIN', 'BARANGAY_FACILITATOR', 'DSWD_STAFF']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
    await context.addInitScript(role => {
      sessionStorage.setItem('garantiyaid.accessToken', 'ai-schedule-fixture')
      sessionStorage.setItem('garantiyaid.user', JSON.stringify({ userId: 'test-staff', role, fullName: 'Test Staff', barangayId: 'area-1' }))
    }, role)
    const barangay = { barangayId: 'area-1', barangayName: 'Demo barangay', serviceAreas: [] }
    const program = { programId: 'program-1', programCode: 'TEST', programName: 'Demo program', status: 'ACTIVE', grantAmount: '10' }
    const event = { distributionId: 'event-1', title: 'TEST AI schedule', barangay, barangayId: barangay.barangayId, program, programId: program.programId, status: 'DRAFT', distributionDate: '2099-12-11', startTime: '09:00', endTime: '10:00', slotDurationMinutes: 30, location: 'Demo hall', deliveryMode: 'PHYSICAL_GOODS', packageName: 'Demo package', packageUnit: 'set', packageQuantity: 1, verificationRequirement: 'QR' }
    const openEvent = { ...event, distributionId: 'event-open', title: 'Open distribution', status: 'OPEN' }
    const slots = [1, 2].map((number, index) => ({ slotId: `slot-${number}`, distributionId: event.distributionId, sessionId: 'session-1', sessionLabel: 'Morning session', serviceAreas: [], location: 'Demo hall', slotStart: `2099-12-11T09:${index ? '30' : '00'}:00+08:00`, slotEnd: `2099-12-11T${index ? '10:00' : '09:30'}:00+08:00`, capacity: 1, slotStatus: 'AVAILABLE', occupied: 0 }))
    const allocations = [1, 2].map(number => ({ allocationId: `allocation-${number}`, beneficiaryId: `person-${number}`, beneficiaryName: `Demo Beneficiary ${number}`, eligibleSlotIds: slots.map(slot => slot.slotId), beneficiary: { firstName: 'Demo', lastName: `Beneficiary ${number}`, barangay } }))
    const pagination = { page: 1, totalPages: 1, total: 2 }
    const saves = []
    const facilitator = role === 'BARANGAY_FACILITATOR'
    const readOnly = role === 'DSWD_STAFF'
    let previews = 0, saved = false, generated = readOnly, movedSlotId, smsQueued = false
    const slotData = () => ({
      slots: generated ? slots : [],
      summary: { matchingSlotCount: generated ? slots.length : 0, matchingCapacity: generated ? slots.reduce((sum, slot) => sum + slot.capacity, 0) : 0, sessionCount: Number(generated) },
      pagination,
    })
    await context.route(/socket\.io/, route => route.abort())
    await context.routeWebSocket(/socket\.io/, () => {})
    await context.route('**/api/v1/**', async route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname.replace('/api/v1', '')
      const respond = data => route.fulfill({ json: { success: true, data } })
      if (path === '/distributions/event-1/slots/generate' && request.method() === 'POST') {
        assert.equal(readOnly, false)
        assert.equal(request.postDataJSON().sessions[0].date, event.distributionDate)
        generated = true
        return respond(slotData())
      }
      if (path === '/distributions/event-1/slots/slot-1' && request.method() === 'PATCH') {
        assert.equal(readOnly, false)
        slots[0].capacity = request.postDataJSON().capacity
        assert.equal(slots[0].capacity, 2)
        return respond({ slot: slots[0] })
      }
      if (path === '/distributions/event-1/schedules/schedule-0/reschedule') {
        assert.equal(readOnly, false)
        movedSlotId = request.postDataJSON().slotId
        assert.equal(movedSlotId, 'slot-1')
        return respond({ schedule: { scheduleId: 'schedule-0' } })
      }
      if (path === '/schedules/schedule-0/notifications/preview') {
        assert.equal(readOnly, false)
        return respond({ scheduleId: 'schedule-0', distributionId: event.distributionId, message: 'Fixture schedule confirmation', previewHash: 'd'.repeat(64), recipientAvailable: true, recipientMasked: '+639******000', simulated: true })
      }
      if (path === '/schedules/schedule-0/notifications/enqueue') {
        assert.equal(readOnly, false)
        assert.equal(request.postDataJSON().previewHash, 'd'.repeat(64))
        assert.ok(request.headers()['idempotency-key'])
        smsQueued = true
        return respond({ notifications: [], queuedCount: 1 })
      }
      if (path === '/distributions/event-1/schedules/generate') {
        assert.equal(readOnly, false)
        assert.ok(request.headers()['idempotency-key'])
        return route.fulfill({ status: 409, json: { error: { message: 'Test slot rules require another covered session.' } } })
      }
      if (path.endsWith('/schedules/ai-draft')) {
        previews++
        assert.equal(saves.length, 0, 'Preview cannot save appointments')
        if (previews === 1) return route.abort('connectionfailed')
        const source = role === 'SYSTEM_ADMIN' ? 'AVAILABLE_SLOTS' : 'AI'
        return respond({ draftId: 'draft-1', expiresAt: new Date(Date.now() + 900_000).toISOString(), summary: 'Distribute one appointment into each eligible slot to balance occupancy.', source, allocations, slots, assignments: allocations.map((allocation, index) => ({ allocationId: allocation.allocationId, slotId: slots[index].slotId })) })
      }
      if (path.endsWith('/schedules/ai-confirm')) {
        saves.push({ body: request.postDataJSON(), key: request.headers()['idempotency-key'] })
        assert.equal(saves.at(-1).body.confirmed, true)
        saved = true
        if (saves.length === 1) return route.fulfill({ status: 503, json: { error: { message: 'Response interrupted after saving.' } } })
        assert.deepEqual(saves[1], saves[0], 'Retry must preserve both assignments and key')
        return respond({ generatedScheduleCount: 2, assignedSlotCount: 2, draftId: 'draft-1' })
      }
      if (request.method() !== 'GET') { errors.push(`Unexpected write: ${path}`); return route.abort() }
      if (path === '/health') return respond({ timestamp: new Date().toISOString() })
      if (path === '/staff-notifications') return respond({ notifications: [], unreadCount: 0, pagination })
      if (path === '/programs') return respond({ programs: [program], pagination })
      if (path === '/barangays') return respond({ barangays: [barangay] })
      if (path === '/notifications') return respond({ notifications: [], pagination })
      if (path === '/notifications/summary') return respond({ total: 0, byStatus: {} })
      if (path === '/notifications/queue/health') return respond({ status: 'ready', workerCount: 1 })
      if (path === '/distributions') return respond({ distributions: [openEvent, event].filter(item => !url.searchParams.get('status') || url.searchParams.get('status') === item.status), pagination })
      if (path === '/distributions/event-1') return respond({ distribution: event })
      if (path.endsWith('/slots')) return respond(slotData())
      if (path.endsWith('/eligible-enrollments')) return respond({ enrollments: [], pagination: { ...pagination, total: 0 }, summary: { serviceAreas: [], unspecifiedServiceAreaCount: 0 } })
      if (path.endsWith('/allocations')) return respond({ allocations, summary: { countsByStatus: { ALLOCATED: 2 }, totalAmount: '20' }, pagination })
      if (path.endsWith('/schedules')) {
        const assignments = saved ? saves[0].body.assignments : readOnly ? [{ slotId: 'slot-1' }] : []
        const schedules = assignments.map((row, index) => {
          const slot = slots.find(slot => slot.slotId === (index === 0 && movedSlotId ? movedSlotId : row.slotId))
          return { ...row, slotId: slot.slotId, scheduleId: `schedule-${index}`, status: 'SCHEDULED', queueNumber: index + 1, assignedByAi: false, beneficiary: allocations[index].beneficiary, slot }
        })
        return respond({ schedules, summary: { countsByStatus: { SCHEDULED: schedules.length }, matchingScheduleCount: schedules.length, schedulableAllocationCount: saved ? 0 : 2 }, pagination })
      }
      if (path.endsWith('/qr-tokens')) return respond({ qrTokens: [], summary: {} })
      if (path.endsWith('/qr-eligible-schedules')) return respond({ schedules: [], summary: { qrEligibleScheduleCount: 0 } })
      errors.push(`Unexpected read: ${path}`)
      return route.fulfill({ status: 404, json: { error: { message: 'Missing test fixture' } } })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12_000)
    page.on('pageerror', error => errors.push(error.message))
    const path = readOnly ? '/dswd/schedules?distribution=event-1' : facilitator ? '/facilitator/queue' : '/distributions/manage?event=event-1&stage=queue'
    await page.goto(`${origin}${path}`)
    if (readOnly) {
      await expect(page.getByRole('heading', { name: 'Assigned schedules', exact: true })).toBeVisible()
      await expect(page.getByRole('cell', { name: 'Demo Beneficiary 1' })).toBeVisible()
      for (const name of ['Generate time slots', 'Generate AI draft', 'Assign remaining', 'Auto-assign by slot rules', 'Reschedule', 'Send schedule SMS', 'Edit capacity']) {
        await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
      }
      await context.close()
      continue
    }
    if (facilitator) {
      await expect(page.getByLabel('Distribution event', { exact: true })).toHaveValue('event-open')
      await page.getByRole('link', { name: 'AI distribution scheduler', exact: true }).click()
    } else {
      const schedulerLink = page.locator('#staff-navigation').getByRole('link', { name: 'AI distribution scheduler', exact: true })
      await expect(schedulerLink).toHaveAttribute('href', '/admin/distribution-scheduler?distribution=event-1')
      await page.getByRole('button', { name: 'Open AI distribution scheduler', exact: true }).click()
    }
    await expect(page.getByRole('heading', { name: 'AI distribution scheduler', exact: true })).toBeVisible()
    await expect(page.getByLabel('Distribution event', { exact: true })).toHaveValue('event-1')
    const sections = page.getByRole('navigation', { name: 'Scheduler sections', exact: true })
    for (const [text, href] of [['Time slots and capacity', '#scheduler-slots'], ['Assign appointments', '#scheduler-assignment'], ['Assigned schedules', '#queue-heading']]) {
      await expect(sections.getByRole('link', { name: new RegExp(text) })).toHaveAttribute('href', href)
    }
    await expect(page.getByRole('button', { name: 'Generate AI draft', exact: true })).toBeDisabled()
    await expect(page.getByText('Generate time slots before assigning appointments.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Generate time slots', exact: true }).click()
    const autoAssign = page.getByRole('button', { name: 'Auto-assign by slot rules', exact: true })
    await expect(autoAssign).toBeEnabled()
    await expect(page.getByRole('heading', { name: 'Assigned schedules', exact: true })).toBeVisible()
    if (facilitator) {
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 1000 })
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        await page.screenshot({ path: resolve(output, `barangay-scheduler-${width}.png`), fullPage: true })
      }
    }
    await autoAssign.click()
    await expect(page.getByRole('alert')).toContainText('Test slot rules require another covered session.')
    await page.getByRole('button', { name: 'Generate AI draft', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Review AI schedule draft' })
    await expect(dialog.getByRole('alert')).toContainText('The schedule draft request was interrupted.')
    await expect(dialog.getByRole('button', { name: 'Confirm and save draft schedule', exact: true })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Try AI again' }).click()
    const save = dialog.getByRole('button', { name: 'Confirm and save draft schedule', exact: true })
    await expect(save).toBeDisabled()
    await expect(dialog.getByRole('heading', { name: role === 'SYSTEM_ADMIN' ? 'Draft from available slots' : 'AI suggestion', exact: true })).toBeVisible()
    await expect(dialog.getByText('Distribute one appointment into each eligible slot to balance occupancy.')).toBeVisible()
    const consent = dialog.getByRole('checkbox')
    await consent.check()
    await dialog.getByLabel('Time slot for Demo Beneficiary 1', { exact: true }).selectOption('slot-2')
    await expect(consent).not.toBeChecked()
    await expect(dialog.getByRole('alert')).toContainText('over capacity')
    await expect(save).toBeDisabled()
    await dialog.getByLabel('Time slot for Demo Beneficiary 2', { exact: true }).selectOption('slot-1')
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await consent.check()
    for (const [width, height] of [[375, 900], [812, 375], [1440, 1000]]) {
      await page.setViewportSize({ width, height })
      await expect.poll(() => dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    }
    await page.screenshot({ path: resolve(output, `${role}-review.png`), fullPage: true })
    await save.click()
    await expect(dialog.getByRole('alert')).toContainText('result is not yet confirmed')
    await expect(dialog.getByLabel('Time slot for Demo Beneficiary 1', { exact: true })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Retry same save', exact: true }).click()
    await expect(dialog).not.toBeVisible()
    await expect(page.getByRole('main').getByText('2 appointments saved from the reviewed draft. The event is still a draft.', { exact: true })).toBeVisible()
    assert.equal(saves.length, 2)
    assert.equal(event.status, 'DRAFT')
    {
      await page.getByText('View time slots and edit capacity', { exact: true }).click()
      await page.getByRole('button', { name: /^Edit capacity for/ }).first().click()
      const capacity = page.getByRole('dialog', { name: 'Edit time-slot capacity' })
      await capacity.getByLabel('Beneficiaries in this time slot').fill('2')
      await capacity.getByRole('button', { name: 'Save capacity' }).click()
      await expect(page.getByText('Time-slot capacity updated.', { exact: false })).toBeVisible()
      const scheduleRow = page.getByRole('row').filter({ hasText: 'Demo Beneficiary 1' })
      await scheduleRow.getByRole('button', { name: 'Reschedule', exact: true }).click()
      await page.getByRole('dialog', { name: 'Move Demo Beneficiary 1' }).getByRole('button', { name: 'Move beneficiary' }).click()
      await expect(page.getByText('Beneficiary moved to the selected session.', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Send schedule SMS' }).click()
      const sms = page.getByRole('dialog', { name: 'Queue a schedule message' })
      await expect(sms.getByLabel('Distribution event', { exact: true })).toHaveValue('event-1')
      await sms.getByRole('button', { name: 'Preview message' }).click()
      await expect(sms.getByText('Fixture schedule confirmation', { exact: true })).toBeVisible()
      assert.equal(smsQueued, false)
      await sms.getByRole('button', { name: 'Confirm and queue' }).click()
      await expect(sms).not.toBeVisible()
      assert.equal(smsQueued, true)
      await page.getByRole('button', { name: 'Return to scheduler' }).click()
      await expect(page.getByLabel('Distribution event', { exact: true })).toHaveValue('event-1')
    }
    event.status = 'OPEN'
    await page.reload()
    await expect(page.getByRole('button', { name: 'Generate AI draft', exact: true })).toHaveCount(0)
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log('PASS: Barangay scheduler entry and draft selection, slots, capacity, AI review and recovery, rescheduling, SMS confirmation, Admin parity, and read-only DSWD access. Synthetic API only.')
} finally {
  await browser?.close()
  await vite.close()
}
