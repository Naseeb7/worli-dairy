/** @param {string} value @returns {string} */
export function normalizePhoneInput(value) {
  const digits = value.replace(/\D/g, '');
  const nationalNumber = digits.startsWith('91') && digits.length > 10 ? digits.slice(2) : digits;
  return nationalNumber.slice(0, 10);
}
