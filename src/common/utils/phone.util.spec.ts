import { isValidBdPhone, normalizeBdPhone } from './phone.util.js';

describe('phone.util', () => {
  it('validates and normalizes Bangladesh mobile numbers', () => {
    expect(isValidBdPhone('01712345678')).toBe(true);
    expect(isValidBdPhone('+8801812345678')).toBe(true);
    expect(isValidBdPhone('8801912345678')).toBe(true);
    expect(normalizeBdPhone('+880 1712-345678')).toBe('01712345678');
  });

  it('rejects invalid phone numbers', () => {
    expect(isValidBdPhone('01212345678')).toBe(false);
    expect(isValidBdPhone('12345')).toBe(false);
  });
});
