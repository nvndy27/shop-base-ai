const intentKey = 'shopbase-signup-intent';

// Honor a saved preference when returning from a legacy signup link.
export function accountDestination(storage) {
  try { return (storage ?? window.sessionStorage).getItem(intentKey) === 'seller' ? '/profile#shop' : '/profile'; }
  catch { return '/profile'; }
}
