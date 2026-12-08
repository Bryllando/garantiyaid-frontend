import test from 'node:test'
import assert from 'node:assert/strict'
import {
  confirmTotpSetup,
  createPublicChatbotSession,
  approveEnrollment,
  activateProgram,
  buildStaffAccountPayload,
  changeOwnPassword,
  confirmOwnTotpReplacement,
  creditVerifiedClaim,
  createSimulatedTransfer,
  createSimulatedWallet,
  createClaimDispute,
  createBarangay,
  createStaffUser,
  createDistribution,
  createDistributionAllocations,
  createBeneficiary,
  deleteMobileAccount,
  createProgram,
  createProgramCriterion,
  cancelDistributionSchedule,
  enqueueDistributionReminder,
  deleteBiometricEnrollment,
  generateDistributionQrTokens,
  generateDistributionSchedules,
  generateDistributionSlots,
  getDashboardNavigation,
  getAuthErrorMessage,
  getLoginOutcome,
  issueClaimReceipt,
  isSessionExpiredError,
  markAllStaffNotificationsRead,
  markPhysicalClaimReleased,
  markStaffNotificationRead,
  openDistribution,
  previewDistributionQrClaim,
  previewScheduleNotification,
  programCriterionExpectedValue,
  requestAuditLogs,
  requestBarangayList,
  requestBeneficiaryDocuments,
  requestBeneficiaryList,
  requestBiometricAttempts,
  requestBiometricConsents,
  requestBiometricDuplicateCases,
  requestBiometricStatus,
  requestCreditableClaims,
  requestClaimDisputes,
  requestDashboardOverview,
  requestDistributionDashboard,
  requestDistributionClaims,
  requestDistributionCsv,
  requestDistributionList,
  requestDistributionQueue,
  requestDistributionReconciliation,
  requestDistributionReport,
  requestDistributionTransactions,
  requestFundUtilizationReport,
  requestEnrollment,
  requestEnrollmentList,
  requestNotificationList,
  requestNotificationQueueHealth,
  requestNotificationSummary,
  requestChatbotHistory,
  requestChatbotEscalations,
  requestChatbotConversation,
  requestServerTimestamp,
  requestStaffNotifications,
  requestOpenDistributions,
  requestOwnAccount,
  requestPrograms,
  reactivateDistributionSchedule,
  rescheduleDistributionSchedule,
  requestStaffLogout,
  requestStaffLogin,
  requestStaffUserList,
  requestStaffUsers,
  requestTotpSetup,
  removeStaffUser,
  restoreStaffUser,
  regenerateOwnRecoveryCodes,
  revokeOwnOtherSessions,
  requestTransactionReceipt,
  requestWalletByBeneficiary,
  requestWalletTransactions,
  recordBiometricConsent,
  recordClaimReceiptPrint,
  resetStaffTotp,
  reviewClaimDispute,
  reviewBiometricDuplicateCase,
  reverseBenefitCredit,
  revokeBiometricConsent,
  retryNotification,
  replyToChatbotEscalation,
  resolveChatbotEscalation,
  referChatbotEscalation,
  enqueueScheduleNotification,
  saveBiometricEnrollment,
  startEnrollmentReview,
  startOwnTotpReplacement,
  submitClaimSignature,
  uploadBeneficiaryDocument,
  downloadBeneficiaryDocument,
  removeBeneficiaryDocument,
  updateBarangay,
  updateStaffUser,
  updateOwnProfile,
  verifyDistributionQrClaim,
  verifyBiometricClaim,
} from '../src/auth/staffAuth.js'
import {
  connectFacilitatorQueueRealtime,
  connectChatbotRealtime,
  connectNotificationRealtime,
  connectOverviewRealtime,
  connectStaffNotificationRealtime,
  connectStaffRealtime,
  DSWD_LIVE_EVENTS,
  CHATBOT_LIVE_EVENTS,
  FACILITATOR_QUEUE_LIVE_EVENTS,
  NOTIFICATION_LIVE_EVENTS,
  OVERVIEW_LIVE_EVENTS,
  realtimeServerUrl,
  STAFF_NOTIFICATION_LIVE_EVENTS,
} from '../src/realtime/staffRealtime.js'

test('login outcomes preserve the backend authentication handoff', () => {
  assert.equal(getLoginOutcome({ requiresPasswordChange: true }), 'password-change')
  assert.equal(getLoginOutcome({ requiresTotp: true }), 'totp')
  assert.equal(getLoginOutcome({ requiresTotpEnrollment: true, totpSetupToken: 'token' }), 'totp-enrollment')
  assert.equal(getLoginOutcome({ accessToken: 'token', user: { userId: 'user' } }), 'authenticated')
  assert.equal(getLoginOutcome({}), 'invalid-response')
})

test('public help converts browser network failures into a controlled service error', async (context) => {
  const originalFetch = globalThis.fetch
  context.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }

  await assert.rejects(createPublicChatbotSession('ceb'), (error) => {
    assert.equal(error.code, 'API_UNREACHABLE')
    assert.match(error.message, /Unable to connect to GarantiyAid/)
    assert.equal(error.cause.message, 'Failed to fetch')
    return true
  })
})

test('login network failures show connection guidance without blaming credentials or retrying the login', async (context) => {
  const originalFetch = globalThis.fetch
  context.after(() => { globalThis.fetch = originalFetch })
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    throw new TypeError('Failed to fetch')
  }

  await assert.rejects(requestStaffLogin({ identifier: 'test.staff', password: 'test-only-password' }), (error) => {
    assert.equal(error.code, 'API_UNREACHABLE')
    assert.match(getAuthErrorMessage(error), /Unable to connect to GarantiyAid/)
    assert.doesNotMatch(getAuthErrorMessage(error), /Failed to fetch|password|backend is running/i)
    assert.equal(error.cause.message, 'Failed to fetch')
    return true
  })
  assert.equal(calls, 1)
  assert.match(getAuthErrorMessage(new TypeError('NetworkError')), /Unable to connect to GarantiyAid/)
})

test('login API responses preserve authentication errors instead of treating them as a connection failure', async (context) => {
  const originalFetch = globalThis.fetch
  context.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async () => ({
    ok: false,
    status: 401,
    json: async () => ({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid staff credentials.' } }),
  })

  await assert.rejects(requestStaffLogin({ identifier: 'test.staff', password: 'test-only-password' }), (error) => {
    assert.equal(error.status, 401)
    assert.equal(error.code, 'INVALID_CREDENTIALS')
    assert.equal(getAuthErrorMessage(error), 'Invalid staff credentials.')
    return true
  })
})

test('TOTP setup and confirmation preserve the backend contract', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })

  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return {
      ok: true,
      json: async () => ({
        data: requests.length === 1
          ? { secret: 'SETUPKEY', otpauthUri: 'otpauth://totp/GarantiyAid' }
          : {
              accessToken: 'access-token',
              user: { userId: 'staff-1' },
              recoveryCodes: Array.from({ length: 8 }, (_, index) => `CODE-${index}`),
            },
      }),
    }
  }

  await requestTotpSetup('setup-token')
  await confirmTotpSetup('setup-token', '123456')

  assert.match(requests[0].url, /\/auth\/totp\/setup$/)
  assert.equal(requests[0].options.headers.Authorization, 'Bearer setup-token')
  assert.match(requests[1].url, /\/auth\/totp\/confirm$/)
  assert.deepEqual(JSON.parse(requests[1].options.body), { code: '123456' })
})

test('administrator staff listing and TOTP reset use authenticated API contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })

  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return {
      ok: true,
      json: async () => ({
        data: requests.length === 1
          ? { users: [{ userId: 'staff-1', totpEnabled: true }], pagination: { page: 1, total: 1 } }
          : { user: { userId: 'staff-1', totpEnabled: false }, revokedSessionCount: 2 },
      }),
    }
  }

  await requestStaffUsers('admin-token')
  await resetStaffTotp('admin-token', 'staff-1', {
    staffIdVerified: true,
    validIdVerified: true,
    supervisorConfirmed: true,
  })

  assert.equal(requests[0].options.method, 'GET')
  assert.equal(requests[0].options.headers.Authorization, 'Bearer admin-token')
  assert.match(requests[1].url, /\/users\/staff-1\/totp\/reset$/)
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    staffIdVerified: true,
    validIdVerified: true,
    supervisorConfirmed: true,
  })
})

test('dashboard navigation is limited to the signed-in staff role', () => {
  const adminLabels = getDashboardNavigation('SYSTEM_ADMIN').map(({ label }) => label)
  const dswdLabels = getDashboardNavigation('DSWD_STAFF').map(({ label }) => label)
  const facilitatorLabels = getDashboardNavigation('BARANGAY_FACILITATOR').map(({ label }) => label)
  const linksFor = (role) => getDashboardNavigation(role).flatMap((item) => item.children ?? [item]).filter((item) => item.href)
  const dswdLinks = linksFor('DSWD_STAFF')
  const facilitatorLinks = linksFor('BARANGAY_FACILITATOR')

  assert.deepEqual(adminLabels, ['Overview', 'Beneficiaries', 'Assistance programs', 'Claim verification', 'Distributions', 'Transactions', 'Reports and audit', 'Notifications and help', 'Administration', 'Staff Assistant'])
  assert.deepEqual(getDashboardNavigation('SYSTEM_ADMIN').find(({ label }) => label === 'Administration').children.map(({ label }) => label), ['Offices', 'Staff and barangays', 'Authenticator recovery'])
  assert.deepEqual(linksFor('PROGRAM_OFFICER').map(({ href }) => href), ['/dashboard', '/enrollments', '/programs', '/reports', '/audit-logs'])
  assert.deepEqual(linksFor('PROGRAM_APPROVER').map(({ href }) => href), ['/dashboard', '/enrollments', '/programs', '/office/cash', '/reports', '/audit-logs'])
  assert.deepEqual(getDashboardNavigation('SYSTEM_ADMIN').find(({ label }) => label === 'Beneficiaries').children.map(({ label }) => label), ['Beneficiary records', 'Burial referrals', 'Enrollment review', 'Biometric records'])
  for (const role of ['SYSTEM_ADMIN', 'DSWD_STAFF', 'BARANGAY_FACILITATOR']) assert.equal(linksFor(role).find(({ label }) => label === 'Burial referrals').href, '/burial-referrals')
  assert.deepEqual(getDashboardNavigation('SYSTEM_ADMIN').find(({ label }) => label === 'Reports and audit').children.map(({ label }) => label), ['Reports', 'Audit logs'])
  assert.deepEqual(getDashboardNavigation('SYSTEM_ADMIN').find(({ label }) => label === 'Distributions').children.map(({ label }) => label), ['Distribution events', 'AI distribution scheduler', 'Queue and schedules', 'Live monitoring', 'Claims and receipts'])
  assert.ok(!linksFor('SYSTEM_ADMIN').some(({ href }) => href === '/service-review'))
  assert.deepEqual(dswdLabels, ['Overview', 'Programs & enrollment', 'Claim verification', 'Distribution & funds', 'Reports & review', 'Notifications & support', 'Staff Assistant'])
  assert.deepEqual(facilitatorLabels, ['Overview', 'Beneficiary services', 'AI distribution scheduler', 'Claim verification', 'Distribution operations', 'Notifications & support', 'Staff Assistant'])
  for (const role of ['SYSTEM_ADMIN', 'DSWD_STAFF', 'BARANGAY_FACILITATOR']) {
    const nav = getDashboardNavigation(role)
    const firstDistributionTool = role === 'BARANGAY_FACILITATOR' ? 'AI distribution scheduler' : 'Claim verification'
    assert.equal(nav.find(({ label }) => label === firstDistributionTool).section, 'Distribution day')
    const verification = nav.find(({ label }) => label === 'Claim verification').children
    assert.deepEqual(verification.map(({ label }) => label), role === 'SYSTEM_ADMIN' ? ['QR verification'] : ['QR verification', 'Live face verification', 'Manual identity review'])
    assert.equal(linksFor(role).find(({ label }) => label === 'Biometric records').href, '/biometrics')
  }
  assert.equal(linksFor('SYSTEM_ADMIN').find(({ label }) => label === 'AI distribution scheduler').href, '/admin/distribution-scheduler')
  assert.equal(facilitatorLinks.find(({ label }) => label === 'AI distribution scheduler').href, '/facilitator/schedules')
  assert.ok(!dswdLinks.some(({ label }) => label === 'AI distribution scheduler'))
  for (const label of ['Ledger', 'Enrollment review', 'Assistance programs', 'SMS delivery', 'Claim accountability', 'Help cases']) assert.ok(dswdLinks.some((item) => item.label === label))
  for (const label of ['Assistance programs', 'SMS delivery', 'QR verification', 'Manual identity review', 'Enrollments', 'Releases & receipts', 'Help cases']) assert.ok(facilitatorLinks.some((item) => item.label === label))
  assert.equal(dswdLinks.find(({ label }) => label === 'Live monitoring').href, '/dswd/live-dashboard')
  assert.equal(dswdLinks.find(({ label }) => label === 'Ledger').href, '/dswd/ledger')
  assert.equal(dswdLinks.find(({ label }) => label === 'Reports').href, '/reports')
  assert.equal(getDashboardNavigation('SYSTEM_ADMIN').find(({ label }) => label === 'Transactions').href, '/dswd/ledger')
  assert.ok(!dswdLabels.includes('Staff & barangays'))
  assert.ok(!facilitatorLinks.some((item) => item.label === 'Audit logs'))
  assert.deepEqual(getDashboardNavigation('UNKNOWN_ROLE'), [])
})

test('self-service account security preserves authenticated and one-time-secret contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })
  const user = { userId: 'staff-1', email: 'staff@example.gov' }
  const responses = [
    { user, security: { recoveryCodesRemaining: 8, activeSessionCount: 2 } },
    { user: { ...user, contactNumber: '09171234567' } },
    { message: 'Password changed.', revokedSessionCount: 1 },
    { recoveryCodes: Array.from({ length: 8 }, (_, index) => `CODE-${index}`) },
    { secret: 'NEWSECRET', otpauthUri: 'otpauth://totp/GarantiyAid', replacementToken: 'replacement-token' },
    { user, recoveryCodes: Array.from({ length: 8 }, (_, index) => `NEW-${index}`), revokedSessionCount: 1 },
    { message: 'Other sessions signed out.', revokedSessionCount: 1 },
  ]
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }

  const reauthentication = { currentPassword: 'Current private password', totpCode: '123456' }
  await requestOwnAccount('staff-token')
  await updateOwnProfile('staff-token', { contactNumber: '09171234567' })
  await changeOwnPassword('staff-token', { ...reauthentication, newPassword: 'Different private password' })
  await regenerateOwnRecoveryCodes('staff-token', reauthentication)
  await startOwnTotpReplacement('staff-token', reauthentication)
  await confirmOwnTotpReplacement('staff-token', 'replacement-token', '654321')
  await revokeOwnOtherSessions('staff-token')

  assert.match(requests[0].url, /\/auth\/account$/)
  assert.equal(requests[0].options.method, 'GET')
  assert.equal(requests[1].options.method, 'PATCH')
  assert.match(requests[2].url, /\/auth\/account\/password$/)
  assert.match(requests[3].url, /\/auth\/account\/recovery-codes$/)
  assert.match(requests[4].url, /\/auth\/account\/totp-replacement$/)
  assert.deepEqual(JSON.parse(requests[5].options.body), { replacementToken: 'replacement-token', code: '654321' })
  assert.match(requests[6].url, /\/auth\/account\/sessions\/revoke-others$/)
  requests.forEach(({ options }) => assert.equal(options.headers.Authorization, 'Bearer staff-token'))
})

test('staff and barangay administration preserve scoped account contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })
  const responses = [
    { users: [], pagination: { page: 1, total: 0 } },
    { user: { userId: 'staff-1' }, temporaryPassword: 'SecureTemp_1234' },
    { user: { userId: 'staff-1', isActive: false } },
    { user: { userId: 'staff-1', employeeId: 'DSWD-0002' }, removalMode: 'DELETE' },
    { user: { userId: 'staff-1', archivedAt: null } },
    { barangays: [] },
    { barangay: { barangayId: 'barangay-1' } },
    { barangay: { barangayId: 'barangay-1', isActive: false } },
  ]
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }

  await requestStaffUserList('admin-token', { page: 2, pageSize: 20, role: 'DSWD_STAFF', archived: true, search: 'Maria' })
  const createdAccount = await createStaffUser('admin-token', { role: 'DSWD_STAFF', fullName: 'Maria Santos' })
  await updateStaffUser('admin-token', 'staff-1', { isActive: false })
  await removeStaffUser('admin-token', 'staff-1', 'DELETE DSWD-0002')
  await restoreStaffUser('admin-token', 'staff-1')
  await requestBarangayList('admin-token', { activeOnly: false })
  await createBarangay('admin-token', { barangayName: 'Barangay Sample', city: 'Sample City', province: 'Sample Province' })
  await updateBarangay('admin-token', 'barangay-1', { isActive: false })

  const facilitatorForm = { fullName: 'Facilitator Two', email: 'FACILITATOR@EXAMPLE.COM', contactNumber: '', role: 'BARANGAY_FACILITATOR', username: 'facilitator.two', barangayId: 'barangay-1' }
  assert.deepEqual(buildStaffAccountPayload(facilitatorForm), {
    fullName: 'Facilitator Two', email: 'facilitator@example.com', contactNumber: undefined,
    role: 'BARANGAY_FACILITATOR', username: 'facilitator.two', barangayId: 'barangay-1',
  })
  const existing = { fullName: 'Facilitator Two', email: 'facilitator@example.com', contactNumber: null, role: 'BARANGAY_FACILITATOR', username: 'facilitator.two', barangayId: 'barangay-1' }
  assert.deepEqual(buildStaffAccountPayload({ ...facilitatorForm, role: 'DSWD_STAFF' }, existing), {})

  assert.match(requests[0].url, /\/users\?page=2&pageSize=20&role=DSWD_STAFF&archived=true&search=Maria$/)
  assert.equal(createdAccount.temporaryPassword, 'SecureTemp_1234')
  assert.equal(Object.hasOwn(JSON.parse(requests[1].options.body), 'password'), false)
  assert.match(requests[2].url, /\/users\/staff-1$/)
  assert.equal(requests[2].options.method, 'PATCH')
  assert.match(requests[3].url, /\/users\/staff-1$/)
  assert.equal(requests[3].options.method, 'DELETE')
  assert.deepEqual(JSON.parse(requests[3].options.body), { confirmation: 'DELETE DSWD-0002' })
  assert.match(requests[4].url, /\/users\/staff-1\/restore$/)
  assert.equal(requests[4].options.method, 'POST')
  assert.match(requests[5].url, /\/barangays\?activeOnly=false$/)
  assert.match(requests[7].url, /\/barangays\/barangay-1$/)
  requests.forEach(({ options }) => assert.equal(options.headers.Authorization, 'Bearer admin-token'))
})

test('notification monitoring preserves scoped history, queue, enqueue, and retry contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })
  const responses = [
    { notifications: [], pagination: { page: 2, total: 0 }, simulatedSmsOnly: true },
    { total: 3, byStatus: { SENT: 2, FAILED: 1 }, byType: {}, byChannel: { SMS: 3 }, simulatedSmsOnly: true },
    { status: 'unavailable', counts: {}, simulatedSmsOnly: true },
    { notifications: [{ notificationId: 'notification-1' }], queuedCount: 1, deduplicatedCount: 0, simulated: true },
    { notification: { notificationId: 'notification-1', status: 'PENDING' }, simulated: true },
  ]
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    const index = requests.length - 1
    return { ok: index !== 2, status: index === 2 ? 503 : 200, json: async () => ({ success: index !== 2, data: responses[index] }) }
  }

  await requestNotificationList('staff-token', { page: 2, pageSize: 20, status: 'FAILED', dateFrom: '2026-08-01' })
  await requestNotificationSummary('staff-token', { distributionId: 'distribution-1' })
  const health = await requestNotificationQueueHealth('staff-token')
  await enqueueDistributionReminder('staff-token', 'distribution-1', '2026-08-28T01:00:00.000Z', '11111111-1111-4111-8111-111111111111')
  await retryNotification('staff-token', 'notification-1', '22222222-2222-4222-8222-222222222222')

  assert.match(requests[0].url, /\/notifications\?page=2&pageSize=20&status=FAILED&dateFrom=2026-08-01$/)
  assert.match(requests[1].url, /\/notifications\/summary\?distributionId=distribution-1$/)
  assert.equal(health.status, 'unavailable')
  assert.match(requests[3].url, /\/distributions\/distribution-1\/notifications\/enqueue$/)
  assert.deepEqual(JSON.parse(requests[3].options.body), { notificationType: 'DISTRIBUTION_REMINDER', sendAt: '2026-08-28T01:00:00.000Z' })
  assert.equal(requests[3].options.headers['Idempotency-Key'], '11111111-1111-4111-8111-111111111111')
  assert.match(requests[4].url, /\/notifications\/notification-1\/retry$/)
  assert.equal(requests[4].options.headers['Idempotency-Key'], '22222222-2222-4222-8222-222222222222')
  requests.forEach(({ options }) => assert.equal(options.headers.Authorization, 'Bearer staff-token'))
})

test('program and distribution setup preserve lifecycle and idempotency contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })
  const responses = [
    { program: { programId: 'program-1' } },
    { criterion: { criterionId: 'criterion-1' } },
    { program: { programId: 'program-1', status: 'ACTIVE' } },
    { distribution: { distributionId: 'distribution-1' } },
    { slots: [], summary: { slotCount: 8 } },
    { allocations: [], summary: { allocationCount: 2 } },
    { schedules: [], summary: { generatedScheduleCount: 2 } },
    { distribution: { distributionId: 'distribution-1', status: 'OPEN' } },
    { qrTokens: [], summary: { generatedTokenCount: 2 } },
  ]
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }

  await createProgram('staff-token', { programName: 'Emergency Aid', programCode: 'EA-2026', programType: 'CASH_ASSISTANCE' })
  await createProgramCriterion('staff-token', 'program-1', { criterionName: 'Adult', fieldName: 'AGE', operator: 'GREATER_THAN_OR_EQUAL', expectedValue: 18, isRequired: true })
  await activateProgram('staff-token', 'program-1')
  await createDistribution('admin-token', { programId: 'program-1', title: 'Barangay payout' })
  const sessions = [{ label: 'Sitio Riverside', date: '2026-09-01', startTime: '08:00', endTime: '10:00', location: 'Covered court', capacity: 10, serviceAreas: ['Riverside'] }]
  await generateDistributionSlots('admin-token', 'distribution-1', sessions)
  await createDistributionAllocations('admin-token', 'distribution-1', ['enrollment-1', 'enrollment-2'], '11111111-1111-4111-8111-111111111111')
  await generateDistributionSchedules('admin-token', 'distribution-1', '22222222-2222-4222-8222-222222222222')
  await openDistribution('admin-token', 'distribution-1')
  await generateDistributionQrTokens('admin-token', 'distribution-1')

  assert.equal(programCriterionExpectedValue('AGE', 'GREATER_THAN_OR_EQUAL', '18'), 18)
  assert.equal(programCriterionExpectedValue('DOCUMENT_TYPE', 'REQUIRED', ' valid_id '), 'VALID_ID')
  assert.equal(programCriterionExpectedValue('MANUAL_REVIEW', 'REQUIRED', ''), true)
  assert.throws(() => programCriterionExpectedValue('AGE', 'EQUALS', 'invalid'), /valid non-negative number/i)
  assert.match(requests[1].url, /\/programs\/program-1\/criteria$/)
  assert.match(requests[2].url, /\/programs\/program-1\/activate$/)
  assert.match(requests[4].url, /\/distributions\/distribution-1\/slots\/generate$/)
  assert.deepEqual(JSON.parse(requests[4].options.body), { sessions })
  assert.equal(requests[5].options.headers['Idempotency-Key'], '11111111-1111-4111-8111-111111111111')
  assert.equal(requests[6].options.headers['Idempotency-Key'], '22222222-2222-4222-8222-222222222222')
  assert.match(requests[7].url, /\/distributions\/distribution-1\/open$/)
  assert.match(requests[8].url, /\/distributions\/distribution-1\/qr-tokens\/generate$/)
})

test('beneficiary and enrollment workflows preserve scoped backend contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })

  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    const responses = [
      { beneficiaries: [], pagination: { page: 1 } },
      { beneficiary: { beneficiaryId: 'beneficiary-1' } },
      { documents: [] },
      { programs: [], pagination: { page: 1 } },
      { enrollments: [], pagination: { page: 1 } },
      { enrollment: { enrollmentId: 'enrollment-1', eligibilityEvaluation: { overallStatus: 'REVIEW_REQUIRED' } } },
      { enrollment: { enrollmentId: 'enrollment-1' } },
      { enrollment: { enrollmentId: 'enrollment-1' } },
    ]
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }

  await requestBeneficiaryList('staff-token', { page: 1, pageSize: 20, status: 'ACTIVE', search: 'Juan' })
  await createBeneficiary('staff-token', { firstName: 'Juan', lastName: 'Dela Cruz' })
  await requestBeneficiaryDocuments('staff-token', 'beneficiary-1')
  await requestPrograms('staff-token', { pageSize: 100, status: 'ACTIVE' })
  await requestEnrollmentList('staff-token', { page: 1, status: 'PENDING' })
  await requestEnrollment('staff-token', 'enrollment-1')
  await startEnrollmentReview('staff-token', 'enrollment-1')
  await approveEnrollment('staff-token', 'enrollment-1', {
    remarks: 'All evidence reviewed.',
    manualDecisions: [{ criterionId: 'criterion-1', passed: true, remarks: 'Home visit verified.' }],
  })

  assert.match(requests[0].url, /\/beneficiaries\?page=1&pageSize=20&status=ACTIVE&search=Juan$/)
  assert.deepEqual(JSON.parse(requests[1].options.body), { firstName: 'Juan', lastName: 'Dela Cruz' })
  assert.match(requests[2].url, /\/beneficiaries\/beneficiary-1\/documents$/)
  assert.match(requests[3].url, /\/programs\?pageSize=100&status=ACTIVE$/)
  assert.match(requests[4].url, /\/enrollments\?page=1&status=PENDING$/)
  assert.match(requests[5].url, /\/enrollments\/enrollment-1$/)
  assert.equal(requests[5].options.method, 'GET')
  assert.match(requests[6].url, /\/enrollments\/enrollment-1\/start-review$/)
  assert.match(requests[7].url, /\/enrollments\/enrollment-1\/approve$/)
  assert.deepEqual(JSON.parse(requests[7].options.body), {
    remarks: 'All evidence reviewed.',
    manualDecisions: [{ criterionId: 'criterion-1', passed: true, remarks: 'Home visit verified.' }],
  })
  requests.forEach(({ options }) => assert.equal(options.headers.Authorization, 'Bearer staff-token'))
})

test('mobile account deletion sends revision and reason to the staff endpoint', async context => {
  const fetch = context.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ data: { deleted: true } }) }))
  await deleteMobileAccount('staff-token', 'mobile-1', 2, 'Requested a new registration.')
  const [url, options] = fetch.mock.calls[0].arguments
  assert.match(url, /\/mobile-account-requests\/mobile-1\/delete$/)
  assert.equal(options.method, 'POST')
  assert.equal(options.headers.Authorization, 'Bearer staff-token')
  assert.deepEqual(JSON.parse(options.body), { revision: 2, reason: 'Requested a new registration.' })
})

test('beneficiary document upload leaves the multipart boundary to the browser', async (context) => {
  const originalFetch = globalThis.fetch
  let request
  context.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async (url, options) => {
    request = { url, options }
    return { ok: true, json: async () => ({ data: { document: { documentId: 'document-1' } } }) }
  }

  await uploadBeneficiaryDocument('facilitator-token', 'beneficiary-1', 'VALID_ID', new Blob(['pdf'], { type: 'application/pdf' }))

  assert.match(request.url, /\/beneficiaries\/beneficiary-1\/documents$/)
  assert.equal(request.options.body instanceof FormData, true)
  assert.equal(request.options.body.get('documentType'), 'VALID_ID')
  assert.equal(request.options.headers['Content-Type'], undefined)
})

test('document preview uses authenticated cancellable binary access and removal requires a complete confirmation', async context => {
  const originalFetch = globalThis.fetch
  context.after(() => { globalThis.fetch = originalFetch })
  const requests = [], controller = new AbortController()
  const file = new Blob(['%PDF-1.4'], { type: 'application/pdf' })
  globalThis.fetch = async (url, options) => { requests.push({ url, options }); return { ok: true, blob: async () => file, json: async () => ({ data: { removed: true, documentId: 'document-1' } }) } }
  assert.equal(await downloadBeneficiaryDocument('staff-token', 'beneficiary-1', 'document-1', { signal: controller.signal }), file)
  assert.equal(requests[0].options.signal, controller.signal)
  assert.equal(requests[0].options.headers.Authorization, 'Bearer staff-token')
  assert.match(requests[0].url, /\/documents\/document-1\/download$/)
  assert.deepEqual(await removeBeneficiaryDocument('staff-token', 'beneficiary-1', 'document-1'), { removed: true, documentId: 'document-1' })
  assert.equal(requests[1].options.method, 'DELETE')
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ data: { documentId: 'another-document' } }) })
  await assert.rejects(removeBeneficiaryDocument('staff-token', 'beneficiary-1', 'document-1'), /removal response was incomplete/)
})

test('biometric identity workflow preserves consent, multipart capture, idempotency, and privacy contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })
  const responses = [
    { consent: { consentId: 'consent-1' }, biometricEnrollmentRequired: true },
    { consents: [], pagination: { page: 1, total: 0 } },
    { biometricProfile: { biometricStatus: 'NOT_ENROLLED' }, processing: { rawCaptureStored: false } },
    { biometricProfile: { biometricId: 'biometric-1' }, processing: { rawCaptureStored: false } },
    { consent: { consentId: 'consent-1', consentStatus: 'REVOKED' } },
    { deleted: true, biometricStatus: 'NOT_ENROLLED' },
    { claim: { claimId: 'claim-1' }, verificationComplete: true },
    { claim: { claimId: 'claim-1' }, signature: { signatureId: 'signature-1' }, verificationComplete: true },
    { attempts: [], pagination: { page: 1, total: 0 }, privacy: { rawCapturesStored: false } },
  ]
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }
  const capture = new Blob(['face-capture'], { type: 'image/jpeg' })

  await recordBiometricConsent('staff-token', 'beneficiary-1', { consentVersion: 'v1.0', consentGiven: true, retentionUntil: '2027-08-26T15:59:59.000Z' })
  await requestBiometricConsents('staff-token', 'beneficiary-1', { page: 1, pageSize: 20 })
  await requestBiometricStatus('staff-token', 'beneficiary-1')
  await saveBiometricEnrollment('staff-token', 'beneficiary-1', capture, 'consent-1')
  await revokeBiometricConsent('staff-token', 'beneficiary-1', 'consent-1')
  await deleteBiometricEnrollment('admin-token', 'beneficiary-1')
  await verifyBiometricClaim('facilitator-token', 'distribution-1', 'beneficiary-1', capture, '11111111-1111-4111-8111-111111111111')
  await submitClaimSignature('facilitator-token', 'distribution-1', 'claim-1', { signatureDataUrl: 'data:image/png;base64,aGVsbG8=', signatureMethod: 'DRAWN', pointCount: 24, attestation: true }, '22222222-2222-4222-8222-222222222222')
  await requestBiometricAttempts('oversight-token', 'distribution-1', { page: 1, pageSize: 20, result: 'MATCHED' })

  assert.match(requests[0].url, /\/beneficiaries\/beneficiary-1\/biometric-consents$/)
  assert.deepEqual(JSON.parse(requests[0].options.body), { consentVersion: 'v1.0', consentGiven: true, retentionUntil: '2027-08-26T15:59:59.000Z' })
  assert.match(requests[1].url, /\/beneficiaries\/beneficiary-1\/biometric-consents\?page=1&pageSize=20$/)
  assert.match(requests[2].url, /\/beneficiaries\/beneficiary-1\/biometrics\/status$/)
  assert.equal(requests[3].options.body instanceof FormData, true)
  assert.equal(requests[3].options.body.get('faceCapture').size, capture.size)
  assert.equal(requests[3].options.body.get('faceCapture').type, capture.type)
  assert.equal(requests[3].options.body.get('consentId'), 'consent-1')
  assert.match(requests[4].url, /\/biometric-consents\/consent-1\/revoke$/)
  assert.equal(requests[5].options.method, 'DELETE')
  assert.equal(requests[6].options.headers['Idempotency-Key'], '11111111-1111-4111-8111-111111111111')
  assert.equal(requests[6].options.body.get('beneficiaryId'), 'beneficiary-1')
  assert.equal(requests[6].options.body.get('deviceInfo'), 'GarantiyAid Web Portal')
  assert.match(requests[7].url, /\/distributions\/distribution-1\/claims\/claim-1\/signature$/)
  assert.equal(requests[7].options.headers['Idempotency-Key'], '22222222-2222-4222-8222-222222222222')
  assert.deepEqual(JSON.parse(requests[7].options.body), { signatureDataUrl: 'data:image/png;base64,aGVsbG8=', signatureMethod: 'DRAWN', pointCount: 24, attestation: true, deviceInfo: 'GarantiyAid Web Signature Pad' })
  assert.match(requests[8].url, /\/distributions\/distribution-1\/biometric-attempts\?page=1&pageSize=20&result=MATCHED$/)
  assert.equal(requests[3].options.headers['Content-Type'], undefined)
  assert.equal(requests[6].options.headers['Content-Type'], undefined)
})

test('duplicate biometric review preserves restricted list and attested decision contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })
  const duplicateCase = { duplicateCaseId: 'case-1', status: 'PENDING' }
  const responses = [
    { cases: [duplicateCase], summary: { countsByStatus: { PENDING: 1 } }, pagination: { page: 1, total: 1 } },
    { duplicateCase: { ...duplicateCase, status: 'CLEARED' } },
  ]
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }

  await requestBiometricDuplicateCases('oversight-token', { page: 1, pageSize: 20, status: 'PENDING' })
  await reviewBiometricDuplicateCase('oversight-token', 'case-1', {
    action: 'CLEAR_AS_DISTINCT',
    reviewNotes: 'Identity documents and in-person review confirm distinct people.',
    attestation: true,
  })

  assert.match(requests[0].url, /\/biometric-duplicate-cases\?page=1&pageSize=20&status=PENDING$/)
  assert.match(requests[1].url, /\/biometric-duplicate-cases\/case-1\/review$/)
  assert.equal(requests[1].options.headers.Authorization, 'Bearer oversight-token')
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    action: 'CLEAR_AS_DISTINCT',
    reviewNotes: 'Identity documents and in-person review confirm distinct people.',
    attestation: true,
  })
})

test('reports, CSV export, and audit logs preserve oversight API contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })

  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    const responses = [
      { report: { reportType: 'CLAIM_STATUS', data: { claims: [] } } },
      { report: { reportType: 'SIMULATED_FUND_UTILIZATION', data: { distributions: [], pagination: { page: 1 } } } },
      { auditLogs: [], pagination: { page: 1 } },
    ]
    const isCsv = requests.length === 4
    return {
      ok: true,
      headers: { get: (name) => isCsv && name === 'content-disposition' ? 'attachment; filename="distribution-report.csv"' : null },
      json: async () => ({ data: responses[requests.length - 1] }),
      text: async () => 'report_version,distribution_id\nGYA-REPORT-1,distribution-1',
    }
  }

  await requestDistributionReport('oversight-token', 'distribution-1', 'CLAIMS', { page: 2, pageSize: 20, status: 'CLAIMED' })
  await requestFundUtilizationReport('oversight-token', { page: 1, pageSize: 20, status: 'OPEN' })
  await requestAuditLogs('oversight-token', { page: 1, pageSize: 25, action: 'STAFF_LOGIN' })
  const exported = await requestDistributionCsv('oversight-token', 'distribution-1')

  assert.match(requests[0].url, /\/reports\/distributions\/distribution-1\/claims\?page=2&pageSize=20&status=CLAIMED$/)
  assert.match(requests[1].url, /\/reports\/fund-utilization\?page=1&pageSize=20&status=OPEN$/)
  assert.match(requests[2].url, /\/audit-logs\?page=1&pageSize=25&action=STAFF_LOGIN$/)
  assert.match(requests[3].url, /\/reports\/distributions\/distribution-1\/export\.csv$/)
  requests.forEach(({ options }) => assert.equal(options.headers.Authorization, 'Bearer oversight-token'))
  assert.equal(exported.filename, 'distribution-report.csv')
  assert.match(exported.csv, /GYA-REPORT-1/)
  await assert.rejects(() => requestDistributionReport('token', 'distribution-1', 'UNKNOWN'), /valid report type/i)
})

test('DSWD live dashboard and ledger preserve authenticated backend contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })

  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    const responses = [
      { distributions: [], pagination: { page: 1 } },
      { summary: { distribution: { distributionId: 'distribution-1' }, fundUtilization: {} } },
      { transactions: [], summary: {}, pagination: { page: 2 } },
    ]
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }

  await requestDistributionList('dswd-token', { page: 1, pageSize: 100, status: 'OPEN', dateFrom: '2026-08-01' })
  await requestDistributionDashboard('dswd-token', 'distribution-1')
  await requestDistributionTransactions('dswd-token', 'distribution-1', { page: 2, pageSize: 20, type: 'BENEFIT_CREDIT', status: 'COMPLETED' })

  assert.match(requests[0].url, /\/distributions\?page=1&pageSize=100&status=OPEN&dateFrom=2026-08-01$/)
  assert.match(requests[1].url, /\/dashboard\/distributions\/distribution-1$/)
  assert.match(requests[2].url, /\/distributions\/distribution-1\/transactions\?page=2&pageSize=20&type=BENEFIT_CREDIT&status=COMPLETED$/)
  requests.forEach(({ options }) => {
    assert.equal(options.method, 'GET')
    assert.equal(options.headers.Authorization, 'Bearer dswd-token')
  })
})

test('verified claim settlement preserves credit, receipt, reversal, and reconciliation contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })
  const responses = [
    { claims: [{ claimId: 'claim-1' }], summary: { creditableClaimCount: 1 }, pagination: { page: 1, total: 1 } },
    { transaction: { transactionId: 'transaction-1' }, wallet: { walletId: 'wallet-1' }, lifecycle: { claimStatus: 'CLAIMED' } },
    { reconciliation: { distributionId: 'distribution-1', readyToClose: true }, simulation: { realFundsMoved: false } },
    { receiptVersion: 'GYA-SIM-1', transaction: { transactionId: 'transaction-1' }, simulation: { realFundsMoved: false } },
    { originalTransaction: { transactionId: 'transaction-1', status: 'REVERSED' }, reversalTransaction: { transactionId: 'transaction-2' }, wallet: { walletId: 'wallet-1' }, lifecycle: { claimStatus: 'VOIDED' } },
  ]
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }

  await requestCreditableClaims('oversight-token', 'distribution-1', { page: 1, pageSize: 100 })
  await creditVerifiedClaim('oversight-token', 'distribution-1', 'claim-1', '', '11111111-1111-4111-8111-111111111111')
  await requestDistributionReconciliation('oversight-token', 'distribution-1')
  await requestTransactionReceipt('oversight-token', 'wallet-1', 'transaction-1')
  await reverseBenefitCredit('oversight-token', 'wallet-1', 'transaction-1', 'Incorrect beneficiary record', '22222222-2222-4222-8222-222222222222')

  assert.match(requests[0].url, /\/distributions\/distribution-1\/creditable-claims\?page=1&pageSize=100$/)
  assert.match(requests[1].url, /\/distributions\/distribution-1\/claims\/claim-1\/credit$/)
  assert.equal(requests[1].options.headers['Idempotency-Key'], '11111111-1111-4111-8111-111111111111')
  assert.deepEqual(JSON.parse(requests[1].options.body), {})
  assert.match(requests[2].url, /\/distributions\/distribution-1\/reconciliation$/)
  assert.match(requests[3].url, /\/wallets\/wallet-1\/transactions\/transaction-1\/receipt$/)
  assert.match(requests[4].url, /\/wallets\/wallet-1\/transactions\/transaction-1\/reverse$/)
  assert.equal(requests[4].options.headers['Idempotency-Key'], '22222222-2222-4222-8222-222222222222')
  assert.deepEqual(JSON.parse(requests[4].options.body), { reason: 'Incorrect beneficiary record' })
  requests.forEach(({ options }) => assert.equal(options.headers.Authorization, 'Bearer oversight-token'))
})

test('individual wallet workflow preserves lookup, creation, history, transfer, and idempotency contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })
  const responses = [
    { beneficiary: { beneficiaryId: 'beneficiary-1' }, wallet: null, simulation: { realFundsMoved: false } },
    { wallet: { walletId: 'wallet-1' }, created: true, simulation: { realFundsMoved: false } },
    { transactions: [], pagination: { page: 1, totalPages: 0 }, simulation: { realFundsMoved: false } },
    { sourceTransaction: { transactionId: 'debit-1' }, recipientTransaction: { transactionId: 'credit-1' }, sourceWallet: { walletId: 'wallet-1' }, recipientWallet: { walletId: 'wallet-2' }, simulation: { realFundsMoved: false } },
  ]
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }

  await requestWalletByBeneficiary('dswd-token', 'beneficiary-1')
  await createSimulatedWallet('dswd-token', 'beneficiary-1')
  await requestWalletTransactions('dswd-token', 'wallet-1', { page: 1, pageSize: 10 })
  await createSimulatedTransfer('dswd-token', 'wallet-1', { recipientBeneficiaryId: 'beneficiary-2', amount: 250, description: 'Test transfer' }, '33333333-3333-4333-8333-333333333333')

  assert.match(requests[0].url, /\/wallets\/beneficiaries\/beneficiary-1$/)
  assert.equal(requests[0].options.method, 'GET')
  assert.match(requests[1].url, /\/wallets$/)
  assert.deepEqual(JSON.parse(requests[1].options.body), { beneficiaryId: 'beneficiary-1' })
  assert.match(requests[2].url, /\/wallets\/wallet-1\/transactions\?page=1&pageSize=10$/)
  assert.match(requests[3].url, /\/wallets\/wallet-1\/transfers$/)
  assert.equal(requests[3].options.headers['Idempotency-Key'], '33333333-3333-4333-8333-333333333333')
  assert.deepEqual(JSON.parse(requests[3].options.body), { recipientBeneficiaryId: 'beneficiary-2', amount: 250, description: 'Test transfer' })
  requests.forEach(({ options }) => assert.equal(options.headers.Authorization, 'Bearer dswd-token'))
})

test('DSWD realtime client authenticates once and forwards subscribed events', () => {
  const listeners = {}
  const updates = []
  let socketOptions
  let socketUrl
  let disconnected = false
  const socket = {
    on(eventName, handler) {
      listeners[eventName] = handler
      return this
    },
    disconnect() { disconnected = true },
  }
  const stop = connectStaffRealtime('dswd-token', {
    onUpdate: (eventName, payload) => updates.push([eventName, payload]),
  }, (url, options) => {
    socketUrl = url
    socketOptions = options
    return socket
  })

  assert.equal(realtimeServerUrl('https://api.example.gov/api/v1'), 'https://api.example.gov')
  assert.equal(socketUrl, 'http://localhost:4000')
  assert.deepEqual(socketOptions.auth, { accessToken: 'dswd-token' })
  assert.equal(socketOptions.reconnection, true)
  assert.equal(socketOptions.reconnectionDelay, 2000)
  assert.equal(socketOptions.reconnectionDelayMax, 30_000)
  assert.equal(DSWD_LIVE_EVENTS.includes('claim.released'), true)
  assert.deepEqual(Object.keys(listeners).filter((event) => DSWD_LIVE_EVENTS.includes(event)), [...DSWD_LIVE_EVENTS])
  listeners['dashboard.metrics.updated']({ distributionId: 'distribution-1' })
  assert.deepEqual(updates, [['dashboard.metrics.updated', { distributionId: 'distribution-1' }]])
  stop()
  assert.equal(disconnected, true)
})

test('overview and facilitator queue listen only to their relevant live events and clean up', () => {
  const listeners = []
  let disconnectCount = 0
  const createSocket = () => {
    const handlers = {}
    listeners.push(handlers)
    return {
      on(eventName, handler) { handlers[eventName] = handler; return this },
      disconnect() { disconnectCount += 1 },
    }
  }
  const received = []
  const stopOverview = connectOverviewRealtime('admin-token', {
    onReady: () => received.push('ready'),
    onUpdate: (event) => received.push(event),
  }, createSocket)
  const stopQueue = connectFacilitatorQueueRealtime('facilitator-token', {
    onUpdate: (event, payload) => received.push(`${event}:${payload.distributionId}`),
  }, createSocket)

  assert.deepEqual(Object.keys(listeners[0]).filter((event) => OVERVIEW_LIVE_EVENTS.includes(event)), [...OVERVIEW_LIVE_EVENTS])
  assert.deepEqual(Object.keys(listeners[1]).filter((event) => FACILITATOR_QUEUE_LIVE_EVENTS.includes(event)), [...FACILITATOR_QUEUE_LIVE_EVENTS])
  assert.equal(Object.hasOwn(listeners[1], 'wallet.transaction.completed'), false)
  listeners[0]['realtime.ready']({ connected: true })
  listeners[0]['realtime.ready']({ connected: true })
  listeners[0]['dashboard.metrics.updated']({ distributionId: 'event-1' })
  listeners[1]['claim.released']({ distributionId: 'event-1' })
  assert.deepEqual(received, ['ready', 'ready', 'dashboard.metrics.updated', 'claim.released:event-1'])
  stopOverview()
  stopQueue()
  assert.equal(disconnectCount, 2)
})

test('notification realtime client subscribes only to delivery lifecycle events', () => {
  const listeners = {}
  const updates = []
  const socket = {
    on(eventName, handler) { listeners[eventName] = handler; return this },
    disconnect() {},
  }
  const stop = connectNotificationRealtime('staff-token', {
    onUpdate: (eventName, payload) => updates.push([eventName, payload]),
  }, () => socket)

  assert.deepEqual(Object.keys(listeners).filter((event) => NOTIFICATION_LIVE_EVENTS.includes(event)), [...NOTIFICATION_LIVE_EVENTS])
  assert.equal(Object.hasOwn(listeners, 'dashboard.metrics.updated'), false)
  listeners['notification.sent']({ notificationId: 'notification-1', status: 'SENT' })
  assert.deepEqual(updates, [['notification.sent', { notificationId: 'notification-1', status: 'SENT' }]])
  stop()
})

test('help cases subscribe to conversation lifecycle updates and disconnect on cleanup', () => {
  const listeners = {}
  let disconnected = false
  const stop = connectChatbotRealtime('staff-token', {}, () => ({
    on(eventName, handler) { listeners[eventName] = handler; return this },
    disconnect() { disconnected = true },
  }))
  assert.deepEqual(Object.keys(listeners).filter((event) => CHATBOT_LIVE_EVENTS.includes(event)), [...CHATBOT_LIVE_EVENTS])
  assert.equal(Object.hasOwn(listeners, 'notification.sent'), false)
  stop()
  assert.equal(disconnected, true)
})

test('personal staff inbox uses its own API and user-targeted realtime event', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })
  const responses = [
    { timestamp: '2026-09-01T12:00:00.000Z' },
    { notifications: [{ notificationId: 'notification-1' }], unreadCount: 1 },
    { notification: { notificationId: 'notification-1', readAt: '2026-09-01T12:01:00.000Z' }, unreadCount: 0 },
    { updatedCount: 0, unreadCount: 0 },
  ]
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }

  assert.equal(await requestServerTimestamp(), responses[0].timestamp)
  await requestStaffNotifications('staff-token')
  await markStaffNotificationRead('staff-token', 'notification-1')
  await markAllStaffNotificationsRead('staff-token')
  assert.match(requests[0].url, /\/health$/)
  assert.match(requests[1].url, /\/staff-notifications\?pageSize=8$/)
  assert.equal(requests[1].options.headers.Authorization, 'Bearer staff-token')
  assert.equal(requests[2].options.method, 'PATCH')
  assert.match(requests[3].url, /\/staff-notifications\/read-all$/)

  const listeners = {}
  const updates = []
  const stop = connectStaffNotificationRealtime('staff-token', {
    onUpdate: (eventName, payload) => updates.push([eventName, payload]),
  }, () => ({
    on(eventName, handler) { listeners[eventName] = handler; return this },
    disconnect() {},
  }))
  assert.deepEqual(Object.keys(listeners).filter((event) => STAFF_NOTIFICATION_LIVE_EVENTS.includes(event)), [...STAFF_NOTIFICATION_LIVE_EVENTS])
  listeners['staff.notification.created']({ notificationId: 'notification-1' })
  assert.deepEqual(updates, [['staff.notification.created', { notificationId: 'notification-1' }]])
  stop()
})

test('dashboard loading and secure logout use the authenticated backend endpoints', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })

  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return {
      ok: true,
      json: async () => ({ data: requests.length === 1 ? { overview: { programs: {} } } : { message: 'Session ended.' } }),
    }
  }

  await requestDashboardOverview('access-token')
  await requestStaffLogout('access-token')

  assert.match(requests[0].url, /\/dashboard\/overview$/)
  assert.equal(requests[0].options.method, 'GET')
  assert.equal(requests[0].options.headers.Authorization, 'Bearer access-token')
  assert.match(requests[1].url, /\/auth\/logout$/)
  assert.equal(requests[1].options.method, 'POST')

  const expired = new Error('Expired')
  expired.status = 401
  assert.equal(isSessionExpiredError(expired), true)
})

test('facilitator queue and QR verification preserve scoped backend contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })

  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    const responses = [
      { distributions: [{ distributionId: 'distribution-1' }], pagination: { totalPages: 1 } },
      { schedules: [], summary: { countsByStatus: {} }, pagination: { page: 2 } },
      { beneficiary: { beneficiaryId: 'beneficiary-1' }, schedule: { scheduleId: 'schedule-1' }, checksInBeneficiary: true },
      { claim: { claimId: 'claim-1' }, verificationComplete: true },
    ]
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }

  await requestOpenDistributions('facilitator-token')
  await requestDistributionQueue('facilitator-token', 'distribution-1', { page: 2, search: 'Pedro', status: 'SCHEDULED' })
  await previewDistributionQrClaim('facilitator-token', 'distribution-1', 'gya1_token')
  await verifyDistributionQrClaim('facilitator-token', 'distribution-1', 'gya1_token', '11111111-1111-4111-8111-111111111111')

  assert.match(requests[0].url, /\/distributions\?page=1&pageSize=100&status=OPEN$/)
  assert.match(requests[1].url, /\/distributions\/distribution-1\/schedules\?page=2&pageSize=20&search=Pedro&status=SCHEDULED$/)
  assert.match(requests[2].url, /\/distributions\/distribution-1\/claims\/preview-qr$/)
  assert.deepEqual(JSON.parse(requests[2].options.body), { token: 'gya1_token', deviceInfo: 'GarantiyAid Web Portal' })
  assert.match(requests[3].url, /\/distributions\/distribution-1\/claims\/verify-qr$/)
  assert.equal(requests[3].options.headers['Idempotency-Key'], '11111111-1111-4111-8111-111111111111')
})

test('facilitator schedule actions use only schedule mutation endpoints', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })

  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ data: { schedule: { scheduleId: 'schedule-1' } } }) }
  }

  await cancelDistributionSchedule('facilitator-token', 'distribution-1', 'schedule-1')
  await reactivateDistributionSchedule('facilitator-token', 'distribution-1', 'schedule-1')
  await rescheduleDistributionSchedule('facilitator-token', 'distribution-1', 'schedule-1', 'slot-2')

  assert.match(requests[0].url, /\/distributions\/distribution-1\/schedules\/schedule-1\/cancel$/)
  assert.match(requests[1].url, /\/distributions\/distribution-1\/schedules\/schedule-1\/reactivate$/)
  assert.match(requests[2].url, /\/distributions\/distribution-1\/schedules\/schedule-1\/reschedule$/)
  assert.deepEqual(JSON.parse(requests[2].options.body), { slotId: 'slot-2' })
})

test('claim receipts and independent disputes preserve authenticated accountability contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })
  const receipt = { receiptNo: 'GYA-CLM-20260830-ABCDEF123456', evidenceHash: 'a'.repeat(64) }
  const dispute = { referenceNo: 'GYA-DSP-20260830-ABCDEF123456' }
  const responses = [
    { claims: [], summary: {}, pagination: {} },
    { receipt, created: true },
    { receipt: { ...receipt, printCount: 1 } },
    { dispute },
    { disputes: [dispute], summary: {}, pagination: {} },
    { dispute: { ...dispute, status: 'UNDER_REVIEW' } },
  ]
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }

  await requestDistributionClaims('staff-token', 'distribution-1', { page: 2, status: 'CLAIMED' })
  await issueClaimReceipt('staff-token', 'distribution-1', 'claim-1')
  await recordClaimReceiptPrint('staff-token', 'distribution-1', 'claim-1')
  await createClaimDispute('staff-token', 'distribution-1', 'claim-1', {
    reasonCode: 'BENEFICIARY_DENIES_RECEIPT',
    statement: 'Beneficiary denies receiving the recorded assistance.',
    beneficiaryPresent: true,
  })
  await requestClaimDisputes('staff-token', 'distribution-1', { status: 'OPEN' })
  await reviewClaimDispute('staff-token', 'distribution-1', 'dispute-1', { action: 'START_REVIEW', expectedUpdatedAt: '2026-11-03T00:00:00.000Z' })

  assert.match(requests[0].url, /\/distributions\/distribution-1\/claims\?page=2&status=CLAIMED$/)
  assert.match(requests[1].url, /\/claims\/claim-1\/receipt$/)
  assert.match(requests[2].url, /\/claims\/claim-1\/receipt\/print-events$/)
  assert.match(requests[3].url, /\/claims\/claim-1\/disputes$/)
  assert.equal(JSON.parse(requests[3].options.body).beneficiaryPresent, true)
  assert.match(requests[4].url, /\/claim-disputes\?status=OPEN$/)
  assert.match(requests[5].url, /\/claim-disputes\/dispute-1\/review$/)
  assert.deepEqual(JSON.parse(requests[5].options.body), { action: 'START_REVIEW', expectedUpdatedAt: '2026-11-03T00:00:00.000Z' })
  requests.forEach(({ options }) => assert.equal(options.headers.Authorization, 'Bearer staff-token'))
})

test('physical release preserves evidence and idempotency contracts', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return {
      ok: true,
      json: async () => ({
        data: {
          claim: { claimId: 'claim-1', claimStatus: 'CLAIMED' },
          release: { method: 'PHYSICAL_GOODS' },
          lifecycle: { allocationStatus: 'CLAIMED' },
        },
      }),
    }
  }

  const evidence = {
    evidenceType: 'OFFICIAL_RELEASE_LOG',
    evidenceReference: 'LOG-12-ROW-4',
    notes: 'Two food packs released.',
    beneficiaryAcknowledged: true,
  }
  await markPhysicalClaimReleased(
    'facilitator-token',
    'distribution-1',
    'claim-1',
    evidence,
    '11111111-1111-4111-8111-111111111111',
  )

  assert.match(requests[0].url, /\/distributions\/distribution-1\/claims\/claim-1\/release$/)
  assert.equal(requests[0].options.headers.Authorization, 'Bearer facilitator-token')
  assert.equal(requests[0].options.headers['Idempotency-Key'], '11111111-1111-4111-8111-111111111111')
  assert.deepEqual(JSON.parse(requests[0].options.body), evidence)
})

test('help cases and schedule messages use the scoped staff endpoints', async (context) => {
  const originalFetch = globalThis.fetch
  const requests = []
  context.after(() => { globalThis.fetch = originalFetch })
  const responses = [
    { escalations: [], pagination: {} },
    { conversations: [], pagination: {} },
    { session: {}, messages: [] },
    { session: {}, message: {} },
    { session: {} },
    { session: { beneficiary: {} } },
    { scheduleId: 'schedule-1', message: 'Approved message', recipientAvailable: true, previewHash: 'a'.repeat(64) },
    { notifications: [], queuedCount: 1 },
  ]
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ data: responses[requests.length - 1] }) }
  }
  await requestChatbotEscalations('staff-token', { status: 'ESCALATED' })
  await requestChatbotHistory('staff-token', { page: 2 })
  await requestChatbotConversation('staff-token', 'session-1', true)
  await replyToChatbotEscalation('staff-token', 'session-1', 'Please visit the assigned office.')
  await resolveChatbotEscalation('staff-token', 'session-1', 'ANSWERED')
  await referChatbotEscalation('staff-token', 'session-1', { beneficiaryId: 'beneficiary-1', verificationMethod: 'IN_PERSON_AT_OFFICE', identityVerified: true })
  await previewScheduleNotification('staff-token', 'schedule-1', 'SCHEDULE_CREATED')
  await enqueueScheduleNotification('staff-token', 'schedule-1', 'SCHEDULE_CREATED', 'a'.repeat(64), 'request-1')
  assert.match(requests[0].url, /\/chatbot\/escalations\?status=ESCALATED$/)
  assert.match(requests[1].url, /\/chatbot\/history\?page=2$/)
  assert.match(requests[2].url, /\/chatbot\/history\/session-1$/)
  assert.match(requests[5].url, /\/chatbot\/escalations\/session-1\/refer$/)
  assert.equal(JSON.parse(requests[5].options.body).identityVerified, true)
  assert.match(requests[6].url, /\/schedules\/schedule-1\/notifications\/preview$/)
  assert.equal(JSON.parse(requests[7].options.body).previewHash, 'a'.repeat(64))
  assert.equal(requests[7].options.headers['Idempotency-Key'], 'request-1')
  requests.forEach(({ options }) => assert.equal(options.headers.Authorization, 'Bearer staff-token'))
})
