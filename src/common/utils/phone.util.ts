import { registerDecorator, ValidationOptions } from 'class-validator';

export const BD_PHONE_REGEX = /^(?:\+?880|0)?1[3-9]\d{8}$/;

export function normalizeBdPhone(raw: string): string {
  const cleaned = raw.replace(/[\s\-()]/g, '');
  if (cleaned.startsWith('+880')) {
    return `0${cleaned.slice(4)}`;
  }
  if (cleaned.startsWith('880') && cleaned.length === 13) {
    return `0${cleaned.slice(3)}`;
  }
  return cleaned;
}

export function isValidBdPhone(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const normalized = normalizeBdPhone(raw);
  return /^01[3-9]\d{8}$/.test(normalized);
}

export function IsBdPhone(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isBdPhone',
      target: object.constructor,
      propertyName,
      options: {
        message: `${propertyName} must be a valid Bangladesh phone number (e.g., 01712345678 or +8801712345678).`,
        ...validationOptions,
      },
      validator: {
        validate(value: unknown) {
          return typeof value === 'string' && isValidBdPhone(value);
        },
      },
    });
  };
}
