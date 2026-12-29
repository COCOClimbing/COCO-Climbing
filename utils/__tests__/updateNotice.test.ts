import { NOTICE_SNOOZE_MS, shouldShowUpdateNotice } from '../updateNotice';

const now = 1_800_000_000_000;

describe('shouldShowUpdateNotice', () => {
  it('shows on versions before 1.1.7 only', () => {
    expect(shouldShowUpdateNotice('1.1.4', null, now)).toBe(true);
    expect(shouldShowUpdateNotice('1.1.6', null, now)).toBe(true);
    expect(shouldShowUpdateNotice('1.1', null, now)).toBe(true);
    expect(shouldShowUpdateNotice('1.1.7', null, now)).toBe(false);
    expect(shouldShowUpdateNotice('1.1.10', null, now)).toBe(false);
    expect(shouldShowUpdateNotice('1.2', null, now)).toBe(false);
    expect(shouldShowUpdateNotice(null, null, now)).toBe(false);
  });

  it('stays away for the snooze after a dismissal, then returns', () => {
    expect(shouldShowUpdateNotice('1.1.6', now - 1000, now)).toBe(false);
    expect(shouldShowUpdateNotice('1.1.6', now - NOTICE_SNOOZE_MS + 1, now)).toBe(false);
    expect(shouldShowUpdateNotice('1.1.6', now - NOTICE_SNOOZE_MS, now)).toBe(true);
  });

  it('ignores a dismissal dated in the future', () => {
    expect(shouldShowUpdateNotice('1.1.6', now + 1000, now)).toBe(true);
  });
});
