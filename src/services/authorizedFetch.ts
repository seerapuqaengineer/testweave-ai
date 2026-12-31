import { supabase } from '../lib/supabase';

/** fetch for this app's own server, with the login of the current user. Never use it for other sites. */
export async function authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = (await supabase?.auth.getSession())?.data.session?.access_token;
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(path, { ...init, headers });
}
