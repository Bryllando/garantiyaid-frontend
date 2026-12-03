export const profileChangeFields = {
  firstName: 'First name', middleName: 'Middle name', lastName: 'Last name',
  birthDate: 'Birth date', address: 'Address', sitioPurok: 'Sitio / Purok', barangayId: 'Barangay',
}

export function profileChangesLocation(id) {
  return '/beneficiaries?view=profile-changes' + (id ? '&profileRequest=' + encodeURIComponent(id) : '')
}
