import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isCloudConfigured = Boolean(
  SUPABASE_URL && SUPABASE_ANON_KEY && !SUPABASE_URL.includes('YOUR_PROJECT_ID')
);

export const supabase = isCloudConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })
  : null;

export async function signInWithGoogleOAuth() {
  if (!supabase) throw new Error('Connect Supabase in .env to enable Google OAuth 2.0.');
  const redirectTo = new URL(import.meta.env.BASE_URL, window.location.origin).href;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo }
  });
  if (error) throw error;
}

export async function sendEmailOtp(email) {
  if (!supabase) throw new Error('Connect Supabase in .env to send real Email OTP codes.');
  const { error } = await supabase.auth.signInWithOtp({ email });
  if (error) throw error;
}

export async function verifyEmailOtp(email, token) {
  if (!supabase) throw new Error('Connect Supabase in .env to verify Email OTP.');
  const { data, error } = await supabase.auth.verifyOtp({ email, token, type: 'email' });
  if (error) throw error;
  return data;
}

export async function signOutCloud() {
  if (!supabase) return;
  await supabase.auth.signOut();
}

/**
 * Fetches the authenticated user's profile & server-managed role ('user' | 'admin').
 * Admin status is NEVER read from localStorage or hardcoded emails.
 */
export async function fetchVerifiedSession() {
  if (!supabase) return { user: null, profile: null, isAdmin: false };
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) return { user: null, profile: null, isAdmin: false };

  const { data: profile } = await supabase
    .from('profiles')
    .select('username, display_name, role, body_type, sex, age, weight_kg, height_cm, target_weight_kg, unit_system, language')
    .eq('id', session.user.id)
    .maybeSingle();

  return {
    user: session.user,
    profile: profile || null,
    isAdmin: profile?.role === 'admin'
  };
}
