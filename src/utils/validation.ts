export function normalizePhone(phone: string): string {
  return phone.replace(/[\s\-()]/g, '').trim();
}

export function validatePhone(phone: string, required = true): string {
  const cleaned = normalizePhone(phone);
  if (!cleaned) {
    if (required) throw new Error('Phone number is required');
    return '';
  }
  if (!/^(\+91)?[6-9]\d{9}$/.test(cleaned) && !/^\d{7,15}$/.test(cleaned)) {
    throw new Error('Enter a valid phone number (10 digits)');
  }
  return cleaned;
}

export function validateGSTIN(gstin: string): string {
  const cleaned = gstin.trim().toUpperCase();
  if (!cleaned) return '';
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}Z[A-Z\d]{1}$/.test(cleaned)) {
    throw new Error('Invalid GSTIN format (expected 15-character GSTIN, e.g. 27ABCDE1234F1Z5)');
  }
  return cleaned;
}

export function requireNonEmpty(value: string, label: string, maxLength = 150): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${label} is required`);
  if (trimmed.length > maxLength) {
    throw new Error(`${label} must be under ${maxLength} characters`);
  }
  return trimmed;
}
