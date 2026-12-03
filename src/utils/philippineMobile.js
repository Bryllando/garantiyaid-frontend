export function localMobileDigits(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits.startsWith('639') ? `0${digits.slice(2)}` : digits
}

export function formatPhilippineMobileInput(value) {
  const digits = localMobileDigits(value).slice(0, 11)
  return [digits.slice(0, 4), digits.slice(4, 7), digits.slice(7, 11)].filter(Boolean).join(' ')
}

export function displayMobileContact(value) {
  return /^09\d{9}$/.test(localMobileDigits(value)) ? formatPhilippineMobileInput(value) : value
}
