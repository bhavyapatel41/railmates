/**
 * RailMates - App Configuration
 * ============================================================
 * When you're ready to connect Supabase:
 * 1. Create a project at https://supabase.com
 * 2. Run supabase/schema.sql in the Supabase SQL Editor
 * 3. Copy your Project URL and anon (public) key from:
 *    Project Settings -> API
 * 4. Paste them below (never paste your service_role secret key here! */

export const SUPABASE_CONFIG = {
  url: 'https://vwdzjgyhxzvodaqeqjet.supabase.co',
  anonKey: 'sb_publishable_FtgFKEWXxWCD_c5UVZHXuA_rw7zksQP',
};
export const APP_CONFIG = {
  appName: 'RailMates',
  defaultMaxGroupCapacity: 4,
  minGroupCapacity: 2,
  maxConfigurableCapacity: 4, // Matches initial rule; SQL allows up to 6 for future expansion.
  maxPassengersPerJourney: 4,
  defaultTimeWindowMinutes: 90,
  destinationMatchRadiusKm: 5.0,
  enableDestinationGeocoding: true, // Uses public OpenStreetMap Nominatim API (no key needed)
};

/**
 * Returns true only when real Supabase credentials have been added above.
 * RailMates never fakes authentication or backend data when unconfigured.
 */
export function isSupabaseConfigured() {
  const { url, anonKey } = SUPABASE_CONFIG;
  if (!url || !anonKey) return false;
  if (url.includes('YOUR_SUPABASE_URL') || anonKey.includes('YOUR_SUPABASE_ANON_KEY')) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}
