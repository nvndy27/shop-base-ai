import { describe, expect, it } from 'vitest';
import { accountDestination } from '../../frontend/src/auth/onboarding.js';

describe('signup onboarding preference', () => {
  it('honors the saved destination of a legacy seller signup', () => {
    const saved = new Map([['shopbase-signup-intent', 'seller']]);
    expect(accountDestination({ getItem: key => saved.get(key) })).toBe('/profile#shop');
  });
  it('rejects arbitrary destinations and still works when optional storage is blocked', () => {
    expect(accountDestination({ getItem: () => 'https://untrusted.invalid' })).toBe('/profile');
    const blocked = { getItem: () => { throw new Error('Blocked'); } };
    expect(accountDestination(blocked)).toBe('/profile');
  });
});
