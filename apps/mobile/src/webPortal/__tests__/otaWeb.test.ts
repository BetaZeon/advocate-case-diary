import { isSafeEntry } from '../otaWeb';

jest.mock('expo-asset', () => ({ Asset: { fromModule: jest.fn() } }));
jest.mock('../../../assets/web-portal.zip', () => 1, { virtual: true });

describe('isSafeEntry', () => {
  it('accepts plain relative paths', () => {
    expect(isSafeEntry('index.html')).toBe(true);
    expect(isSafeEntry('_next/static/chunks/app.js')).toBe(true);
  });
  it('rejects traversal and absolute paths', () => {
    for (const bad of ['', '/etc/passwd', '../x', 'a/../../x', 'a/./b', 'a\\b', 'a\0b']) expect(isSafeEntry(bad)).toBe(false);
  });
});
