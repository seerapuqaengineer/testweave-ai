import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const rawKey =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ||
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ||
  '';

function normalizeSupabaseUrl(value: string): string | null {
  if (!value || value.includes('your-project-id')) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    const hostname = parsed.hostname.toLowerCase();
    // Ignore Supabase dashboard URLs pasted instead of the project API URL.
    if (
      (hostname === 'supabase.com' || hostname === 'app.supabase.com') &&
      parsed.pathname.startsWith('/dashboard')
    ) {
      return null;
    }
    // Strip extra API paths (e.g., /rest/v1/, /auth/v1/) so Auth and REST routes resolve correctly.
    return parsed.origin;
  } catch {
    return null;
  }
}

export const supabaseUrl = normalizeSupabaseUrl(rawUrl);

export const isSupabaseConfigured =
  Boolean(supabaseUrl) &&
  rawKey.length > 12 &&
  !rawKey.includes('your_key_here');

export const supabase: SupabaseClient | null =
  isSupabaseConfigured && supabaseUrl
    ? createClient(supabaseUrl, rawKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null;
