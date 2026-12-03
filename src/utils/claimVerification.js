export const verificationLabels = {
  MANUAL: 'Manual staff verification + acknowledgment/signature',
  QR: 'QR code only',
  BIOMETRIC: 'Live face match',
  QR_OR_BIOMETRIC: 'QR code OR live face match',
  QR_AND_BIOMETRIC: 'QR code + live face match (both required)',
  BIOMETRIC_AND_SIGNATURE: 'Live face match + signature',
}

export function manualVerificationAllowed(event) {
  return Boolean(event?.manualVerificationBasis?.trim()) && ['QR', 'BIOMETRIC', 'QR_OR_BIOMETRIC', 'MANUAL'].includes(event.verificationRequirement)
}

export function eventVerificationLabel(event) {
  const label = verificationLabels[event?.verificationRequirement] || 'Not configured'
  return manualVerificationAllowed(event) && event.verificationRequirement !== 'MANUAL'
    ? `${event.verificationRequirement === 'QR' ? 'QR code' : label} OR manual staff verification + acknowledgment/signature` : label
}
export const FACE_CLAIM_VERIFICATION_PATH = '/claim-verification/face'

export function canPerformLiveIdentityChecks(role) {
  return role === 'DSWD_STAFF' || role === 'BARANGAY_FACILITATOR'
}

export function faceClaimVerificationHref(distributionId, beneficiaryId) {
  const query = new URLSearchParams()
  if (distributionId) query.set('distribution', distributionId)
  if (beneficiaryId) query.set('beneficiary', beneficiaryId)
  return query.size ? `${FACE_CLAIM_VERIFICATION_PATH}?${query}` : FACE_CLAIM_VERIFICATION_PATH
}

export function faceVerificationAllowed(event) {
  return event?.status === 'OPEN' && ['BIOMETRIC', 'QR_OR_BIOMETRIC', 'QR_AND_BIOMETRIC', 'BIOMETRIC_AND_SIGNATURE'].includes(event.verificationRequirement)
}
