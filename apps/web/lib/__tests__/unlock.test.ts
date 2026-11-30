import { describe, expect, it } from 'vitest';
import { unlockErrorText } from '../unlock';
import { pairHref } from '../routes';

describe('unlockErrorText', () => {
  it('wrong PIN keeps the phone message', () => {
    expect(unlockErrorText({ code: 'AUTH', detail: 'LOCKED', message: 'Wrong PIN. 2 tries left.' })).toBe('Wrong PIN. 2 tries left.');
  });
  it('lockout in whole minutes', () => {
    expect(unlockErrorText({ code: 'TOO_MANY_ATTEMPTS', message: 'x', retryAfterSeconds: 30 })).toBe('Too many wrong PINs. Please wait 1 minute and try again.');
    expect(unlockErrorText({ code: 'TOO_MANY_ATTEMPTS', message: 'x', retryAfterSeconds: 121 })).toBe('Too many wrong PINs. Please wait 3 minutes and try again.');
  });
  it('network and other errors', () => {
    expect(unlockErrorText({ code: 'NETWORK', message: 'x' })).toMatch(/^Cannot reach your phone/);
    expect(unlockErrorText({ code: 'VALIDATION', message: 'Case Diary on your phone has no app PIN.', detail: 'NO_PIN' })).toBe(
      'Case Diary on your phone has no app PIN.',
    );
  });
});

describe('pairHref', () => {
  it('forgotten reason', () => {
    expect(pairHref('/cases/', 'forgotten')).toBe('/pair/?next=%2Fcases%2F&reason=forgotten');
  });
});
