import { describe, expect, it } from 'vitest';
import { accountDestination, loginDestination } from '../../frontend/src/auth/onboarding.js';

describe('password auth return destination', () => {
  const origin = 'http://localhost:5175';

  it('preserves the protected path, query and anchor', () => {
    expect(loginDestination('/internal/sales?tab=products#filters', origin))
      .toEqual({ pathname: '/internal/sales', search: '?tab=products', hash: '#filters' });
  });

  it.each([undefined, 'https://elsewhere.test', '//elsewhere.test', '/\\elsewhere.test', '/a/..//elsewhere.test', '//'])
    ('falls back to the profile for missing or invalid destinations (%s)', returnTo => {
      expect(loginDestination(returnTo, origin)).toBe('/profile');
    });
});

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
