export const VN_PHONE_REGEX = /^0[35789]\d{8}$/
export const VN_PHONE_ERROR_MESSAGE =
  'Số điện thoại không hợp lệ (phải là số điện thoại Việt Nam 10 chữ số, ví dụ: 0912345678)'

export function sanitizePhoneInput(value: string): string {
  // Chỉ giữ chữ số, dấu + ở đầu và khoảng trắng
  const stripped = value.replace(/[^\d+\s]/g, '')
  return stripped.replace(/(?!^)\+/g, '')
}

export function normalizeVietnamesePhone(raw: string): string {
  const cleaned = (raw || '').trim().replace(/[\s.-]/g, '')
  if (/^\+84[35789]\d{8}$/.test(cleaned)) {
    return `0${cleaned.slice(3)}`
  }
  if (/^84[35789]\d{8}$/.test(cleaned)) {
    return `0${cleaned.slice(2)}`
  }
  return cleaned
}

export function isValidVietnamesePhone(raw: string): boolean {
  return VN_PHONE_REGEX.test(normalizeVietnamesePhone(raw))
}
