const intentKey = 'shopbase-signup-intent';

export function loginDestination(returnTo, origin) {
  if (typeof returnTo !== 'string' || !returnTo.startsWith('/')) return '/profile';
  try {
    const { origin: destinationOrigin, pathname, search, hash } = new URL(returnTo, origin);
    if (destinationOrigin === origin && !pathname.startsWith('//')) return { pathname, search, hash };
  } catch { /* Ignore malformed history state. */ }
  return '/profile';
}

// Honor a saved preference when returning from a legacy signup link.
export function accountDestination(storage) {
  try { return (storage ?? window.sessionStorage).getItem(intentKey) === 'seller' ? '/profile#shop' : '/profile'; }
  catch { return '/profile'; }
}
