import { supabase } from '../lib/supabase';
import { readAiUsage } from './aiUsage';

/** fetch for this app's own server, with the login of the current user. Never use it for other sites. */
export async function authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  // The open project, so the AI usage can be shown per project
  const project = /^\/projects\/([^/]+)/.exec(window.location.pathname)?.[1];
  if (project) headers.set('X-TestWeave-Project', project);
  const token = (await supabase?.auth.getSession())?.data.session?.access_token;
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(path, { ...init, headers });
  readAiUsage(res);
  return res;
}
