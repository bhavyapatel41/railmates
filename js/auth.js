/**
 * RailMates - Authentication Module (Supabase Auth)
 * ============================================================
 * - Never stores plain-text passwords.
 * - Never uses localStorage as fake authentication.
 * - Protects all private routes (dashboard, journey, results, group).
 */

import { isSupabaseConfigured } from './config.js';
import { getSupabase, formatAuthOrDbError } from './supabaseClient.js';

/** Sign up a new user with real Supabase Auth. */
export async function signUpUser({ fullName, email, password }) {
  const supabase = await getSupabase();
  const cleanEmail = String(email).trim().toLowerCase();
  const cleanName = String(fullName).trim();

  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      data: {
        full_name: cleanName,
      },
    },
  });

  if (error) {
    throw new Error(formatAuthOrDbError(error));
  }

  // Supabase returns an empty identities array when email already exists (with confirmation enabled)
  if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new Error('An account with this email already exists. Try logging in instead.');
  }

  return {
    user: data.user,
    session: data.session,
    needsEmailVerification: Boolean(data.user && !data.session),
  };
}

/** Log in an existing user with real Supabase Auth. */
export async function signInUser({ email, password }) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: String(email).trim().toLowerCase(),
    password,
  });

  if (error) {
    throw new Error(formatAuthOrDbError(error));
  }

  return data;
}

/** Log out and clear the real Supabase session. */
export async function signOutUser() {
  if (!isSupabaseConfigured()) {
    window.location.href = 'index.html';
    return;
  }
  const supabase = await getSupabase();
  const { error } = await supabase.auth.signOut();
  if (error) {
    throw new Error(formatAuthOrDbError(error));
  }
}

/** Returns current active session, or null if not logged in / unconfigured. */
export async function getSession() {
  if (!isSupabaseConfigured()) return null;
  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase.auth.getSession();
    if (error) return null;
    return data.session || null;
  } catch {
    return null;
  }
}

/** Reads the signed-in user's profile row from public.profiles. */
export async function getCurrentProfile(session) {
  const supabase = await getSupabase();
  const userId = session.user.id;
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, email, created_at')
    .eq('id', userId)
    .maybeSingle();

  if (!error && data) {
    return data;
  }

  // Fallback to authenticated user metadata if trigger row hasn't synced yet
  return {
    id: userId,
    full_name: session.user.user_metadata?.full_name || session.user.email?.split('@')[0] || 'RailMate',
    email: session.user.email || '',
    created_at: session.user.created_at || null,
  };
}

/**
 * Protects private routes.
 * Redirects unauthenticated visitors to login.html with a safe ?next= URL.
 * Also redirects to login.html?setup=1 if Supabase is not yet configured.
 */
export async function requireAuth() {
  const currentPage = `${window.location.pathname.split('/').pop() || 'dashboard.html'}${window.location.search}`;

  if (!isSupabaseConfigured()) {
    window.location.replace(`login.html?setup=1&next=${encodeURIComponent(currentPage)}`);
    return null;
  }

  const session = await getSession();
  if (!session) {
    window.location.replace(`login.html?next=${encodeURIComponent(currentPage)}`);
    return null;
  }

  const profile = await getCurrentProfile(session);

  // Redirect immediately if user logs out in another tab or session expires
  const supabase = await getSupabase();
  if (!window.__rmAuthListenerAttached) {
    window.__rmAuthListenerAttached = true;
    supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'SIGNED_OUT' || !nextSession) {
        const page = `${window.location.pathname.split('/').pop() || 'dashboard.html'}${window.location.search}`;
        window.location.replace(`login.html?next=${encodeURIComponent(page)}`);
      }
    });
  }

  return { session, profile };
}

/** Redirects already-authenticated users away from login/signup to dashboard. */
export async function redirectIfAuthenticated(target = 'dashboard.html') {
  if (!isSupabaseConfigured()) return false;
  const session = await getSession();
  if (session) {
    window.location.replace(target);
    return true;
  }
  return false;
}
