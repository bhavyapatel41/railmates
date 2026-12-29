/**
 * RailMates - Supabase Client Initializer
 * ============================================================
 * Connects to your real Supabase project using the public anon key.
 * Sessions are managed securely by Supabase Auth (never plain-text passwords).
 */

import { SUPABASE_CONFIG, isSupabaseConfigured } from './config.js';

export class SupabaseNotConfiguredError extends Error {
  constructor(
    message = 'Supabase is not connected yet. Add your Project URL and anon key in js/config.js after running supabase/schema.sql.'
  ) {
    super(message);
    this.name = 'SupabaseNotConfiguredError';
    this.code = 'SUPABASE_NOT_CONFIGURED';
  }
}

let clientPromise = null;

/**
 * Dynamically imports @supabase/supabase-js v2 only when configured,
 * so the pages render cleanly even before you paste your credentials.
 */
export async function getSupabase() {
  if (!isSupabaseConfigured()) {
    throw new SupabaseNotConfiguredError();
  }

  if (!clientPromise) {
    clientPromise = import('https://esm.sh/@supabase/supabase-js@2.121.0').then(({ createClient }) =>
      createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    );
  }

  return clientPromise;
}

/**
 * Converts common Supabase/network error messages into friendly beginner text.
 */
export function formatAuthOrDbError(err) {
  if (!err) return 'Something went wrong. Please try again.';
  if (err instanceof SupabaseNotConfiguredError || err.code === 'SUPABASE_NOT_CONFIGURED') {
    return err.message;
  }

  const raw = String(err.message || err.error_description || err);
  const lower = raw.toLowerCase();

  if (
    err.code === 'PGRST205' ||
    err.code === 'PGRST202' ||
    lower.includes('could not find the table') ||
    lower.includes('could not find the function') ||
    lower.includes('schema cache')
  ) {
    return 'Your Supabase database tables or functions are not set up yet. Paste and run supabase/schema.sql in your Supabase SQL Editor, then refresh.';
  }
  if (lower.includes('invalid login credentials')) {
    return 'Email or password is incorrect. Please check and try again.';
  }
  if (lower.includes('user already registered') || lower.includes('already exists') || err.code === '23505') {
    return 'An account with this email already exists. Try logging in instead.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Please confirm your email address from the inbox link before logging in.';
  }
  if (lower.includes('email address') && lower.includes('invalid')) {
    return 'That email address cannot be used. Please enter a valid personal or college email address.';
  }
  if (err.status === 429 || lower.includes('for security purposes, you can only request this')) {
    return 'Too many requests in a short time. Please wait a minute and try again.';
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror')) {
    return 'Could not reach Supabase. Check your internet connection and Supabase URL in js/config.js.';
  }
  if (lower.includes('row-level security') || lower.includes('permission denied')) {
    return 'You do not have permission to perform this action.';
  }
  if (lower.includes('invalid api key') || lower.includes('jwt expired')) {
    return 'Your session or API key is invalid. Please log in again or verify your publishable key in js/config.js.';
  }

  return raw;
}
