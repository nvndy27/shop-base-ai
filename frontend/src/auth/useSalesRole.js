import { useEffect, useState } from 'react';
import { createApi } from './api';
import { client } from './client';
import { useAuth } from './context';

const api = createApi(client);

// Only decides what to show; PostgreSQL decides every read and write.
// role: null = signed in but not sales staff, undefined = unknown (lookup failed).
export function useSalesRole() {
  const userId = useAuth().user?.id;
  const [state, setState] = useState({ userId: undefined, role: undefined });
  useEffect(() => {
    if (!userId) return undefined;
    let current = true;
    api('/api/v1/sales/me').then(result => result.role, () => undefined)
      .then(role => { if (current) setState({ userId, role }); });
    return () => { current = false; };
  }, [userId]);
  const loading = Boolean(userId) && state.userId !== userId;
  return { role: userId && !loading ? state.role : undefined, loading };
}
