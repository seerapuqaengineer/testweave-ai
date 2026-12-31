/** Test logins saved for a project on this computer. Passwords go to the server and never come back. */
import { useCallback, useEffect, useState } from 'react';
import { authorizedFetch } from './authorizedFetch';

export interface SavedLogin { key: string; role: string; username: string }

async function call(name: string, body: object): Promise<SavedLogin[]> {
  const res = await authorizedFetch(`/api/test-logins/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 404 && !data?.error) throw new Error('TestWeave was updated but its server is still the old one. Stop it, start it again with npm run dev, then reload this page.');
  if (!res.ok) throw new Error(data?.error || 'This did not work. Try again.');
  return data.logins as SavedLogin[];
}

export const saveTestLogin = (projectId: string, login: { key?: string; role?: string; username?: string; password?: string }) => call('save', { projectId, ...login });
export const deleteTestLogin = (projectId: string, key: string) => call('delete', { projectId, key });
export const deleteAllTestLogins = (projectId: string) => call('delete', { projectId });

export function useTestLogins(projectId: string) {
  const [logins, setLogins] = useState<SavedLogin[] | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    try {
      setLogins(await call('list', { projectId }));
      setError('');
    } catch (err) {
      setLogins([]);
      setError(err instanceof Error ? err.message : 'The test logins could not be loaded.');
    }
  }, [projectId]);
  useEffect(() => { void refresh(); }, [refresh]);
  return { logins, error, setLogins, refresh };
}
