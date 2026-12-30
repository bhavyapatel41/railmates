/**
 * RailMates - Database & RPC API Layer
 * ============================================================
 * All reads and writes go straight to Supabase PostgreSQL
 * protected by Row Level Security (RLS) and atomic RPC functions.
 * No fake passengers, no fake groups, no fake responses.
 */

import { APP_CONFIG } from './config.js';
import { getStationByCode } from './stations.js';
import { getSupabase, formatAuthOrDbError } from './supabaseClient.js';

/** Ensures latitude and longitude are always saved as a valid pair or both null. */
export function normalizeLatLngPair(lat, lng) {
  if (lat === null || lat === undefined || lat === '' || lng === null || lng === undefined || lng === '') {
    return { lat: null, lng: null };
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (
    !Number.isFinite(nLat) || !Number.isFinite(nLng) ||
    nLat < -90 || nLat > 90 ||
    nLng < -180 || nLng > 180
  ) {
    return { lat: null, lng: null };
  }
  return { lat: nLat, lng: nLng };
}

/** Checks if a journey date is within ±1 day of a group date (matches join_group_atomic). */
export function isDateCompatibleForJoin(groupDate, journeyDate) {
  if (!groupDate || !journeyDate) return false;
  const g = new Date(`${groupDate}T00:00:00Z`);
  const j = new Date(`${journeyDate}T00:00:00Z`);
  if (Number.isNaN(g.getTime()) || Number.isNaN(j.getTime())) return false;
  const diffDays = Math.abs(g.getTime() - j.getTime()) / (24 * 60 * 60 * 1000);
  return diffDays <= 1;
}

// ---------- JOURNEYS ----------

export async function createJourney(payload) {
  const supabase = await getSupabase();
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;
  if (!userId) throw new Error('Please log in to save your journey.');

  const coords = normalizeLatLngPair(payload.destination_lat, payload.destination_lng);
  const row = {
    user_id: userId,
    journey_type: payload.journey_type,
    train_number: payload.journey_type === 'inside_train' ? String(payload.train_number).trim().toUpperCase() : null,
    arrival_station_code: String(payload.arrival_station_code).trim().toUpperCase(),
    arrival_date: payload.arrival_date,
    arrival_time: String(payload.arrival_time).slice(0, 5),
    destination_name: String(payload.destination_name).trim(),
    destination_lat: coords.lat,
    destination_lng: coords.lng,
    passenger_count: Number(payload.passenger_count),
    luggage: payload.luggage,
    waiting_flexibility: payload.waiting_flexibility ? Number(payload.waiting_flexibility) : null,
  };

  const { data, error } = await supabase.from('journeys').insert(row).select('*').single();
  if (error) throw new Error(formatAuthOrDbError(error));
  return data;
}

export async function updateJourney(journeyId, payload) {
  const supabase = await getSupabase();
  const coords = normalizeLatLngPair(payload.destination_lat, payload.destination_lng);
  const patch = {
    journey_type: payload.journey_type,
    train_number: payload.journey_type === 'inside_train' ? String(payload.train_number).trim().toUpperCase() : null,
    arrival_station_code: String(payload.arrival_station_code).trim().toUpperCase(),
    arrival_date: payload.arrival_date,
    arrival_time: String(payload.arrival_time).slice(0, 5),
    destination_name: String(payload.destination_name).trim(),
    destination_lat: coords.lat,
    destination_lng: coords.lng,
    passenger_count: Number(payload.passenger_count),
    luggage: payload.luggage,
    waiting_flexibility: payload.waiting_flexibility ? Number(payload.waiting_flexibility) : null,
  };

  const { data, error } = await supabase
    .from('journeys')
    .update(patch)
    .eq('id', journeyId)
    .select('*')
    .single();

  if (error) throw new Error(formatAuthOrDbError(error));
  return data;
}

export async function getUserJourneys() {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('journeys')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(20);

  if (error) throw new Error(formatAuthOrDbError(error));
  return data || [];
}

export async function getJourneyById(journeyId) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('journeys')
    .select('*')
    .eq('id', journeyId)
    .maybeSingle();

  if (error) throw new Error(formatAuthOrDbError(error));
  return data || null;
}

export async function deleteJourney(journeyId) {
  const supabase = await getSupabase();
  const { error } = await supabase.from('journeys').delete().eq('id', journeyId);
  if (error) throw new Error(formatAuthOrDbError(error));
  return true;
}

// ---------- MATCHING & GROUPS ----------

export async function findMatchingGroups(journeyId) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc('search_matching_groups', {
    p_journey_id: journeyId,
  });
  if (error) throw new Error(formatAuthOrDbError(error));
  return data || [];
}

export async function createGroup({
  journeyId,
  meetingPoint,
  customMeetingPoint = null,
  maxCapacity = APP_CONFIG.defaultMaxGroupCapacity,
  note = null,
}) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc('create_group_atomic', {
    p_journey_id: journeyId,
    p_meeting_point: meetingPoint,
    p_custom_meeting_point: meetingPoint === 'Other' ? customMeetingPoint : null,
    p_max_capacity: Number(maxCapacity),
    p_note: note ? String(note).trim() : null,
  });
  if (error) throw new Error(formatAuthOrDbError(error));
  return data; // new group UUID
}

export async function updateGroupDetails({
  groupId,
  meetingPoint = null,
  customMeetingPoint = null,
  note = null,
  status = null,
}) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc('update_group_details_atomic', {
    p_group_id: groupId,
    p_meeting_point: meetingPoint,
    p_custom_meeting_point: meetingPoint === 'Other' ? customMeetingPoint : null,
    p_note: note === null || note === undefined ? null : String(note).trim(),
    p_status: status || null,
  });
  if (error) throw new Error(formatAuthOrDbError(error));
  return data;
}

export async function getGroupDetails(groupId) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc('get_group_overview', {
    p_group_id: groupId,
  });
  if (error) throw new Error(formatAuthOrDbError(error));
  return data;
}

export async function joinGroup({ groupId, journeyId }) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc('join_group_atomic', {
    p_group_id: groupId,
    p_journey_id: journeyId,
  });
  if (error) throw new Error(formatAuthOrDbError(error));
  return data;
}

export async function leaveGroup(groupId) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc('leave_group_atomic', {
    p_group_id: groupId,
  });
  if (error) throw new Error(formatAuthOrDbError(error));
  return data;
}

export async function deleteGroup(groupId) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc('delete_group_atomic', {
    p_group_id: groupId,
  });
  if (error) throw new Error(formatAuthOrDbError(error));
  return Boolean(data);
}

export async function getUserActiveGroups() {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc('get_user_active_groups');
  if (error) throw new Error(formatAuthOrDbError(error));
  return data || [];
}

// ---------- PRIVATE GROUP MESSAGES ----------

export async function getGroupMessages(groupId) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc('get_group_messages_with_names', {
    p_group_id: groupId,
  });
  if (error) throw new Error(formatAuthOrDbError(error));
  return data || [];
}

export async function sendGroupMessage(groupId, message) {
  const supabase = await getSupabase();
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;
  if (!userId) throw new Error('Please log in to send messages.');

  const clean = String(message || '').trim();
  if (!clean) throw new Error('Message cannot be empty.');
  if (clean.length > 500) throw new Error('Message must be 500 characters or fewer.');

  const { data, error } = await supabase
    .from('group_messages')
    .insert({
      group_id: groupId,
      user_id: userId,
      message: clean,
    })
    .select('*')
    .single();

  if (error) throw new Error(formatAuthOrDbError(error));
  return data;
}

export async function deleteGroupMessage(messageId) {
  const supabase = await getSupabase();
  const { error } = await supabase.from('group_messages').delete().eq('id', messageId);
  if (error) throw new Error(formatAuthOrDbError(error));
  return true;
}

// ---------- DESTINATION SEARCH & REVERSE GEOCODING (OpenStreetMap / Photon + Nominatim) ----------

const destinationSearchCache = new Map();
const reverseGeocodeCache = new Map();
let lastNominatimCallAt = 0;

async function throttleNominatim() {
  const minIntervalMs = 1100; // Respect Nominatim public policy (max 1 req/sec)
  const waitMs = Math.max(0, lastNominatimCallAt + minIntervalMs - Date.now());
  if (waitMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  lastNominatimCallAt = Date.now();
}

export function normalizePhotonFeature(feature) {
  const coords = feature?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const p = feature.properties || {};
  const countryCode = String(p.countrycode || '').toUpperCase();
  if (countryCode && countryCode !== 'IN') return null;

  const name = String(p.name || p.street || p.district || p.city || '').trim();
  if (!name) return null;

  const subtitleParts = [p.district, p.city || p.county, p.state]
    .map((part) => String(part || '').trim())
    .filter((part, idx, arr) => part && part.toLowerCase() !== name.toLowerCase() && arr.indexOf(part) === idx);

  return {
    name,
    displayName: [name, ...subtitleParts].join(', '),
    subtitle: subtitleParts.join(', '),
    lat,
    lng,
    source: 'photon',
  };
}

export function formatNominatimItem(item) {
  const lat = Number(item?.lat);
  const lng = Number(item?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const addr = item.address || {};
  const fallbackName =
    addr.amenity ||
    addr.road ||
    addr.neighbourhood ||
    addr.suburb ||
    addr.village ||
    addr.town ||
    addr.city_district ||
    String(item.display_name || '').split(',')[0].trim();
  const shortName = String(item.name || fallbackName || '').trim();
  if (!shortName) return null;

  const subtitleParts = [
    addr.neighbourhood || addr.suburb || addr.village,
    addr.city || addr.state_district || addr.county,
    addr.state,
  ]
    .map((part) => String(part || '').trim())
    .filter((part, idx, arr) => part && part.toLowerCase() !== shortName.toLowerCase() && arr.indexOf(part) === idx);

  if (subtitleParts.length === 0 && item.display_name) {
    subtitleParts.push(
      ...String(item.display_name)
        .split(',')
        .slice(1, 4)
        .map((part) => part.trim())
        .filter((part) => part && part.toLowerCase() !== shortName.toLowerCase())
    );
  }

  return {
    name: shortName,
    displayName: item.display_name || [shortName, ...subtitleParts].join(', '),
    subtitle: subtitleParts.join(', '),
    lat,
    lng,
    source: 'nominatim',
  };
}

function deduplicatePlaces(items) {
  const seen = new Set();
  const unique = [];
  for (const item of items) {
    if (!item) continue;
    const key = `${item.name.toLowerCase()}|${item.lat.toFixed(3)}|${item.lng.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
    if (unique.length >= 5) break;
  }
  return unique;
}

/**
 * Searches real OpenStreetMap destinations near the selected supported station.
 * Primary: Photon (built for live search-as-you-type autocomplete).
 * Fallback: Nominatim (throttled to <= 1 req/sec per OSM usage policy).
 * Returns { results, provider, failed, errorMessage } — never returns fake places.
 */
export async function searchDestinations(query, stationCode, signal) {
  if (!APP_CONFIG.enableDestinationGeocoding) {
    return { results: [], provider: null, failed: false, errorMessage: '' };
  }

  const trimmed = String(query || '').trim();
  if (trimmed.length < 3) {
    return { results: [], provider: null, failed: false, errorMessage: '' };
  }

  const station = getStationByCode(stationCode);
  const cacheKey = `${station?.code || 'ALL'}|${trimmed.toLowerCase()}`;
  if (destinationSearchCache.has(cacheKey)) {
    return destinationSearchCache.get(cacheKey);
  }

  let anyError = false;

  // 1. Photon autocomplete (fast, CORS-friendly, location-biased around the selected station)
  try {
    const photonParams = new URLSearchParams({
      q: trimmed,
      limit: '6',
    });
    if (station) {
      photonParams.set('lat', String(station.latitude));
      photonParams.set('lon', String(station.longitude));
      if (station.searchViewbox) {
        photonParams.set('bbox', station.searchViewbox.join(','));
      }
    }

    const res = await fetch(`https://photon.komoot.io/api/?${photonParams.toString()}`, {
      signal,
      headers: { Accept: 'application/json' },
    });

    if (res.ok) {
      const geo = await res.json();
      const features = Array.isArray(geo?.features) ? geo.features : [];
      const results = deduplicatePlaces(features.map(normalizePhotonFeature));
      if (results.length > 0) {
        const payload = { results, provider: 'photon', failed: false, errorMessage: '' };
        destinationSearchCache.set(cacheKey, payload);
        return payload;
      }
    } else {
      anyError = true;
    }
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    anyError = true;
  }

  // 2. Nominatim fallback (throttled to respect 1 req/sec policy)
  try {
    await throttleNominatim();
    if (signal?.aborted) {
      const abortErr = new Error('Search cancelled');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const lowerQuery = trimmed.toLowerCase();
    const cityIncluded = station && lowerQuery.includes(station.city.toLowerCase());
    const nomQuery = station && !cityIncluded ? `${trimmed}, ${station.city}, Gujarat, India` : `${trimmed}, Gujarat, India`;

    const nomParams = new URLSearchParams({
      q: nomQuery,
      format: 'jsonv2',
      addressdetails: '1',
      limit: '5',
      countrycodes: 'in',
    });
    if (station?.searchViewbox) {
      nomParams.set('viewbox', station.searchViewbox.join(','));
      nomParams.set('bounded', '0');
    }

    const res = await fetch(`https://nominatim.openstreetmap.org/search?${nomParams.toString()}`, {
      signal,
      headers: { Accept: 'application/json' },
    });

    if (res.ok) {
      const list = await res.json();
      const results = deduplicatePlaces((Array.isArray(list) ? list : []).map(formatNominatimItem));
      const payload = { results, provider: 'nominatim', failed: false, errorMessage: '' };
      if (results.length > 0) {
        destinationSearchCache.set(cacheKey, payload);
      }
      return payload;
    }
    anyError = true;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    anyError = true;
  }

  if (anyError) {
    return {
      results: [],
      provider: null,
      failed: true,
      errorMessage: 'Destination search is temporarily unavailable. Tap the map to pin your destination or type it manually.',
    };
  }

  return { results: [], provider: null, failed: false, errorMessage: '' };
}

/** Backwards-compatible wrapper returning just the array of results. */
export async function searchDestinationSuggestions(query, stationCode, signal) {
  try {
    const out = await searchDestinations(query, stationCode, signal);
    return out.results;
  } catch {
    return [];
  }
}

/**
 * Reverse-geocodes a clicked/dragged map marker coordinate into a real place name.
 * Uses Nominatim (throttled) first, then Photon as fallback. Never invents fake names.
 */
export async function reverseGeocodeDestination(lat, lng, signal) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) {
    return { name: '', subtitle: '', failed: true };
  }

  const cacheKey = `${nLat.toFixed(4)},${nLng.toFixed(4)}`;
  if (reverseGeocodeCache.has(cacheKey)) {
    return reverseGeocodeCache.get(cacheKey);
  }

  // 1. Nominatim reverse (throttled)
  try {
    await throttleNominatim();
    if (signal?.aborted) {
      const abortErr = new Error('Reverse geocode cancelled');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(nLat)}&lon=${encodeURIComponent(nLng)}&format=jsonv2&addressdetails=1`,
      { signal, headers: { Accept: 'application/json' } }
    );
    if (res.ok) {
      const data = await res.json();
      const formatted = formatNominatimItem(data);
      if (formatted) {
        const result = { name: formatted.name, subtitle: formatted.subtitle, failed: false };
        reverseGeocodeCache.set(cacheKey, result);
        return result;
      }
    }
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
  }

  // 2. Photon reverse fallback
  try {
    const res = await fetch(
      `https://photon.komoot.io/reverse?lat=${encodeURIComponent(nLat)}&lon=${encodeURIComponent(nLng)}`,
      { signal, headers: { Accept: 'application/json' } }
    );
    if (res.ok) {
      const geo = await res.json();
      const formatted = normalizePhotonFeature(geo?.features?.[0]);
      if (formatted) {
        const result = { name: formatted.name, subtitle: formatted.subtitle, failed: false };
        reverseGeocodeCache.set(cacheKey, result);
        return result;
      }
    }
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
  }

  return { name: '', subtitle: '', failed: true };
}
