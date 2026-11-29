import { describe, expect, it } from 'vitest';
import { E164_PHONE_RE, assignOtherSchema, changePasswordWithCurrentSchema, profilePhoneSchema } from '../schemas';

describe('assignOtherSchema (BRD §9 Option B: reason required)', () => {
  it.each([{}, { reason: null }, { reason: '' }, { reason: '  ab  ' }])('rejects %j', (v) => {
    expect(assignOtherSchema.safeParse(v).success).toBe(false);
  });
  it('accepts and trims a reason of 3+ characters', () => {
    expect(assignOtherSchema.parse({ reason: '  Regional panel  ' })).toEqual({ reason: 'Regional panel' });
  });
});

describe('changePasswordWithCurrentSchema', () => {
  it('requires the current password, 8+ chars, matching confirmation and a new value', () => {
    expect(changePasswordWithCurrentSchema.safeParse({ current: '', password: 'NewPass123', confirm: 'NewPass123' }).success).toBe(false);
    expect(changePasswordWithCurrentSchema.safeParse({ current: 'Old', password: 'short', confirm: 'short' }).success).toBe(false);
    expect(changePasswordWithCurrentSchema.safeParse({ current: 'Old', password: 'NewPass123', confirm: 'Other1234' }).success).toBe(false);
    expect(changePasswordWithCurrentSchema.safeParse({ current: 'Same12345', password: 'Same12345', confirm: 'Same12345' }).success).toBe(false);
    expect(changePasswordWithCurrentSchema.safeParse({ current: 'OldPass12', password: 'NewPass123', confirm: 'NewPass123' }).success).toBe(true);
  });
});

describe('profile phone', () => {
  it.each(['', '98765 43210', '+91 98765-43210', '09876543210', '+447700900123'])('accepts %j', (phone) => {
    expect(profilePhoneSchema.safeParse({ phone }).success).toBe(true);
  });
  it.each(['abc', '12', '+91 98765 43210 ext 5'])('rejects %j', (phone) => {
    expect(profilePhoneSchema.safeParse({ phone }).success).toBe(false);
  });
  it('E164_PHONE_RE matches the DB check', () => {
    expect(E164_PHONE_RE.test('+919876543210')).toBe(true);
    expect(E164_PHONE_RE.test('919876543210')).toBe(false);
    expect(E164_PHONE_RE.test('+0123456789')).toBe(false);
  });
});
