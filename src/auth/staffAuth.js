import { API_BASE_URL } from '../config/api.js'
import { bindStaffToken, clearLoginToken, currentStaffToken, noteLoginTime, storeLoginToken } from './staff-session.js'
import { ASSISTANT_HISTORY_KEY } from '../components/assistant/conversation-history.js'
import { PUSH_DRAFTS_KEY } from '../utils/pushDrafts.js'
import { BIOMETRIC_FOLLOW_UP_KEY } from '../utils/biometricFollowUp.js'
import { canPerformLiveIdentityChecks, FACE_CLAIM_VERIFICATION_PATH } from '../utils/claimVerification.js'

const API_CONNECTION_ERROR = 'Unable to connect to GarantiyAid. Check your connection and try again. If the problem continues, contact your system administrator.'
const apiRetryAt = new Map()
const apiCooldownListeners = new Map()
const pendingReads = new Map()

function rateLimitError(seconds, retryAt) {
  const value = seconds >= 60 ? Math.ceil(seconds / 60) : seconds
  const unit = seconds >= 60 ? 'minute' : 'second'
  const error = new Error(`Requests are temporarily paused. Try again in ${value} ${unit}${value === 1 ? '' : 's'}.`)
  Object.assign(error, { status: 429, code: 'RATE_LIMIT_EXCEEDED', scope: 'garantiyaid-api', retryAfterSeconds: seconds, retryAt })
  return error
}

export function getApiRetryAfterSeconds(token, now = Date.now()) {
  const key = token || 'anonymous'
  const remaining = Math.max(0, Math.ceil(((apiRetryAt.get(key) ?? 0) - now) / 1000))
  if (!remaining) apiRetryAt.delete(key)
  return remaining
}

export function subscribeApiCooldown(token, listener) {
  const key = token || 'anonymous'
  if (!apiCooldownListeners.has(key)) apiCooldownListeners.set(key, new Set())
  const listeners = apiCooldownListeners.get(key)
  listeners.add(listener)
  return () => { listeners.delete(listener); if (!listeners.size) apiCooldownListeners.delete(key) }
}

function queryString(values) {
  const query = new URLSearchParams()
  Object.entries(values).forEach(([key, value]) => {
    if (value !== '' && value !== undefined && value !== null) query.set(key, String(value))
  })
  const serialized = query.toString()
  return serialized ? `?${serialized}` : ''
}

function requestJson(path, options = {}) {
  if (options.method !== 'GET' || options.signal) return performJsonRequest(path, options)
  const key = JSON.stringify([options.token || '', path, options.headers ?? null])
  if (pendingReads.has(key)) return pendingReads.get(key)
  const pending = performJsonRequest(path, options)
  pendingReads.set(key, pending)
  const clear = () => pendingReads.delete(key)
  pending.then(clear, clear)
  return pending
}

async function performJsonRequest(path, { body, headers, token, signal, method = 'POST' } = {}) {
  const cooldownKey = token || 'anonymous'
  const remaining = getApiRetryAfterSeconds(token)
  if (remaining > 0) throw rateLimitError(remaining, apiRetryAt.get(cooldownKey))
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData
  let response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      ...(signal ? { signal } : {}),
      headers: {
        ...(body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${currentStaffToken(token)}` } : {}),
        ...headers,
      },
      ...(body ? { body: isFormData ? body : JSON.stringify(body) } : {}),
    })
  } catch (cause) {
    const error = new Error(API_CONNECTION_ERROR)
    error.code = 'API_UNREACHABLE'
    error.cause = cause
    throw error
  }
  const payload = await response.json().catch(() => null)

  if (!response.ok) {
    const error = new Error(payload?.error?.message ?? 'The request could not be completed. Please try again.')
    error.status = response.status
    error.code = payload?.error?.code
    error.details = payload?.error?.details
    error.data = payload?.data
    error.scope = payload?.error?.scope
    if (response.status === 429) {
      const seconds = Number(payload?.error?.retryAfterSeconds ?? response.headers?.get?.('Retry-After'))
      error.retryAfterSeconds = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 60
      error.retryAt = Date.now() + error.retryAfterSeconds * 1000
      if (payload?.error?.scope === 'garantiyaid-api') {
        apiRetryAt.set(cooldownKey, Math.max(apiRetryAt.get(cooldownKey) ?? 0, error.retryAt))
        apiCooldownListeners.get(cooldownKey)?.forEach(listener => listener())
      }
    }
    throw error
  }

  return payload?.data
}

export async function requestServerTimestamp({ signal } = {}) {
  const data = await requestJson('/health', { method: 'GET', signal })
  if (!data?.timestamp || Number.isNaN(Date.parse(data.timestamp))) {
    throw new Error('The server returned an unexpected time response.')
  }
  return data.timestamp
}

export function getLoginOutcome(data) {
  if (data?.requiresPasswordChange) return 'password-change'
  if (data?.requiresTotpEnrollment && data.totpSetupToken) return 'totp-enrollment'
  if (data?.requiresTotp) return 'totp'
  if (data?.accessToken && data.user) return 'authenticated'
  return 'invalid-response'
}

export async function requestStaffLogin(credentials) {
  const data = await requestJson('/auth/login', { body: credentials })

  if (getLoginOutcome(data) === 'invalid-response') {
    throw new Error('The server returned an unexpected authentication response.')
  }

  return noteLoginTime(data)
}

export async function requestPasswordReset(account) {
  const data = await requestJson('/auth/password-reset/request', { body: { account } })
  if (!data?.message) throw new Error('The server returned an unexpected password-reset response.')
  return data
}

export async function checkStaffPasswordReset(token, { signal } = {}) {
  const data = await requestJson('/auth/password-reset/check', { body: { token }, signal })
  if (!Number.isSafeInteger(data?.remainingMs) || data.remainingMs <= 0) {
    throw new Error('The server returned an unexpected password-reset response.')
  }
  return data.remainingMs
}

export async function completeStaffPasswordReset(token, newPassword) {
  const data = await requestJson('/auth/password-reset/complete', {
    body: { token, newPassword },
  })
  if (!data?.message || typeof data.revokedSessionCount !== 'number') {
    throw new Error('The server returned an unexpected password-reset response.')
  }
  return data
}

export async function requestTotpSetup(token) {
  const data = await requestJson('/auth/totp/setup', { token })

  if (!data?.secret || !data?.otpauthUri) {
    throw new Error('The server returned an unexpected TOTP setup response.')
  }

  return data
}

export async function confirmTotpSetup(token, code) {
  const data = await requestJson('/auth/totp/confirm', { token, body: { code } })

  if (getLoginOutcome(data) !== 'authenticated' || !Array.isArray(data.recoveryCodes)) {
    throw new Error('The server returned an unexpected TOTP confirmation response.')
  }

  return noteLoginTime(data)
}

export async function requestStaffUsers(token) {
  const data = await requestStaffUserList(token, { pageSize: 100 })

  return data.users
}

export async function requestStaffUserList(token, filters = {}) {
  const data = await requestJson(`/users${queryString(filters)}`, { token, method: 'GET' })

  if (!Array.isArray(data?.users) || !data?.pagination) {
    throw new Error('The server returned an unexpected staff-list response.')
  }

  return data
}

export async function requestOffices(token) {
  const data = await requestJson('/offices', { token, method: 'GET' })
  if (!Array.isArray(data?.offices)) throw new Error('The office directory could not be loaded.')
  return data.offices
}

export async function requestOfficeWorkspace(token) {
  const data = await requestJson('/offices/workspace', { token, method: 'GET' })
  if (!data?.office?.officeId) throw new Error('The assigned office could not be loaded.')
  return data.office
}

export async function saveOffice(token, officeId, body) {
  const data = await requestJson(officeId ? `/offices/${encodeURIComponent(officeId)}` : '/offices', { token, method: officeId ? 'PATCH' : 'POST', body })
  if (!data?.office?.officeId) throw new Error('The server did not confirm the office change.')
  return data.office
}

export async function assignProgramOffice(token, programId, officeId) {
  const data = await requestJson(`/offices/programs/${encodeURIComponent(programId)}/owner`, { token, method: 'PATCH', body: { officeId } })
  if (data?.office?.officeId !== officeId) throw new Error('The server did not confirm the assignment.')
  return data.office
}

export async function requestStaffEmailDeliveries(token, userId) {
  const data = await requestJson(`/users/${encodeURIComponent(userId)}/email-deliveries`, { token, method: 'GET' })
  if (!Array.isArray(data?.notifications)) throw new Error('The server returned an unexpected email-history response.')
  return data.notifications
}

export async function createStaffUser(token, user) {
  const data = await requestJson('/users', { token, body: user })
  if (!data?.user || !data?.temporaryPassword) throw new Error('The server returned an unexpected staff-account response.')
  return data
}

export async function previewStaffImport(token, rows) {
  const data = await requestJson('/users/import/preview', { token, body: { rows } })
  if (!Array.isArray(data?.rows) || typeof data.invalidCount !== 'number') throw new Error('The server returned an unexpected import review.')
  return data
}

export async function confirmStaffImport(token, rows, approvalId) {
  const data = await requestJson('/users/import/confirm', {
    token, headers: { 'Idempotency-Key': approvalId }, body: { rows, approvalId, confirmed: true },
  })
  if (!Array.isArray(data?.accounts) || data.accounts.some(account => !account.user?.employeeId || !account.temporaryPassword)) throw new Error('The import response was incomplete. Retry this confirmation to retrieve the result.')
  return data
}

export async function updateStaffUser(token, userId, user) {
  const data = await requestJson(`/users/${userId}`, { token, method: 'PATCH', body: user })
  if (!data?.user) throw new Error('The server returned an unexpected staff-account response.')
  return data
}

export async function startStaffImport(token, rows, approvalId) {
  const data = await requestJson('/users/import/jobs', { token, headers: { 'Idempotency-Key': approvalId }, body: { rows, approvalId, confirmed: true } })
  if (!data?.importId || !data.status) throw new Error('The import response was incomplete. Retry the same confirmation.')
  return data
}
export async function requestStaffImports(token) {
  const data = await requestJson('/users/import/jobs', { token, method: 'GET' })
  if (!Array.isArray(data?.imports)) throw new Error('Import history could not be loaded.')
  return data.imports
}
export async function requestStaffImport(token, importId) {
  const data = await requestJson(`/users/import/jobs/${encodeURIComponent(importId)}`, { token, method: 'GET' })
  if (!data?.importId || !data.status) throw new Error('Import progress could not be loaded.')
  return data
}
export async function requestStaffImportResults(token, importId) {
  const data = await requestJson(`/users/import/jobs/${encodeURIComponent(importId)}/results`, { token, method: 'GET' })
  if (!Array.isArray(data?.accounts) || !Array.isArray(data?.failures)) throw new Error('Import results could not be loaded. Try again.')
  return data
}
export async function resumeStaffImport(token, importId) {
  return requestJson(`/users/import/jobs/${encodeURIComponent(importId)}/resume`, { token })
}

export async function previewProgramImport(token, rows) {
  const data = await requestJson('/programs/import/preview', { token, body: { rows } })
  if (!Array.isArray(data?.rows) || typeof data.invalidCount !== 'number') throw new Error('The server returned an unexpected import review.')
  return data
}

export async function startProgramImport(token, rows, approvalId) {
  const data = await requestJson('/programs/import/jobs', { token, headers: { 'Idempotency-Key': approvalId }, body: { rows, approvalId, confirmed: true } })
  if (!data?.importId || !data.status) throw new Error('The import response was incomplete. Retry the same confirmation.')
  return data
}
export async function requestProgramImports(token) {
  const data = await requestJson('/programs/import/jobs', { token, method: 'GET' })
  if (!Array.isArray(data?.imports)) throw new Error('Import history could not be loaded.')
  return data.imports
}
export async function requestProgramImport(token, importId) {
  const data = await requestJson(`/programs/import/jobs/${encodeURIComponent(importId)}`, { token, method: 'GET' })
  if (!data?.importId || !data.status) throw new Error('Import progress could not be loaded.')
  return data
}
export async function requestProgramImportResults(token, importId) {
  const data = await requestJson(`/programs/import/jobs/${encodeURIComponent(importId)}/results`, { token, method: 'GET' })
  if (!Array.isArray(data?.programs) || !Array.isArray(data?.failures)) throw new Error('Import results could not be loaded. Try again.')
  return data
}
export async function resumeProgramImport(token, importId) {
  return requestJson(`/programs/import/jobs/${encodeURIComponent(importId)}/resume`, { token })
}

export async function previewBeneficiaryImport(token, rows) {
  const data = await requestJson('/beneficiaries/import/preview', { token, body: { rows } })
  if (!Array.isArray(data?.rows) || typeof data.invalidCount !== 'number') throw new Error('The server returned an unexpected import review.')
  return data
}

export async function startBeneficiaryImport(token, rows, approvalId) {
  const data = await requestJson('/beneficiaries/import/jobs', { token, headers: { 'Idempotency-Key': approvalId }, body: { rows, approvalId, confirmed: true } })
  if (!data?.importId || !data.status) throw new Error('The import response was incomplete. Retry the same confirmation.')
  return data
}
export async function requestBeneficiaryImports(token) {
  const data = await requestJson('/beneficiaries/import/jobs', { token, method: 'GET' })
  if (!Array.isArray(data?.imports)) throw new Error('Import history could not be loaded.')
  return data.imports
}
export async function requestBeneficiaryImport(token, importId) {
  const data = await requestJson(`/beneficiaries/import/jobs/${encodeURIComponent(importId)}`, { token, method: 'GET' })
  if (!data?.importId || !data.status) throw new Error('Import progress could not be loaded.')
  return data
}
export async function requestBeneficiaryImportResults(token, importId) {
  const data = await requestJson(`/beneficiaries/import/jobs/${encodeURIComponent(importId)}/results`, { token, method: 'GET' })
  if (!Array.isArray(data?.beneficiaries) || !Array.isArray(data?.failures)) throw new Error('Import results could not be loaded. Try again.')
  return data
}
export async function resumeBeneficiaryImport(token, importId) {
  return requestJson(`/beneficiaries/import/jobs/${encodeURIComponent(importId)}/resume`, { token })
}

export async function removeStaffUser(token, userId, confirmation) {
  const data = await requestJson(`/users/${userId}`, { token, method: 'DELETE', body: { confirmation } })
  if (!data?.user || !['ARCHIVE', 'DELETE'].includes(data.removalMode)) throw new Error('The server returned an unexpected staff-account removal response.')
  return data
}

export async function restoreStaffUser(token, userId) {
  const data = await requestJson(`/users/${userId}/restore`, { token })
  if (!data?.user || data.user.archivedAt) throw new Error('The server returned an unexpected staff-account restore response.')
  return data.user
}

export function buildStaffAccountPayload(form, existingUser = null) {
  const role = existingUser?.role ?? form.role
  const normalized = {
    fullName: form.fullName.trim(),
    email: form.email.trim().toLowerCase(),
    contactNumber: form.contactNumber.trim() || null,
    username: ['DSWD_STAFF', ...OFFICE_STAFF_ROLES].includes(role) ? null : form.username.trim().toLowerCase(),
    barangayId: role === 'BARANGAY_FACILITATOR' ? form.barangayId : null,
  }
  if (!existingUser) {
    return {
      ...normalized,
      role,
      contactNumber: normalized.contactNumber ?? undefined,
      username: normalized.username ?? undefined,
      barangayId: normalized.barangayId ?? undefined,
    }
  }

  return Object.fromEntries(Object.entries(normalized).filter(([field, value]) => {
    const current = existingUser[field] ?? null
    return value !== current
  }))
}

export async function resetStaffTotp(token, userId, verification) {
  const data = await requestJson(`/users/${userId}/totp/reset`, { token, body: verification })

  if (!data?.user || data.user.totpEnabled !== false) {
    throw new Error('The server returned an unexpected authenticator-reset response.')
  }

  return data
}

export async function requestDashboardOverview(token, filters = {}) {
  const data = await requestJson(`/dashboard/overview${queryString(filters)}`, { token, method: 'GET' })

  if (!data?.overview) {
    throw new Error('The server returned an unexpected dashboard response.')
  }

  return data.overview
}

export async function requestStaffLogout(token) {
  return requestJson('/auth/logout', { token })
}

export async function requestOwnAccount(token) {
  const data = await requestJson('/auth/account', { token, method: 'GET' })
  if (!data?.user || !data?.security) throw new Error('The server returned an unexpected account response.')
  return data
}

export async function updateOwnProfile(token, profile) {
  const data = await requestJson('/auth/account', { token, method: 'PATCH', body: profile })
  if (!data?.user) throw new Error('The server returned an unexpected profile response.')
  return data.user
}

export async function changeOwnPassword(token, credentials) {
  const data = await requestJson('/auth/account/password', { token, body: credentials })
  if (typeof data?.revokedSessionCount !== 'number') throw new Error('The server returned an unexpected password response.')
  return data
}

export async function regenerateOwnRecoveryCodes(token, credentials) {
  const data = await requestJson('/auth/account/recovery-codes', { token, body: credentials })
  if (!Array.isArray(data?.recoveryCodes)) throw new Error('The server returned an unexpected recovery-code response.')
  return data.recoveryCodes
}

export async function startOwnTotpReplacement(token, credentials) {
  const data = await requestJson('/auth/account/totp-replacement', { token, body: credentials })
  if (!data?.secret || !data?.otpauthUri || !data?.replacementToken) throw new Error('The server returned an unexpected authenticator response.')
  return data
}

export async function confirmOwnTotpReplacement(token, replacementToken, code) {
  const data = await requestJson('/auth/account/totp-replacement/confirm', {
    token,
    body: { replacementToken, code },
  })
  if (!data?.user || !Array.isArray(data?.recoveryCodes)) throw new Error('The server returned an unexpected authenticator response.')
  return data
}

export async function revokeOwnOtherSessions(token) {
  const data = await requestJson('/auth/account/sessions/revoke-others', { token })
  if (typeof data?.revokedSessionCount !== 'number') throw new Error('The server returned an unexpected session response.')
  return data
}

export async function requestOpenDistributions(token) {
  return requestAllDistributions(token, { status: 'OPEN' })
}

export async function requestDistributionList(token, filters = {}) {
  const data = await requestJson(`/distributions${queryString(filters)}`, { token, method: 'GET' })

  if (!Array.isArray(data?.distributions) || !data?.pagination) {
    throw new Error('The server returned an unexpected distribution-list response.')
  }

  return data
}

export async function requestAllDistributions(token, filters = {}) {
  const distributions = []
  const seen = new Set()
  for (let page = 1; ; page += 1) {
    const data = await requestDistributionList(token, { page, pageSize: 100, ...filters })
    if (!Number.isInteger(data.pagination.totalPages) || data.pagination.totalPages < 0) throw new Error('The event list could not be loaded completely. Refresh events and try again.')
    for (const item of data.distributions) {
      if (!item.distributionId || seen.has(item.distributionId)) throw new Error('Events changed while loading. Refresh events and try again.')
      seen.add(item.distributionId)
      distributions.push(item)
    }
    if (page >= data.pagination.totalPages) return distributions
    if (!data.distributions.length) throw new Error('The event list is incomplete. Refresh events and try again.')
  }
}

export async function requestDistributionQueue(token, distributionId, { page = 1, search = '', status = '' } = {}) {
  const query = new URLSearchParams({ page: String(page), pageSize: '20' })
  if (search) query.set('search', search)
  if (status) query.set('status', status)
  const data = await requestJson(`/distributions/${distributionId}/schedules?${query}`, { token, method: 'GET' })

  if (!Array.isArray(data?.schedules) || !data?.summary || !data?.pagination) {
    throw new Error('The server returned an unexpected distribution-queue response.')
  }

  return data
}

export async function previewDistributionQrClaim(token, distributionId, qrToken) {
  const data = await requestJson(`/distributions/${distributionId}/claims/preview-qr`, {
    token,
    body: { token: qrToken, deviceInfo: 'GarantiyAid Web Portal' },
  })

  if (!data?.beneficiary || !data?.schedule || typeof data.checksInBeneficiary !== 'boolean') {
    throw new Error('The server returned an unexpected QR preview response.')
  }

  return data
}

export async function verifyDistributionQrClaim(token, distributionId, qrToken, idempotencyKey) {
  const data = await requestJson(`/distributions/${distributionId}/claims/verify-qr`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: { token: qrToken, deviceInfo: 'GarantiyAid Web Portal' },
  })

  if (!data?.claim || typeof data.verificationComplete !== 'boolean') {
    throw new Error('The server returned an unexpected QR verification response.')
  }

  return data
}

export async function requestDistributionDashboard(token, distributionId) {
  const data = await requestJson(`/dashboard/distributions/${distributionId}`, { token, method: 'GET' })

  if (!data?.summary?.fundUtilization || !data.summary.distribution) {
    throw new Error('The server returned an unexpected distribution-dashboard response.')
  }

  return data.summary
}

export async function requestDistributionTransactions(token, distributionId, filters = {}) {
  const data = await requestJson(`/distributions/${distributionId}/transactions${queryString(filters)}`, { token, method: 'GET' })

  if (!Array.isArray(data?.transactions) || !data?.summary || !data?.pagination) {
    throw new Error('The server returned an unexpected transaction-list response.')
  }

  return data
}

export async function requestCreditableClaims(token, distributionId, filters = {}) {
  const data = await requestJson(`/distributions/${distributionId}/creditable-claims${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.claims) || !data?.summary || !data?.pagination) throw new Error('The server returned an unexpected creditable-claim response.')
  return data
}

export async function requestDistributionClaims(token, distributionId, filters = {}) {
  const data = await requestJson(`/distributions/${distributionId}/claims${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.claims) || !data?.summary || !data?.pagination) throw new Error('The server returned an unexpected claim-list response.')
  return data
}

export async function requestDistributionClaim(token, distributionId, claimId) {
  const data = await requestJson(`/distributions/${encodeURIComponent(distributionId)}/claims/${encodeURIComponent(claimId)}`, { token, method: 'GET' })
  if (data?.claim?.claimId !== claimId || !data.claim.beneficiary) throw new Error('The server returned an unexpected claim record.')
  return data.claim
}

export async function markPhysicalClaimReleased(token, distributionId, claimId, evidence, idempotencyKey = crypto.randomUUID()) {
  const data = await requestJson(`/distributions/${distributionId}/claims/${claimId}/release`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: evidence,
  })
  if (!data?.claim || !data?.release || !data?.lifecycle) throw new Error('The server returned an unexpected physical-release response.')
  return data
}

export async function issueClaimReceipt(token, distributionId, claimId) {
  const data = await requestJson(`/distributions/${distributionId}/claims/${claimId}/receipt`, { token, body: {} })
  if (!data?.receipt?.receiptNo || !data.receipt.evidenceHash) throw new Error('The server returned an unexpected claim-receipt response.')
  return data
}

export async function recordClaimReceiptPrint(token, distributionId, claimId) {
  const data = await requestJson(`/distributions/${distributionId}/claims/${claimId}/receipt/print-events`, { token, body: {} })
  if (!data?.receipt?.receiptNo) throw new Error('The server returned an unexpected claim-receipt response.')
  return data.receipt
}

export async function createClaimDispute(token, distributionId, claimId, dispute) {
  const data = await requestJson(`/distributions/${distributionId}/claims/${claimId}/disputes`, { token, body: dispute })
  if (!data?.dispute?.referenceNo) throw new Error('The server returned an unexpected claim-dispute response.')
  return data.dispute
}

export async function requestClaimDisputes(token, distributionId, filters = {}) {
  const data = await requestJson(`/distributions/${distributionId}/claim-disputes${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.disputes) || !data?.summary || !data?.pagination) throw new Error('The server returned an unexpected claim-dispute list.')
  return data
}

export async function reviewClaimDispute(token, distributionId, disputeId, review) {
  const data = await requestJson(`/distributions/${distributionId}/claim-disputes/${disputeId}/review`, { token, body: review })
  if (!data?.dispute?.referenceNo) throw new Error('The server returned an unexpected claim-dispute response.')
  return data.dispute
}

export async function requestClaimDispute(token, distributionId, disputeId) {
  const data = await requestClaimDisputes(token, distributionId, { search: disputeId, page: 1, pageSize: 20 })
  const dispute = data.disputes.find((item) => item.disputeId === disputeId)
  if (!dispute) throw new Error('This case was not found in the selected event. Return to the case list and refresh records.')
  return dispute
}

export async function creditVerifiedClaim(token, distributionId, claimId, description = '', idempotencyKey = crypto.randomUUID()) {
  const data = await requestJson(`/distributions/${distributionId}/claims/${claimId}/credit`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: { ...(description.trim() ? { description: description.trim() } : {}) },
  })
  if (!data?.transaction || !data?.wallet || !data?.lifecycle) throw new Error('The assistance credit response could not be read.')
  return data
}

export async function requestDistributionReconciliation(token, distributionId) {
  const data = await requestJson(`/distributions/${distributionId}/reconciliation`, { token, method: 'GET' })
  if (!data?.reconciliation || !data?.simulation) throw new Error('The server returned an unexpected reconciliation response.')
  return data
}

export function requestSimulatedPayouts(token, filters) {
  return requestJson(`/wallets/payouts${queryString(filters)}`, { token, method: 'GET' })
}

export async function cancelLegacyPayout(token, claimId, reason) {
  const data = await requestJson(`/wallets/payouts/${encodeURIComponent(claimId)}/cancel`, { token, body: { reason } })
  return data.payout
}

export async function requestWalletByBeneficiary(token, beneficiaryId) {
  const data = await requestJson(`/wallets/beneficiaries/${encodeURIComponent(beneficiaryId.trim())}`, { token, method: 'GET' })
  if (!data?.beneficiary || !Object.hasOwn(data, 'wallet') || !data?.simulation) throw new Error('The assistance ledger response could not be read.')
  return data
}

export async function createSimulatedWallet(token, beneficiaryId) {
  const data = await requestJson('/wallets', { token, body: { beneficiaryId } })
  if (!data?.wallet || typeof data.created !== 'boolean' || !data?.simulation) throw new Error('The assistance ledger response could not be read.')
  return data
}

export async function requestWalletTransactions(token, walletId, filters = {}) {
  const data = await requestJson(`/wallets/${walletId}/transactions${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.transactions) || !data?.pagination || !data?.simulation) throw new Error('The server returned an unexpected wallet-history response.')
  return data
}

export async function createSimulatedTransfer(token, walletId, transfer, idempotencyKey = crypto.randomUUID()) {
  const data = await requestJson(`/wallets/${walletId}/transfers`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: transfer,
  })
  if (!data?.sourceTransaction || !data?.recipientTransaction || !data?.sourceWallet || !data?.recipientWallet || !data?.simulation) throw new Error('The server returned an unexpected simulated-transfer response.')
  return data
}

export async function requestTransactionReceipt(token, walletId, transactionId) {
  const data = await requestJson(`/wallets/${walletId}/transactions/${transactionId}/receipt`, { token, method: 'GET' })
  if (!data?.receiptVersion || !data?.transaction || !data?.simulation) throw new Error('The server returned an unexpected receipt response.')
  return data
}

export async function reverseBenefitCredit(token, walletId, transactionId, reason, idempotencyKey = crypto.randomUUID()) {
  const data = await requestJson(`/wallets/${walletId}/transactions/${transactionId}/reverse`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: { reason: reason.trim() },
  })
  if (!data?.originalTransaction || !data?.reversalTransaction || !data?.wallet || !data?.lifecycle) throw new Error('The server returned an unexpected reversal response.')
  return data
}

const distributionReportPaths = Object.freeze({
  SUMMARY: 'summary',
  CLAIMS: 'claims',
  SCHEDULES: 'schedules',
  ANOMALIES: 'anomalies',
})

export async function requestDistributionReport(token, distributionId, reportType, filters = {}) {
  const reportPath = distributionReportPaths[reportType]
  if (!reportPath) throw new Error('Select a valid report type.')
  const data = await requestJson(`/reports/distributions/${distributionId}/${reportPath}${queryString(filters)}`, { token, method: 'GET' })

  if (!data?.report) throw new Error('The server returned an unexpected report response.')
  return data.report
}

export async function requestFundUtilizationReport(token, filters = {}) {
  const data = await requestJson(`/reports/fund-utilization${queryString(filters)}`, { token, method: 'GET' })

  if (!data?.report?.data?.distributions || !data.report.data.pagination) {
    throw new Error('The server returned an unexpected fund-utilization report.')
  }
  return data.report
}

export async function requestAuditLogs(token, filters = {}) {
  const data = await requestJson(`/audit-logs${queryString(filters)}`, { token, method: 'GET' })

  if (!Array.isArray(data?.auditLogs) || !data?.pagination) {
    throw new Error('The server returned an unexpected audit-log response.')
  }
  return data
}

export async function recordAuditFlagReview(token, auditId, outcome, notes) {
  const data = await requestJson(`/audit-logs/${encodeURIComponent(auditId)}/review`, { token, body: { outcome, notes } })
  if (data?.review?.recordId !== auditId) throw new Error('The server did not confirm the review. Refresh the flag before retrying.')
  return data.review
}

export async function requestReportSnapshot(token, scope, { explain = false } = {}) {
  const coverage = Object.fromEntries(Object.entries(scope).filter(([, value]) => value !== '' && value != null))
  const data = await requestJson(explain ? '/reports/explain' : `/reports/snapshot${queryString(coverage)}`, {
    token, method: explain ? 'POST' : 'GET', ...(explain ? { body: coverage } : {}),
  })
  if (!data?.report?.snapshotComplete || !data.report.data) throw new Error('The complete report was not returned. Generate it again.')
  return data.report
}

export async function requestProgramBeneficiaryReport(token, programId) {
  const data = await requestJson(`/reports/programs/${encodeURIComponent(programId)}/beneficiaries`, { token, method: 'GET' })
  const report = data?.report
  if (report?.program?.programId !== programId || !Array.isArray(report.beneficiaries) || report.total !== report.beneficiaries.length || !report.generatedAt) {
    throw new Error('The complete beneficiary list could not be loaded. Please try again.')
  }
  return report
}

export async function requestAuditExport(token, filters) {
  const data = await requestJson(`/audit-logs/export${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.auditLogs) || data.auditLogs.length !== data.total || !data.generatedAt) throw new Error('The complete audit export was not returned. Try again.')
  return data
}

export async function requestBeneficiaryList(token, filters = {}) {
  const data = await requestJson(`/beneficiaries${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.beneficiaries) || !data?.pagination) {
    throw new Error('The server returned an unexpected beneficiary-list response.')
  }
  return data
}

export async function requestBeneficiary(token, beneficiaryId) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}`, { token, method: 'GET' })
  if (!data?.beneficiary) throw new Error('The server returned an unexpected beneficiary response.')
  return data.beneficiary
}

export async function requestMobileAccounts(token, filters = {}) {
  const data = await requestJson(`/mobile-account-requests${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.accounts) || !data?.pagination) throw new Error('The server returned an unexpected mobile-account response.')
  return data
}

export async function requestMobileRequestCount(token) {
  return (await requestMobileRequestSummary(token)).pendingCount
}

export async function requestMobileRequestSummary(token) {
  const data = await requestJson('/mobile-account-requests/summary', { token, method: 'GET' })
  if (!Number.isInteger(data?.pendingCount)) throw new Error('Unable to load the mobile request count.')
  return data
}

const profileChangesPath = '/mobile-account-requests/profile-changes'

export function requestProfileChanges(token, filters) {
  return requestJson(`${profileChangesPath}${queryString(filters)}`, { token, method: 'GET' })
}

export async function requestProfileChange(token, id) {
  const data = await requestJson(`${profileChangesPath}/${encodeURIComponent(id)}`, { token, method: 'GET' })
  return data.intake
}

export function decideProfileChange(token, id, body) {
  return requestJson(`${profileChangesPath}/${encodeURIComponent(id)}/decision`, { token, body })
}

export async function requestMobileAccount(token, id) {
  const data = await requestJson(`/mobile-account-requests/${encodeURIComponent(id)}`, { token, method: 'GET' })
  if (!data?.account) throw new Error('Unable to load the mobile account request.')
  return data.account
}

export async function requestMobileBurialIntakes(token, filters) {
  const data = await requestJson(`/mobile-account-requests/intakes${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.intakes) || !data.pagination) throw new Error('Unable to load mobile burial requests.')
  return data
}

export async function requestMobileIntake(token, id) {
  const data = await requestJson(`/mobile-account-requests/intakes/${encodeURIComponent(id)}`, { token, method: 'GET' })
  if (!data?.intake) throw new Error('Unable to load the submitted evidence.')
  return data.intake
}

export function checkMobileIntakeFace(token, id, body) {
  return requestJson(`/mobile-account-requests/intakes/${encodeURIComponent(id)}/face-check`, { token, body })
}

export function reviewMobileBurialIntake(token, id, body) {
  return requestJson(`/mobile-account-requests/intakes/${encodeURIComponent(id)}/burial-review`, { token, body })
}

export function downloadMobileIntakeEvidence(token, intakeId, fileId, { signal } = {}) {
  const path = `/mobile-account-requests/intakes/${encodeURIComponent(intakeId)}/${fileId ? `documents/${encodeURIComponent(fileId)}` : 'selfie'}`
  return downloadStaffFile(token, path, signal)
}

export function reviewMobileIdentity(token, accountId, body) {
  return requestJson(`/mobile-account-requests/${encodeURIComponent(accountId)}/identity`, { token, body })
}

export async function reviewMobileAccount(token, accountId, decision) {
  const data = await requestJson(`/mobile-account-requests/${encodeURIComponent(accountId)}/decision`, { token, body: decision })
  if (!data?.account) throw new Error('The server returned an unexpected mobile-account review response.')
  return data.contactMismatch ? { ...data.account, contactMismatch: data.contactMismatch } : data.account
}

export async function deleteMobileAccount(token, accountId, revision, reason) {
  const data = await requestJson(`/mobile-account-requests/${encodeURIComponent(accountId)}/delete`, { token, body: { revision, reason } })
  if (data?.deleted !== true) throw new Error('The server returned an unexpected mobile-account deletion response.')
}

export async function createBeneficiary(token, beneficiary) {
  const data = await requestJson('/beneficiaries', { token, body: beneficiary })
  if (!data?.beneficiary) throw new Error('The server returned an unexpected beneficiary response.')
  return data.beneficiary
}

export async function updateBeneficiary(token, beneficiaryId, beneficiary) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}`, { token, method: 'PATCH', body: beneficiary })
  if (!data?.beneficiary) throw new Error('The server returned an unexpected beneficiary response.')
  return data.beneficiary
}

export async function requestBeneficiaryDeletionPreview(token, beneficiaryId, signal) {
  const data = await requestJson(`/beneficiaries/${encodeURIComponent(beneficiaryId)}/permanent-deletion`, { token, method: 'GET', signal })
  if (!data?.preview?.snapshot) throw new Error('Unable to review this beneficiary for permanent deletion.')
  return data.preview
}

export async function permanentlyDeleteBeneficiary(token, beneficiaryId, body) {
  const data = await requestJson(`/beneficiaries/${encodeURIComponent(beneficiaryId)}`, { token, method: 'DELETE', body })
  if (data?.deleted !== true) throw new Error('The server did not confirm the permanent deletion.')
}

export async function archiveBeneficiary(token, beneficiaryId, reason) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/archive`, { token, body: { reason } })
  if (!data?.beneficiary) throw new Error('The server returned an unexpected beneficiary response.')
  return data.beneficiary
}

export async function restoreBeneficiary(token, beneficiaryId, reason) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/restore`, { token, body: { reason } })
  if (!data?.beneficiary) throw new Error('The server returned an unexpected beneficiary response.')
  return data.beneficiary
}

export async function recordBiometricConsent(token, beneficiaryId, consent) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/biometric-consents`, { token, body: consent })
  if (!data?.consent) throw new Error('The server returned an unexpected biometric-consent response.')
  return data
}

export async function requestBiometricConsents(token, beneficiaryId, filters = {}) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/biometric-consents${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.consents) || !data?.pagination) throw new Error('The server returned an unexpected biometric-consent response.')
  return data
}

export async function revokeBiometricConsent(token, beneficiaryId, consentId) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/biometric-consents/${consentId}/revoke`, { token })
  if (!data?.consent) throw new Error('The server returned an unexpected biometric-consent response.')
  return data
}

export async function requestBiometricStatus(token, beneficiaryId) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/biometrics/status`, { token, method: 'GET' })
  if (!data?.biometricProfile || !data?.processing) throw new Error('The server returned an unexpected biometric-status response.')
  return data
}

export const requestMobileFaceReview = (token, beneficiaryId, signal) =>
  requestJson(`/beneficiaries/${encodeURIComponent(beneficiaryId)}/biometrics/mobile-face`, { token, method: 'GET', signal })

export const requestMobileFaceSetup = (token, beneficiaryId) =>
  requestJson(`/beneficiaries/${encodeURIComponent(beneficiaryId)}/biometrics/mobile-face/reminder`, { token, method: 'POST' })

export const verifyBurialLetter = (reference, code, signal) =>
  requestJson(`/burial-referrals/verify${queryString({ reference, code })}`, { method: 'GET', signal })

function biometricCaptureForm(file, fields = {}) {
  const body = new FormData()
  body.set('faceCapture', file)
  Object.entries(fields).forEach(([key, value]) => {
    if (value !== '' && value !== undefined && value !== null) body.set(key, value)
  })
  return body
}

export async function saveBiometricEnrollment(token, beneficiaryId, file, consentId, reenroll = false) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/biometrics/${reenroll ? 're-enroll' : 'enroll'}`, {
    token,
    body: biometricCaptureForm(file, { consentId }),
  })
  if (!data?.biometricProfile || !data?.processing) throw new Error('The server returned an unexpected biometric-enrollment response.')
  return data
}

export async function requestBiometricDuplicateCases(token, filters = {}) {
  const data = await requestJson(`/biometric-duplicate-cases${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.cases) || !data?.summary || !data?.pagination) throw new Error('The server returned an unexpected duplicate-review response.')
  return data
}

export async function reviewBiometricDuplicateCase(token, duplicateCaseId, review) {
  const data = await requestJson(`/biometric-duplicate-cases/${duplicateCaseId}/review`, { token, body: review })
  if (!data?.duplicateCase) throw new Error('The server returned an unexpected duplicate-review response.')
  return data.duplicateCase
}

export async function deleteBiometricEnrollment(token, beneficiaryId) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/biometrics`, { token, method: 'DELETE' })
  if (data?.deleted !== true) throw new Error('The server returned an unexpected biometric-deletion response.')
  return data
}

export async function verifyBiometricClaim(token, distributionId, beneficiaryId, file, idempotencyKey = crypto.randomUUID()) {
  const data = await requestJson(`/distributions/${distributionId}/claims/verify-biometric`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: biometricCaptureForm(file, { beneficiaryId, deviceInfo: 'GarantiyAid Web Portal' }),
  })
  if (!data?.claim || typeof data.verificationComplete !== 'boolean') throw new Error('The server returned an unexpected biometric-verification response.')
  return data
}

export async function submitClaimSignature(token, distributionId, claimId, signature, idempotencyKey = crypto.randomUUID()) {
  const data = await requestJson(`/distributions/${distributionId}/claims/${claimId}/signature`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: { ...signature, deviceInfo: 'GarantiyAid Web Signature Pad' },
  })
  if (!data?.claim || !data?.signature || data.verificationComplete !== true) throw new Error('The server returned an unexpected signature-verification response.')
  return data
}

export async function verifyManualClaim(token, distributionId, evidence, idempotencyKey) {
  const data = await requestJson(`/distributions/${distributionId}/claims/verify-manual`, { token, headers: { 'Idempotency-Key': idempotencyKey }, body: evidence })
  if (!data?.claim || data.verificationComplete !== false || data.nextRequiredVerification !== 'SIGNATURE') throw new Error('The server returned an unexpected manual-review response.')
  return data
}

export async function requestBiometricAttempts(token, distributionId, filters = {}) {
  const data = await requestJson(`/distributions/${distributionId}/biometric-attempts${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.attempts) || !data?.pagination || !data?.privacy) throw new Error('The server returned an unexpected biometric-attempt response.')
  return data
}

export async function requestBiometricAttemptReview(token, distributionId, beneficiaryId, attemptId) {
  let firstPage
  let total
  for (let page = 1; ; page += 1) {
    const data = await requestBiometricAttempts(token, distributionId, { page, pageSize: 20, beneficiaryId })
    if (data.pagination.page !== page || !Number.isInteger(data.pagination.totalPages) || !Number.isInteger(data.pagination.total)) throw new Error('Attempt history could not be verified. Please try again.')
    if (total !== undefined && total !== data.pagination.total) throw new Error('New attempts were recorded during review. Please refresh the attempt.')
    total = data.pagination.total
    if (data.attempts.some((item) => item.beneficiaryId !== beneficiaryId || item.distributionId !== distributionId)) throw new Error('The server returned an unrelated attempt record.')
    if (page === 1) firstPage = data
    const attempt = data.attempts.find((item) => item.attemptId === attemptId)
    if (attempt) return { attempt, history: firstPage }
    if (page >= data.pagination.totalPages || !data.attempts.length) break
  }
  throw new Error('This attempt is not available for the selected beneficiary and event. Return to attempt history and select it again.')
}

export async function requestBarangays(token) {
  return requestBarangayList(token, { activeOnly: true })
}

export async function requestBarangayList(token, filters = {}) {
  const data = await requestJson(`/barangays${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.barangays)) throw new Error('The server returned an unexpected barangay-list response.')
  return data.barangays
}

export async function createBarangay(token, barangay) {
  const data = await requestJson('/barangays', { token, body: barangay })
  if (!data?.barangay) throw new Error('The server returned an unexpected barangay response.')
  return data.barangay
}

export async function previewBarangayImport(token, rows) {
  const data = await requestJson('/barangays/import/preview', { token, body: { rows } })
  if (!Array.isArray(data?.rows) || typeof data.invalidCount !== 'number') throw new Error('The server returned an unexpected barangay import review.')
  return data
}

export async function confirmBarangayImport(token, rows, approvalId) {
  const data = await requestJson('/barangays/import/confirm', { token, headers: { 'Idempotency-Key': approvalId }, body: { rows, approvalId, confirmed: true } })
  if (!Array.isArray(data?.barangays) || !data.importId || data.createdCount !== data.barangays.length) throw new Error('The import response was incomplete. Retry the same confirmation to retrieve its result.')
  return data
}

export async function updateBarangay(token, barangayId, barangay) {
  const data = await requestJson(`/barangays/${barangayId}`, { token, method: 'PATCH', body: barangay })
  if (!data?.barangay) throw new Error('The server returned an unexpected barangay response.')
  return data.barangay
}

export async function requestBurialReferrals(token, filters = {}) {
  const data = await requestJson(`/burial-referrals${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.referrals) || !data?.pagination) throw new Error('Unable to load burial referrals.')
  return data
}

export async function requestBurialOfficeOptions(token) {
  const data = await requestJson('/burial-referrals/office-options', { token, method: 'GET' })
  if (!Array.isArray(data?.offices) || !Array.isArray(data?.locations)) throw new Error('Unable to load saved offices and locations.')
  return data
}

export async function requestBurialReferral(token, id) {
  const data = await requestJson(`/burial-referrals/${encodeURIComponent(id)}`, { token, method: 'GET' })
  if (!data?.referral) throw new Error('Unable to load the burial referral.')
  return data.referral
}

export async function saveBurialReferral(token, id, body, key, action = false) {
  const data = await requestJson(`/burial-referrals${id ? `/${encodeURIComponent(id)}${action ? '/actions' : ''}` : ''}`, {
    token, method: id && !action ? 'PATCH' : 'POST', body, headers: { 'Idempotency-Key': key },
  })
  if (!data?.referral) throw new Error('The save response was incomplete. Retry the same request or refresh the record.')
  return data.referral
}

export async function requestBeneficiaryDocuments(token, beneficiaryId) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/documents`, { token, method: 'GET' })
  if (!Array.isArray(data?.documents)) throw new Error('The server returned an unexpected document-list response.')
  return data.documents
}

function documentForm(documentType, file, documentName) {
  const body = new FormData()
  body.set('documentType', documentType)
  body.set('file', file)
  if (documentType === 'OTHER' && documentName?.trim()) body.set('documentName', documentName.trim())
  return body
}

export async function uploadBeneficiaryDocument(token, beneficiaryId, documentType, file, documentName) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/documents`, {
    token,
    body: documentForm(documentType, file, documentName),
  })
  if (!data?.document) throw new Error('The server returned an unexpected document response.')
  return data.document
}

export async function replaceBeneficiaryDocument(token, beneficiaryId, documentId, documentType, file, documentName) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/documents/${documentId}/replacement`, {
    token,
    body: documentForm(documentType, file, documentName),
  })
  if (!data?.document) throw new Error('The server returned an unexpected document response.')
  return data.document
}

export async function reviewBeneficiaryDocument(token, beneficiaryId, documentId, review) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/documents/${documentId}/review`, { token, body: review })
  if (!data?.document) throw new Error('The server returned an unexpected document response.')
  return data.document
}

export async function reviewEnrollmentEvidence(token, enrollmentId, documentId, review) {
  const data = await requestJson(`/enrollments/${encodeURIComponent(enrollmentId)}/documents/${encodeURIComponent(documentId)}/review`, { token, body: review })
  if (!data?.document) throw new Error('The server did not confirm the evidence review.')
  return data.document
}

export function downloadEnrollmentEvidence(token, enrollmentId, documentId, { signal } = {}) {
  return downloadStaffFile(token, `/enrollments/${encodeURIComponent(enrollmentId)}/documents/${encodeURIComponent(documentId)}/download`, signal)
}

export async function removeBeneficiaryDocument(token, beneficiaryId, documentId) {
  const data = await requestJson(`/beneficiaries/${beneficiaryId}/documents/${documentId}`, { token, method: 'DELETE' })
  if (!data?.removed || data.documentId !== documentId) throw new Error('The removal response was incomplete. Refresh the document list before trying again.')
  return data
}

async function downloadStaffFile(token, path, signal) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: { Authorization: `Bearer ${currentStaffToken(token)}` },
    cache: 'no-store',
    ...(signal ? { signal } : {}),
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    const error = new Error(payload?.error?.message ?? 'Unable to download the beneficiary document.')
    error.status = response.status
    error.code = payload?.error?.code
    throw error
  }
  return response.blob()
}

export function downloadBeneficiaryDocument(token, beneficiaryId, documentId, { signal } = {}) {
  return downloadStaffFile(token, `/beneficiaries/${beneficiaryId}/documents/${documentId}/download`, signal)
}

export async function requestPrograms(token, filters = {}) {
  const data = await requestJson(`/programs${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.programs) || !data?.pagination) {
    throw new Error('The server returned an unexpected program-list response.')
  }
  return data
}

export async function requestProgram(token, programId) {
  const data = await requestJson(`/programs/${programId}`, { token, method: 'GET' })
  if (!data?.program) throw new Error('The server returned an unexpected program response.')
  return data.program
}

export function recordProgramFunding(token, programId, body) {
  return requestJson(`/programs/${programId}/funding`, { token, body })
}

export function changeProgramIntake(token, programId, body) {
  return requestJson(`/programs/${programId}/intake`, { token, method: 'PATCH', body })
}

export function archiveProgram(token, programId, reason) {
  return requestJson(`/programs/${programId}/archive`, { token, body: { reason } })
}

export function restoreProgram(token, programId, reason) {
  return requestJson(`/programs/${programId}/restore`, { token, body: { reason } })
}

export async function requestProgramEligibilityPreview(token, programId, filters) {
  const data = await requestJson(`/programs/${programId}/eligibility-preview${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.candidates) || !data?.pagination || !data?.referenceDate) {
    throw new Error('The server returned an unexpected eligibility preview.')
  }
  return data
}

export async function createProgram(token, program) {
  const data = await requestJson('/programs', { token, body: program })
  if (!data?.program) throw new Error('The server returned an unexpected program response.')
  return data.program
}

export async function updateProgram(token, programId, program) {
  const data = await requestJson(`/programs/${programId}`, { token, method: 'PATCH', body: program })
  if (!data?.program) throw new Error('The server returned an unexpected program response.')
  return data.program
}

async function programAction(token, programId, action) {
  const data = await requestJson(`/programs/${programId}/${action}`, { token })
  if (!data?.program) throw new Error('The server returned an unexpected program response.')
  return data.program
}

export const activateProgram = (token, programId) => programAction(token, programId, 'activate')
export const closeProgram = (token, programId) => programAction(token, programId, 'close')
export const cancelProgram = (token, programId) => programAction(token, programId, 'cancel')

export function programCriterionExpectedValue(fieldName, operator, input) {
  if (fieldName === 'MANUAL_REVIEW') {
    if (operator !== 'REQUIRED') throw new Error('Manual review must use the Required condition.')
    return true
  }
  if (fieldName === 'DOCUMENT_TYPE') {
    if (operator !== 'REQUIRED' || !input.trim()) throw new Error('Select a required document type.')
    return input.trim().toUpperCase()
  }
  if (operator === 'REQUIRED') throw new Error('The selected data field does not support the Required condition.')
  const values = ['IN', 'NOT_IN'].includes(operator)
    ? input.split(',').map((value) => value.trim()).filter(Boolean)
    : [input.trim()]
  if (values.length === 0 || values[0] === '') throw new Error('Enter the expected criterion value.')
  const parsed = fieldName === 'AGE' ? values.map(Number) : values
  if (fieldName === 'AGE' && parsed.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error('Age criteria must use a valid non-negative number.')
  }
  return ['IN', 'NOT_IN'].includes(operator) ? parsed : parsed[0]
}

export async function createProgramCriterion(token, programId, criterion) {
  const data = await requestJson(`/programs/${programId}/criteria`, { token, body: criterion })
  if (!data?.criterion) throw new Error('The server returned an unexpected criterion response.')
  return data.criterion
}

export async function updateProgramCriterion(token, programId, criterionId, criterion) {
  const data = await requestJson(`/programs/${programId}/criteria/${criterionId}`, { token, method: 'PATCH', body: criterion })
  if (!data?.criterion) throw new Error('The server returned an unexpected criterion response.')
  return data.criterion
}

export async function deleteProgramCriterion(token, programId, criterionId) {
  return requestJson(`/programs/${programId}/criteria/${criterionId}`, { token, method: 'DELETE' })
}

export async function requestDistribution(token, distributionId) {
  const data = await requestJson(`/distributions/${distributionId}`, { token, method: 'GET' })
  if (!data?.distribution) throw new Error('The server returned an unexpected distribution response.')
  return data.distribution
}

export async function createDistribution(token, distribution) {
  const data = await requestJson('/distributions', { token, body: distribution })
  if (!data?.distribution) throw new Error('The server returned an unexpected distribution response.')
  return data.distribution
}

export async function previewAssistantDistribution(token, distribution) {
  const data = await requestJson('/distributions/assistant-preview', { token, body: distribution })
  if (data?.conflictFree !== true || data?.draftOnly !== true || !data?.checkedAt) {
    throw new Error('The server returned an unexpected distribution-draft preview.')
  }
  return data
}

export async function confirmAssistantDistribution(token, distribution, approvalId) {
  const data = await requestJson('/distributions/assistant-confirm', {
    token, headers: { 'Idempotency-Key': approvalId },
    body: { ...distribution, approvalId, confirmed: true },
  })
  if (!data?.distribution) throw new Error('The server returned an unexpected distribution confirmation. Retry the same confirmation to retrieve its result.')
  return data.distribution
}

export async function updateDistribution(token, distributionId, distribution) {
  const data = await requestJson(`/distributions/${distributionId}`, { token, method: 'PATCH', body: distribution })
  if (!data?.distribution) throw new Error('The server returned an unexpected distribution response.')
  return data.distribution
}

export async function cancelDistribution(token, distributionId) {
  const data = await requestJson(`/distributions/${distributionId}/cancel`, { token })
  if (!data?.distribution) throw new Error('The server returned an unexpected distribution response.')
  return data.distribution
}

export async function requestDistributionSlots(token, distributionId) {
  const data = await requestJson(`/distributions/${distributionId}/slots?page=1&pageSize=100`, { token, method: 'GET' })
  if (!Array.isArray(data?.slots) || !data?.summary) throw new Error('The server returned an unexpected slot-list response.')
  for (let page = 2; page <= (data.pagination?.totalPages ?? 1); page += 1) {
    const next = await requestJson(`/distributions/${distributionId}/slots?page=${page}&pageSize=100`, { token, method: 'GET' })
    if (!Array.isArray(next?.slots)) throw new Error('The remaining time slots could not be loaded. Refresh and try again.')
    data.slots.push(...next.slots)
  }
  return data
}

export async function generateDistributionSlots(token, distributionId, sessionsOrCapacity) {
  const body = Array.isArray(sessionsOrCapacity)
    ? { sessions: sessionsOrCapacity }
    : { capacity: sessionsOrCapacity }
  const data = await requestJson(`/distributions/${distributionId}/slots/generate`, { token, body })
  if (!Array.isArray(data?.slots) || !data?.summary) throw new Error('The server returned an unexpected slot-generation response.')
  return data
}

export async function updateDistributionSlotCapacity(token, distributionId, slotId, capacity) {
  const data = await requestJson(`/distributions/${distributionId}/slots/${slotId}`, {
    token, method: 'PATCH', body: { capacity },
  })
  if (!data?.slot) throw new Error('The server returned an unexpected slot response.')
  return data.slot
}

export async function requestEligibleDistributionEnrollments(token, distributionId) {
  const data = await requestJson(`/distributions/${distributionId}/eligible-enrollments?page=1&pageSize=100`, { token, method: 'GET' })
  if (!Array.isArray(data?.enrollments) || !data?.pagination || !data?.summary) throw new Error('The server returned an unexpected eligible-enrollment response.')
  return data
}

export async function requestDistributionAllocations(token, distributionId, filters = {}) {
  const data = await requestJson(`/distributions/${distributionId}/allocations${queryString({ page: 1, pageSize: 100, ...filters })}`, { token, method: 'GET' })
  if (!Array.isArray(data?.allocations) || !data?.summary) throw new Error('The server returned an unexpected allocation-list response.')
  return data
}

export async function createDistributionAllocations(token, distributionId, enrollmentIds, idempotencyKey = crypto.randomUUID()) {
  const data = await requestJson(`/distributions/${distributionId}/allocations`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: { enrollmentIds },
  })
  if (!Array.isArray(data?.allocations) || !data?.summary) throw new Error('The server returned an unexpected allocation response.')
  return data
}

export async function cancelDistributionAllocation(token, distributionId, allocationId, reason) {
  const data = await requestJson(`/distributions/${distributionId}/allocations/${allocationId}/cancel`, { token, body: { reason } })
  if (data?.allocation?.allocationStatus !== 'CANCELLED') throw new Error('The server did not confirm the cancellation. Refresh the event before retrying.')
  return data.allocation
}

export async function requestDistributionSchedules(token, distributionId, filters = {}) {
  const data = await requestJson(`/distributions/${distributionId}/schedules${queryString({ page: 1, pageSize: 100, ...filters })}`, { token, method: 'GET' })
  if (!Array.isArray(data?.schedules) || !data?.summary) throw new Error('The server returned an unexpected schedule-list response.')
  return data
}

export async function requestAllDistributionSchedules(token, distributionId) {
  const schedules = []
  const seen = new Set()
  let total
  for (let page = 1; ; page += 1) {
    const data = await requestDistributionSchedules(token, distributionId, { page, pageSize: 100 })
    const pagination = data.pagination
    if (!pagination || pagination.page !== page || !Number.isInteger(pagination.total) || pagination.total < 0 || !Number.isInteger(pagination.totalPages) || pagination.totalPages < 0) throw new Error('The complete schedule list could not be verified. Reload schedules and try again.')
    if (total !== undefined && pagination.total !== total) throw new Error('Assignments changed while loading. Reload schedules and try again.')
    total = pagination.total
    for (const schedule of data.schedules) {
      if (!schedule.scheduleId || !schedule.beneficiary?.beneficiaryId || seen.has(schedule.scheduleId)) throw new Error('Assignments changed while loading. Reload schedules and try again.')
      seen.add(schedule.scheduleId)
      schedules.push(schedule)
    }
    if (page >= pagination.totalPages) break
    if (!data.schedules.length) throw new Error('The schedule list is incomplete. Reload schedules and try again.')
  }
  if (schedules.length !== total) throw new Error('The schedule list is incomplete. Reload schedules and try again.')
  return schedules
}

export async function generateDistributionSchedules(token, distributionId, idempotencyKey = crypto.randomUUID()) {
  const data = await requestJson(`/distributions/${distributionId}/schedules/generate`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: {},
  })
  if (!Array.isArray(data?.schedules) || !data?.summary) throw new Error('The server returned an unexpected schedule-generation response.')
  return data
}

export async function rescheduleDistributionSchedule(token, distributionId, scheduleId, slotId) {
  const data = await requestJson(`/distributions/${distributionId}/schedules/${scheduleId}/reschedule`, {
    token,
    body: { slotId },
  })
  if (!data?.schedule) throw new Error('The server returned an unexpected schedule response.')
  return data.schedule
}

export async function cancelDistributionSchedule(token, distributionId, scheduleId) {
  const data = await requestJson(`/distributions/${distributionId}/schedules/${scheduleId}/cancel`, { token })
  if (!data?.schedule) throw new Error('The server returned an unexpected schedule response.')
  return data.schedule
}

export async function previewAiDistributionSchedule(token, distributionId) {
  const data = await requestJson(`/distributions/${distributionId}/schedules/ai-draft`, { token, body: {}, signal: AbortSignal.timeout(20_000) })
  if (!data?.draftId || !data.expiresAt || !Array.isArray(data.assignments) || !Array.isArray(data.allocations) || !Array.isArray(data.slots)) throw new Error('The server returned an incomplete AI draft. Generate a new draft.')
  return data
}

export async function confirmAiDistributionSchedule(token, distributionId, draftId, assignments, idempotencyKey) {
  const data = await requestJson(`/distributions/${distributionId}/schedules/ai-confirm`, {
    token, headers: { 'Idempotency-Key': idempotencyKey }, body: { draftId, assignments, confirmed: true },
  })
  if (!Number.isInteger(data?.generatedScheduleCount)) throw new Error('The save result could not be confirmed. Retry this same confirmation to retrieve the result.')
  return data
}

export async function reactivateDistributionSchedule(token, distributionId, scheduleId) {
  const data = await requestJson(`/distributions/${distributionId}/schedules/${scheduleId}/reactivate`, { token })
  if (!data?.schedule) throw new Error('The server returned an unexpected schedule response.')
  return data.schedule
}

export async function requestNotificationList(token, filters = {}) {
  const data = await requestJson(`/notifications${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.notifications) || !data?.pagination) throw new Error('The server returned an unexpected notification-list response.')
  return data
}

export async function requestStaffNotifications(token, pageSize = 8) {
  const data = await requestJson(`/staff-notifications${queryString({ pageSize })}`, { token, method: 'GET' })
  if (!Array.isArray(data?.notifications) || typeof data?.unreadCount !== 'number') {
    throw new Error('The server returned an unexpected staff-notification response.')
  }
  return data
}

export async function markStaffNotificationRead(token, notificationId) {
  const data = await requestJson(`/staff-notifications/${notificationId}/read`, { token, method: 'PATCH' })
  if (!data?.notification || typeof data?.unreadCount !== 'number') {
    throw new Error('The server returned an unexpected staff-notification response.')
  }
  return data
}

export async function markAllStaffNotificationsRead(token) {
  const data = await requestJson('/staff-notifications/read-all', { token })
  if (typeof data?.updatedCount !== 'number' || data?.unreadCount !== 0) {
    throw new Error('The server returned an unexpected staff-notification response.')
  }
  return data
}

export async function requestNotificationSummary(token, filters = {}) {
  const data = await requestJson(`/notifications/summary${queryString(filters)}`, { token, method: 'GET' })
  if (typeof data?.total !== 'number' || !data?.byStatus) throw new Error('The server returned an unexpected notification-summary response.')
  return data
}

export async function requestNotificationQueueHealth(token) {
  try {
    const data = await requestJson('/notifications/queue/health', { token, method: 'GET' })
    if (!data?.status) throw new Error('The server returned an unexpected notification-queue response.')
    return data
  } catch (error) {
    if (error.status === 503 && error.data?.status === 'unavailable') return error.data
    throw error
  }
}

export async function enqueueDistributionReminder(token, distributionId, sendAt, idempotencyKey = crypto.randomUUID()) {
  const data = await requestJson(`/distributions/${distributionId}/notifications/enqueue`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: { notificationType: 'DISTRIBUTION_REMINDER', ...(sendAt ? { sendAt } : {}) },
  })
  if (!Array.isArray(data?.notifications) || typeof data?.queuedCount !== 'number') throw new Error('The server returned an unexpected notification-enqueue response.')
  return data
}

export async function previewScheduleNotification(token, scheduleId, notificationType) {
  const data = await requestJson(`/schedules/${scheduleId}/notifications/preview`, {
    token,
    body: { notificationType },
  })
  if (!data?.message || data.scheduleId !== scheduleId || typeof data.recipientAvailable !== 'boolean' || !/^[a-f0-9]{64}$/.test(data.previewHash)) throw new Error('The server returned an unexpected schedule-message preview.')
  return data
}

export async function enqueueScheduleNotification(token, scheduleId, notificationType, previewHash, idempotencyKey = crypto.randomUUID()) {
  const data = await requestJson(`/schedules/${scheduleId}/notifications/enqueue`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: { notificationType, previewHash },
  })
  if (!Array.isArray(data?.notifications) || typeof data?.queuedCount !== 'number') throw new Error('The server returned an unexpected schedule-message response.')
  return data
}

export async function previewAssistantDistributionReminder(token, distributionId, reminder) {
  const data = await requestJson(`/distributions/${distributionId}/notifications/assistant-preview`, {
    token,
    body: reminder,
  })
  if (!Array.isArray(data?.recipients) || typeof data?.recipientCount !== 'number' || !data?.excluded || !/^[a-f0-9]{64}$/.test(data?.previewHash)) {
    throw new Error('The server returned an unexpected assistant reminder preview.')
  }
  return data
}

export async function enqueueAssistantDistributionReminder(token, distributionId, reminder, idempotencyKey = reminder.approvalId) {
  const data = await requestJson(`/distributions/${distributionId}/notifications/assistant-enqueue`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: reminder,
  })
  if (!Array.isArray(data?.notifications) || typeof data?.queuedCount !== 'number') {
    throw new Error('The server returned an unexpected assistant reminder response.')
  }
  return data
}

export async function recordStaffAssistantFeedback(token, feedback) {
  const data = await requestJson('/chatbot/staff-feedback', { token, body: feedback })
  if (data?.recorded !== true) throw new Error('The server returned an unexpected assistant-feedback response.')
  return data
}

export async function requestStaffAssistantMessage(token, message, { onText, onStatus, signal } = {}) {
  const response = await fetch(`${API_BASE_URL}/chatbot/staff-assistant/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${currentStaffToken(token)}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(message),
    signal: AbortSignal.any([AbortSignal.timeout(100_000), ...(signal ? [signal] : [])]),
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    const error = new Error(payload?.error?.message ?? 'The answer could not be loaded. Please try again.')
    error.status = response.status
    error.code = payload?.error?.code
    throw error
  }
  let data
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let pending = ''
    try {
      while (!data) {
        const { value, done } = await reader.read()
        if (done) throw new Error('The answer was interrupted. Please try again.')
        pending += decoder.decode(value, { stream: true })
        let newline
        while ((newline = pending.indexOf('\n')) !== -1) {
          const line = pending.slice(0, newline).trimEnd()
          pending = pending.slice(newline + 1)
          if (!line.startsWith('data: ')) continue
          const event = JSON.parse(line.slice(6))
          if (event.type === 'text' && typeof event.text === 'string' && event.text.length <= 2_000) onText?.(event.text)
          if (event.type === 'status') onStatus?.(event.status)
          if (event.type === 'error') throw new Error('The answer was interrupted. Please try again.')
          if (event.type === 'done') { data = event.data; break }
        }
        if (pending.length > 16_000) throw new Error('The server returned an invalid answer stream.')
      }
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  } else {
    data = (await response.json())?.data
  }
  if (!data?.messageText || typeof data.externalAiUsed !== 'boolean') throw new Error('The server returned an unexpected staff-assistant response.')
  return data
}

export async function createPublicChatbotSession(language = 'en') {
  const data = await requestJson('/chatbot/sessions', { body: { language } })
  if (!data?.session?.sessionId || !data?.sessionToken) throw new Error('The server returned an unexpected chatbot-session response.')
  return data
}

export async function submitPublicChatbotMessage(sessionId, sessionToken, messageText) {
  const data = await requestJson(`/chatbot/sessions/${sessionId}/messages`, {
    headers: { 'X-Chatbot-Session-Token': sessionToken },
    body: { messageText },
  })
  if (!data?.userMessage || !data?.botMessage || !data?.session) throw new Error('The server returned an unexpected chatbot response.')
  return data
}

export async function requestChatbotEscalations(token, filters = {}) {
  const data = await requestJson(`/chatbot/escalations${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.escalations) || !data?.pagination) throw new Error('The server returned an unexpected escalation list.')
  return data
}

export async function requestChatbotHistory(token, filters = {}) {
  const data = await requestJson(`/chatbot/history${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.conversations) || !data?.pagination) throw new Error('The server returned an unexpected conversation history.')
  return data
}

export const requestAssistantConversations = (token, offset = 0) => requestJson(`/chatbot/staff-assistant/conversations?offset=${offset}`, { token, method: 'GET' })
export const requestAssistantConversation = (token, id, offset = 0) => requestJson(`/chatbot/staff-assistant/conversations/${id}?offset=${offset}`, { token, method: 'GET' })
export const saveAssistantConversation = (token, id, body, create) => requestJson(`/chatbot/staff-assistant/conversations/${id}`, { token, method: create ? 'POST' : 'PATCH', body })
export const updateAssistantConversation = (token, id, action, revision) => requestJson(`/chatbot/staff-assistant/conversations/${id}/actions`, { token, body: { action, revision } })

export async function requestChatbotConversation(token, sessionId, history = false) {
  const data = await requestJson(`/chatbot/${history ? 'history' : 'escalations'}/${sessionId}`, { token, method: 'GET' })
  if (!data?.session || !Array.isArray(data?.messages)) throw new Error('The server returned an unexpected conversation.')
  return data
}

export async function replyToChatbotEscalation(token, sessionId, messageText) {
  const data = await requestJson(`/chatbot/escalations/${sessionId}/reply`, { token, body: { messageText } })
  if (!data?.session || !data?.message) throw new Error('The server returned an unexpected staff reply.')
  return data
}

export async function resolveChatbotEscalation(token, sessionId, resolutionCode) {
  const data = await requestJson(`/chatbot/escalations/${sessionId}/resolve`, { token, body: { resolutionCode } })
  if (!data?.session) throw new Error('The server returned an unexpected resolution.')
  return data
}

export async function referChatbotEscalation(token, sessionId, referral) {
  const data = await requestJson(`/chatbot/escalations/${sessionId}/refer`, { token, body: referral })
  if (!data?.session?.beneficiary) throw new Error('The server returned an unexpected referral.')
  return data
}

export async function retryNotification(token, notificationId, idempotencyKey = crypto.randomUUID()) {
  const data = await requestJson(`/notifications/${notificationId}/retry`, {
    token,
    headers: { 'Idempotency-Key': idempotencyKey },
    body: {},
  })
  if (!data?.notification) throw new Error('The server returned an unexpected notification-retry response.')
  return data
}

export async function openDistribution(token, distributionId) {
  const data = await requestJson(`/distributions/${distributionId}/open`, { token })
  if (!data?.distribution) throw new Error('The server returned an unexpected distribution response.')
  return data.distribution
}

export async function closeDistribution(token, distributionId, notes) {
  const data = await requestJson(`/distributions/${distributionId}/close`, { token, body: { notes } })
  if (!data?.distribution) throw new Error('The server returned an unexpected distribution response.')
  return data.distribution
}

export async function requestQrEligibleSchedules(token, distributionId) {
  const data = await requestJson(`/distributions/${distributionId}/qr-eligible-schedules?page=1&pageSize=100`, { token, method: 'GET' })
  if (!Array.isArray(data?.schedules) || !data?.summary) throw new Error('The server returned an unexpected QR-eligible response.')
  return data
}

export async function requestDistributionQrTokens(token, distributionId, filters = {}) {
  const data = await requestJson(`/distributions/${distributionId}/qr-tokens${queryString({ page: 1, pageSize: 100, ...filters })}`, { token, method: 'GET' })
  if (!Array.isArray(data?.qrTokens) || !data?.summary) throw new Error('The server returned an unexpected QR-token response.')
  return data
}

export async function generateDistributionQrTokens(token, distributionId) {
  const data = await requestJson(`/distributions/${distributionId}/qr-tokens/generate`, { token, body: {} })
  if (!Array.isArray(data?.qrTokens) || !data?.summary) throw new Error('The server returned an unexpected QR-token response.')
  return data
}

export async function reissueDistributionQrToken(token, distributionId, qrTokenId) {
  const data = await requestJson(`/distributions/${distributionId}/qr-tokens/${qrTokenId}/reissue`, { token })
  if (!data?.qrToken?.token || !data?.rawTokenReturnedOnce) throw new Error('The server returned an unexpected replacement QR response.')
  return data.qrToken
}

export async function submitEnrollment(token, programId, beneficiaryId) {
  const data = await requestJson(`/programs/${programId}/enrollments`, { token, body: { beneficiaryId } })
  if (!data?.enrollment) throw new Error('The server returned an unexpected enrollment response.')
  return data.enrollment
}

export async function requestEnrollmentList(token, filters = {}) {
  const data = await requestJson(`/enrollments${queryString(filters)}`, { token, method: 'GET' })
  if (!Array.isArray(data?.enrollments) || !data?.pagination) {
    throw new Error('The server returned an unexpected enrollment-list response.')
  }
  return data
}

async function beneficiaryRows(request, key, beneficiary, search = beneficiary.beneficiaryId) {
  const rows = []
  for (let page = 1, totalPages = 1; page <= totalPages; page += 1) {
    const result = await request({ page, pageSize: 100, search })
    rows.push(...result[key].filter((row) => (row.beneficiaryId ?? row.beneficiary?.beneficiaryId) === beneficiary.beneficiaryId))
    totalPages = result.pagination?.totalPages ?? 1
  }
  return rows
}

export function requestBeneficiaryEnrollments(token, beneficiary) {
  return beneficiaryRows((filters) => requestEnrollmentList(token, { ...filters, beneficiaryId: beneficiary.beneficiaryId, barangayId: beneficiary.barangayId }), 'enrollments', beneficiary, '')
}

export async function requestBeneficiaryEventProgress(token, distributionId, beneficiary) {
  const [allocations, schedules, claims] = await Promise.all([
    beneficiaryRows((filters) => requestDistributionAllocations(token, distributionId, filters), 'allocations', beneficiary),
    beneficiaryRows((filters) => requestDistributionSchedules(token, distributionId, filters), 'schedules', beneficiary),
    beneficiaryRows((filters) => requestDistributionClaims(token, distributionId, filters), 'claims', beneficiary),
  ])
  if ([...allocations, ...schedules, ...claims].some(record => record.distributionId !== distributionId)) {
    throw new Error('The returned progress records do not match the selected event. Refresh the record.')
  }
  return { allocation: allocations[0] ?? null, schedule: schedules[0] ?? null, claim: claims[0] ?? null }
}

export async function requestEnrollment(token, enrollmentId) {
  const data = await requestJson(`/enrollments/${enrollmentId}`, { token, method: 'GET' })
  if (!data?.enrollment?.eligibilityEvaluation) {
    throw new Error('The server returned an unexpected enrollment-detail response.')
  }
  return data.enrollment
}

async function enrollmentAction(token, enrollmentId, action, body) {
  const data = await requestJson(`/enrollments/${enrollmentId}/${action}`, { token, body })
  if (!data?.enrollment) throw new Error('The server returned an unexpected enrollment response.')
  return data.enrollment
}

export const startEnrollmentReview = (token, enrollmentId) => enrollmentAction(token, enrollmentId, 'start-review')
export const requestEnrollmentCorrection = (token, enrollmentId, reason) => enrollmentAction(token, enrollmentId, 'request-correction', { reason })
export const approveEnrollment = (token, enrollmentId, { remarks = '', manualDecisions = [] } = {}) => enrollmentAction(token, enrollmentId, 'approve', { remarks, manualDecisions })
export const rejectEnrollment = (token, enrollmentId, reason) => enrollmentAction(token, enrollmentId, 'reject', { reason })
export const resubmitEnrollment = (token, enrollmentId) => enrollmentAction(token, enrollmentId, 'resubmit')

export async function requestDistributionCsv(token, distributionId) {
  const response = await fetch(`${API_BASE_URL}/reports/distributions/${distributionId}/export.csv`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${currentStaffToken(token)}` },
  })

  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    const error = new Error(payload?.error?.message ?? 'Unable to export the distribution report.')
    error.status = response.status
    error.code = payload?.error?.code
    throw error
  }

  const disposition = response.headers.get('content-disposition') ?? ''
  return {
    csv: await response.text(),
    filename: disposition.match(/filename="?([^";]+)"?/i)?.[1] ?? 'garantiyaid-distribution-report.csv',
  }
}

export function storeStaffSession(data) {
  // ponytail: session storage matches the current Bearer-token API; switch to
  // HttpOnly cookie sessions when the backend supports them.
  storeLoginToken(data)
  sessionStorage.setItem('garantiyaid.user', JSON.stringify(data.user))
}

export function updateStoredStaffUser(token, user) {
  if (currentStaffToken(token) === sessionStorage.getItem('garantiyaid.accessToken')) {
    sessionStorage.setItem('garantiyaid.user', JSON.stringify(user))
  }
}

export async function renewStaffSession(token, continuationToken) {
  const result = await requestJson('/auth/session/continue', { token, body: { continuationToken } })
  return result.accessToken
}

export function getStoredStaffSession() {
  try {
    return {
      accessToken: bindStaffToken(sessionStorage.getItem('garantiyaid.accessToken')),
      user: JSON.parse(sessionStorage.getItem('garantiyaid.user')),
    }
  } catch {
    return { accessToken: null, user: null }
  }
}

export function clearStaffSession() {
  sessionStorage.removeItem(ASSISTANT_HISTORY_KEY)
  sessionStorage.removeItem(PUSH_DRAFTS_KEY)
  sessionStorage.removeItem(BIOMETRIC_FOLLOW_UP_KEY)
  clearLoginToken()
  sessionStorage.removeItem('garantiyaid.user')
  sessionStorage.removeItem('garantiyaid.totpSetupToken')
}

export function isSessionExpiredError(error) {
  return error?.status === 401 && (!error.code || ['INVALID_TOKEN', 'INVALID_SESSION', 'AUTHENTICATION_REQUIRED', 'ACCOUNT_INACTIVE'].includes(error.code))
}

export const OFFICE_STAFF_ROLES = Object.freeze(['PROGRAM_OFFICER', 'PROGRAM_APPROVER'])
export const isOfficeStaff = role => OFFICE_STAFF_ROLES.includes(role)
export const STAFF_ROLE_LABELS = Object.freeze({
  SYSTEM_ADMIN: 'System Administrator',
  DSWD_STAFF: 'DSWD Staff',
  BARANGAY_FACILITATOR: 'Barangay Facilitator',
  PROGRAM_OFFICER: 'Program Officer',
  PROGRAM_APPROVER: 'Program Approver',
})

const overviewItem = { label: 'Overview', icon: 'overview', href: '/dashboard' }
function claimVerificationMenu(role, qrPath, section) {
  return {
    label: 'Claim verification',
    section,
    icon: 'idCard',
    children: [
      { label: 'QR verification', icon: 'qr', href: qrPath, preserveDistribution: true },
      ...(canPerformLiveIdentityChecks(role) ? [
        { label: 'Live face verification', icon: 'biometrics', href: FACE_CLAIM_VERIFICATION_PATH, preserveDistribution: true },
        { label: 'Manual identity review', icon: 'idCard', href: '/manual-verification', preserveDistribution: true },
      ] : []),
    ],
  }
}

const dashboardNavigation = Object.freeze({
  SYSTEM_ADMIN: [
    overviewItem,
    { label: 'Beneficiaries', section: 'Service records', icon: 'beneficiaries', children: [
      { label: 'Beneficiary records', href: '/beneficiaries' },
      { label: 'Burial referrals', href: '/burial-referrals' },
      { label: 'Enrollment review', href: '/enrollments' },
      { label: 'Biometric records', href: '/biometrics' },
    ] },
    { label: 'Assistance programs', icon: 'programs', href: '/programs' },
    claimVerificationMenu('SYSTEM_ADMIN', '/admin/verify-claims', 'Distribution day'),
    { label: 'Distributions', icon: 'distributions', children: [
      { label: 'Distribution events', href: '/distributions/manage' },
      { label: 'AI distribution scheduler', href: '/admin/distribution-scheduler', preserveDistribution: true },
      { label: 'Queue and schedules', href: '/admin/schedules', preserveDistribution: true },
      { label: 'Live monitoring', href: '/dswd/live-dashboard' },
      { label: 'Claims and receipts', href: '/claim-accountability' },
    ] },
    { label: 'Transactions', icon: 'ledger', href: '/dswd/ledger' },
    { label: 'Reports and audit', section: 'Oversight and support', icon: 'reports', children: [
      { label: 'Reports', href: '/reports' },
      { label: 'Audit logs', href: '/audit-logs' },
    ] },
    { label: 'Notifications and help', icon: 'helpCases', children: [
      { label: 'Notifications', href: '/notifications' },
      { label: 'Help cases', href: '/help-cases' },
    ] },
    { label: 'Administration', section: 'System management', icon: 'administration', children: [
      { label: 'Offices', href: '/admin/offices' },
      { label: 'Staff and barangays', href: '/admin/administration' },
      { label: 'Authenticator recovery', href: '/admin/staff-security' },
    ] },
  ],
  DSWD_STAFF: [
    overviewItem,
    { label: 'Programs & enrollment', section: 'Operations', icon: 'programs', children: [
      { label: 'Assistance programs', href: '/programs' },
      { label: 'Enrollment review', href: '/enrollments' },
      { label: 'Beneficiaries', href: '/beneficiaries' },
      { label: 'Burial referrals', href: '/burial-referrals' },
      { label: 'Biometric records', href: '/biometrics' },
    ] },
    claimVerificationMenu('DSWD_STAFF', '/dswd/verify-claims', 'Distribution day'),
    { label: 'Distribution & funds', icon: 'monitoring', children: [
      { label: 'Assigned schedules', href: '/dswd/schedules', preserveDistribution: true },
      { label: 'Claim accountability', href: '/claim-accountability' },
      { label: 'Live monitoring', href: '/dswd/live-dashboard' },
      { label: 'Ledger', href: '/dswd/ledger' },
    ] },
    { label: 'Reports & review', section: 'Insights & support', icon: 'reports', children: [
      { label: 'Reports', href: '/reports' },
      { label: 'Audit logs', href: '/audit-logs' },
      { label: 'Service review', href: '/service-review' },
    ] },
    { label: 'Notifications & support', icon: 'helpCases', children: [
      { label: 'SMS delivery', href: '/notifications' },
      { label: 'Help cases', href: '/help-cases' },
    ] },
  ],
  BARANGAY_FACILITATOR: [
    overviewItem,
    { label: 'Beneficiary services', section: 'Operations', icon: 'beneficiaries', children: [
      { label: 'Beneficiaries', href: '/beneficiaries' },
      { label: 'Burial referrals', href: '/burial-referrals' },
      { label: 'Enrollments', href: '/enrollments' },
      { label: 'Biometric records', href: '/biometrics' },
      { label: 'Assistance programs', href: '/programs' },
    ] },
    { label: 'AI distribution scheduler', section: 'Distribution day', icon: 'calendar', href: '/facilitator/schedules' },
    claimVerificationMenu('BARANGAY_FACILITATOR', '/facilitator/qr-verification'),
    { label: 'Distribution operations', icon: 'queue', children: [
      { label: 'Queue & schedules', href: '/facilitator/queue', preserveDistribution: true },
      { label: 'Releases & receipts', href: '/claim-accountability' },
    ] },
    { label: 'Notifications & support', section: 'Support', icon: 'helpCases', children: [
      { label: 'SMS delivery', href: '/notifications' },
      { label: 'Help cases', href: '/help-cases' },
      { label: 'Service review', href: '/service-review' },
    ] },
  ],
})

export function getDashboardNavigation(role) {
  if (isOfficeStaff(role)) return [
    { label: 'Office workspace', icon: 'office', href: '/dashboard' },
    { label: 'Applications', section: 'Program operations', icon: 'beneficiaries', href: '/enrollments' },
    { label: 'Assistance programs', section: 'Program operations', icon: 'programs', href: '/programs' },
    ...(role === 'PROGRAM_APPROVER' ? [{ label: 'Cash authorizations', section: 'Program operations', icon: 'ledger', href: '/office/cash' }] : []),
    { label: 'Reports', section: 'Oversight', icon: 'reports', href: '/reports' },
    { label: 'Audit logs', section: 'Oversight', icon: 'audit', href: '/audit-logs' },
  ]
  const items = dashboardNavigation[role]
  return items ? [...items, { label: 'Staff Assistant', section: 'Assistant', icon: 'helpCases', href: '/assistant' }] : []
}

export function getAuthErrorMessage(error) {
  if (error.code === 'VALIDATION_ERROR' && Array.isArray(error.details?.fields)) {
    const fields = error.details.fields.filter(item => typeof item.field === 'string' && typeof item.message === 'string')
    if (fields.length) return fields.map(item => `${(item.field.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('.', ' ').toLowerCase() || 'Request').replace(/^./, letter => letter.toUpperCase())}: ${item.message}`).join(' ')
  }
  return error.code === 'API_UNREACHABLE' || error instanceof TypeError
    ? API_CONNECTION_ERROR
    : error.message
}
