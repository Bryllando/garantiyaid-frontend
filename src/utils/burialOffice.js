export const burialOfficeFields = [
  ['receivingOffice', 'Receiving office', 150, 'office', 'e.g. City Social Welfare and Development Office'],
  ['receivingAddress', 'Receiving office address', 300, 'location', 'e.g. City Hall, Barangay, City'],
  ['sendingOffice', 'Sending office', 150, 'office', 'e.g. Barangay Hall, Barangay, City'],
  ['signatoryName', 'Signatory name', 150, 'pen', 'Full name of the authorized signing officer'],
  ['signatoryPosition', 'Signatory position', 150, 'idCard', 'e.g. Punong Barangay'],
]

function barangayName(name) {
  return /^Barangay\b/i.test(name) ? name : `Barangay ${name}`
}

export function applicantSendingOffice(barangay) {
  if (!barangay?.barangayName) return ''
  return [barangayName(barangay.barangayName), barangay.city].filter(Boolean).join(', ').slice(0, 150)
}

export function burialLocationLabel(location) {
  return [barangayName(location.barangayName), location.city, location.province].filter(Boolean).join(', ')
}
