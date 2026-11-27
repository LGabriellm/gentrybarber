const E164_REGEX = /^\+[1-9]\d{7,14}$/;
const BR_DDD_REGEX = /^[1-9][1-9]$/;

export function isValidE164Phone(value: string): boolean {
  return E164_REGEX.test(value);
}

/**
 * Normalizes Brazilian or international phone strings into canonical E.164 (`+5511999999999`).
 * Returns `null` when the input cannot be represented as a valid E.164 phone number.
 */
export function normalizePhoneToE164(raw: string, defaultCountryCode = '55'): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;

  if (hasPlus) {
    if (digits.startsWith('55')) {
      const local = digits.slice(2);
      if ((local.length === 10 || local.length === 11) && BR_DDD_REGEX.test(local.slice(0, 2))) {
        return `+55${local}`;
      }
      return null;
    }
    const candidate = `+${digits}`;
    return E164_REGEX.test(candidate) ? candidate : null;
  }

  if (defaultCountryCode === '55') {
    const withoutZero = digits.startsWith('0') && (digits.length === 11 || digits.length === 12) ? digits.slice(1) : digits;
    if ((withoutZero.length === 10 || withoutZero.length === 11) && BR_DDD_REGEX.test(withoutZero.slice(0, 2))) {
      return `+55${withoutZero}`;
    }
    if ((withoutZero.length === 12 || withoutZero.length === 13) && withoutZero.startsWith('55') && BR_DDD_REGEX.test(withoutZero.slice(2, 4))) {
      return `+${withoutZero}`;
    }
    return null;
  }

  const candidate = `+${digits}`;
  return E164_REGEX.test(candidate) ? candidate : null;
}

/**
 * Produces digits-only international number suitable for `https://wa.me/<digits>`.
 */
export function normalizeWhatsAppDigits(raw: string | null | undefined, defaultCountryCode = '55'): string | null {
  if (!raw) return null;
  const e164 = normalizePhoneToE164(raw, defaultCountryCode);
  return e164 ? e164.slice(1) : null;
}
