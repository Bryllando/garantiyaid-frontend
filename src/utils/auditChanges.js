export const auditChangesPath = '/audit-logs?activity=changes'

const fieldLabels = {
  barangayId: 'Barangay assignment',
  isActive: 'Active status',
  philsysNumber: 'PhilSys number',
}

export function humanizeAuditKey(key) {
  return key.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/^./, letter => letter.toUpperCase())
    .replace(/\b(id|ids|ip|uuid)\b/gi, match => match.toUpperCase())
}

export function auditChangeDetails(log) {
  const details = log.details ?? {}
  const structuredChanges = Array.isArray(details.changes) ? details.changes : null
  const recordedFields = structuredChanges?.map(change => change?.field) ?? details.changedFields
  const fields = Array.isArray(recordedFields)
    ? recordedFields.filter(field => typeof field === 'string' && field && field !== '[REDACTED]')
      .map(field => Object.hasOwn(fieldLabels, field) ? fieldLabels[field] : humanizeAuditKey(field))
    : []
  const statusFields = ['status', 'reviewStatus', 'restoredStatus', 'allocationStatus']
  const statusChange = structuredChanges?.find(change => statusFields.includes(change?.field))
  const nextStatusKey = statusFields.find(key => typeof details[key] === 'string' && details[key] !== '[REDACTED]')
  const previous = statusChange?.before ?? details.previousStatus
  const next = statusChange?.after ?? (nextStatusKey && details[nextStatusKey])
  const transition = typeof previous === 'string' && previous !== '[REDACTED]' && typeof next === 'string' && next !== '[REDACTED]' && previous !== next
    ? { from: humanizeAuditKey(previous), to: humanizeAuditKey(next), keys: ['previousStatus', nextStatusKey] }
    : null

  return { fields, transition }
}
