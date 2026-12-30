/**
 * RailMates - Database & RPC API Layer
 * ============================================================
 * All reads and writes go straight to Supabase PostgreSQL
 * protected by Row Level Security (RLS) and atomic RPC functions.
 * No fake passengers, no fake groups, no fake responses.
 */

import { APP_CONFIG } from './config.js';
import { haversineDistanceKm } from './matching.js';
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

// ---------- DESTINATION SEARCH & REVERSE GEOCODING (OpenStreetMap: Nominatim primary + Photon fallback) ----------

const SEARCH_CACHE_KEY = 'railmates_dest_search_v2';
const MAX_CACHE_ENTRIES = 100;
const MAX_SEARCH_RESULTS = 8;
const NOMINATIM_MIN_INTERVAL_MS = 1100; // Respect Nominatim public policy (max 1 req/sec)
const NOMINATIM_TIMEOUT_MS = 5500;
const PHOTON_TIMEOUT_MS = 2200;
const PROVIDER_COOLDOWN_MS = 60_000;
const NOMINATIM_RATE_LIMIT_COOLDOWN_MS = 15_000;

const destinationSearchCache = new Map();
const reverseGeocodeCache = new Map();
let searchCacheHydrated = false;
let lastNominatimCallAt = 0;
let photonDownUntil = 0;
let nominatimDownUntil = 0;

function createAbortError(message = 'Search cancelled') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function createTimeoutError(message = 'Request timed out') {
  const err = new Error(message);
  err.name = 'TimeoutError';
  return err;
}

function safeSessionStorage() {
  try {
    if (typeof sessionStorage !== 'undefined') return sessionStorage;
  } catch {
    // Storage may be disabled in strict privacy modes or unavailable in Node
  }
  return null;
}

function hydrateSearchCache() {
  if (searchCacheHydrated) return;
  searchCacheHydrated = true;
  const storage = safeSessionStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(SEARCH_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    for (const entry of parsed.slice(-MAX_CACHE_ENTRIES)) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && entry[1] && Array.isArray(entry[1].results)) {
        destinationSearchCache.set(entry[0], entry[1]);
      }
    }
  } catch {
    // Ignore corrupted sessionStorage cache
  }
}

function persistSearchCache() {
  const storage = safeSessionStorage();
  if (!storage) return;
  try {
    const entries = Array.from(destinationSearchCache.entries()).slice(-MAX_CACHE_ENTRIES);
    storage.setItem(SEARCH_CACHE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore quota errors
  }
}

function setLruCache(map, key, value, persist = false) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
  if (persist) persistSearchCache();
}

function getLruCache(map, key) {
  if (!map.has(key)) return null;
  const value = map.get(key);
  map.delete(key);
  map.set(key, value);
  return value;
}

/** Resets geocoding caches and provider cooldown timers (used by unit tests). */
export function resetGeocodingState() {
  destinationSearchCache.clear();
  reverseGeocodeCache.clear();
  searchCacheHydrated = true;
  lastNominatimCallAt = 0;
  photonDownUntil = 0;
  nominatimDownUntil = 0;
  const storage = safeSessionStorage();
  if (storage) {
    try {
      storage.removeItem(SEARCH_CACHE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4500) {
  const externalSignal = options.signal;
  if (externalSignal?.aborted) {
    throw createAbortError();
  }

  const controller = new AbortController();
  let didTimeout = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (didTimeout && !externalSignal?.aborted) {
      throw createTimeoutError(`Request timed out after ${timeoutMs}ms`);
    }
    if (externalSignal?.aborted || err?.name === 'AbortError') {
      throw createAbortError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function throttleNominatim(signal) {
  if (signal?.aborted) throw createAbortError();
  const waitMs = Math.max(0, lastNominatimCallAt + NOMINATIM_MIN_INTERVAL_MS - Date.now());
  if (waitMs > 0) {
    await new Promise((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(createAbortError());
      };
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, waitMs);
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }
  if (signal?.aborted) throw createAbortError();
  lastNominatimCallAt = Date.now();
}

export function levenshteinDistance(a, b) {
  const s1 = String(a || '').toLowerCase().trim();
  const s2 = String(b || '').toLowerCase().trim();
  if (s1 === s2) return 0;
  if (!s1.length) return s2.length;
  if (!s2.length) return s1.length;

  let prev = new Array(s2.length + 1);
  let curr = new Array(s2.length + 1);
  for (let j = 0; j <= s2.length; j += 1) prev[j] = j;

  for (let i = 1; i <= s1.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= s2.length; j += 1) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[s2.length];
}

function normalizeSearchText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value) {
  return normalizeSearchText(value)
    .split(' ')
    .filter((token) => token.length >= 2);
}

function tokenSimilarity(a, b) {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

/**
 * Computes a short root query for Nominatim whole-word fallback when a single
 * word query (e.g., typo like "Navrangpua" or "Sayajigun") returns no matches.
 */
export function buildFuzzyPrefixQuery(query) {
  const cleaned = normalizeSearchText(query);
  if (!cleaned || cleaned.includes(' ') || cleaned.length < 6) return '';
  const stemLength = Math.max(4, Math.min(cleaned.length - 3, Math.round(cleaned.length * 0.65)));
  const stem = cleaned.slice(0, stemLength);
  return stem.length >= 4 && stem !== cleaned ? stem : '';
}

/**
 * Scores a real OSM destination against the user's query and selected station.
 * Prioritizes exact/prefix/fuzzy relevance and nearby locations without hiding
 * valid destinations outside the station's city.
 */
export function scoreDestinationMatch(item, query, station = null) {
  if (!item) return { score: -1, textScore: 0, distanceKm: null };

  const normQuery = normalizeSearchText(query);
  const normName = normalizeSearchText(item.name);
  const normFull = normalizeSearchText(`${item.name} ${item.subtitle || ''} ${item.displayName || ''}`);
  const queryTokens = tokenize(query);
  const nameTokens = tokenize(item.name);
  const fullTokens = tokenize(`${item.name} ${item.subtitle || ''} ${item.displayName || ''}`);

  let textScore = 0;

  if (normQuery && normName === normQuery) {
    textScore = 100;
  } else if (normQuery && normName.startsWith(normQuery)) {
    textScore = 75;
  } else if (normQuery && normName.includes(normQuery)) {
    textScore = 52;
  } else if (queryTokens.length > 0) {
    let exactTokenHits = 0;
    let fuzzyScoreSum = 0;

    for (const qTok of queryTokens) {
      if (nameTokens.some((nTok) => nTok === qTok || nTok.startsWith(qTok))) {
        exactTokenHits += 1;
        fuzzyScoreSum += 1;
        continue;
      }

      if (fullTokens.some((fTok) => fTok === qTok || fTok.startsWith(qTok))) {
        exactTokenHits += 0.6;
        fuzzyScoreSum += 0.7;
        continue;
      }

      let bestSim = 0;
      for (const nTok of nameTokens) {
        bestSim = Math.max(bestSim, tokenSimilarity(qTok, nTok));
      }
      for (const fTok of fullTokens) {
        bestSim = Math.max(bestSim, tokenSimilarity(qTok, fTok) * 0.85);
      }

      if (bestSim >= 0.62) {
        fuzzyScoreSum += bestSim;
      }
    }

    const nameSim = normName ? tokenSimilarity(normQuery, normName) : 0;
    const tokenRatio = fuzzyScoreSum / queryTokens.length;
    const hitBonus = exactTokenHits === queryTokens.length ? 34 : (exactTokenHits / queryTokens.length) * 26;
    textScore = Math.max(hitBonus, tokenRatio * 42, nameSim >= 0.65 ? nameSim * 48 : 0);

    if (normQuery && normFull.includes(normQuery) && textScore < 26) {
      textScore = 26;
    }
  }

  let proximityScore = 0;
  let distanceKm = null;
  if (station && Number.isFinite(station.latitude) && Number.isFinite(station.longitude)) {
    distanceKm = haversineDistanceKm(station.latitude, station.longitude, item.lat, item.lng);
    if (distanceKm !== null) {
      if (distanceKm <= 15) proximityScore += 20;
      else if (distanceKm <= 35) proximityScore += 12;
      else if (distanceKm <= 60) proximityScore += 6;
    }
    const cityNorm = normalizeSearchText(station.city);
    if (cityNorm && normFull.includes(cityNorm)) {
      proximityScore += 8;
    }
  }

  return {
    score: textScore + proximityScore,
    textScore,
    distanceKm,
  };
}

/**
 * Deduplicates by normalized name + rounded coordinates (keeping the highest-scoring entry),
 * ranks by relevance + proximity to the selected station, and limits to 8 results.
 */
export function rankAndDeduplicatePlaces(items, query, station = null, limit = MAX_SEARCH_RESULTS) {
  const byKey = new Map();

  for (const item of items) {
    if (!item || !Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
    const key = `${normalizeSearchText(item.name)}|${item.lat.toFixed(3)}|${item.lng.toFixed(3)}`;
    const scored = scoreDestinationMatch(item, query, station);
    const existing = byKey.get(key);
    if (!existing || scored.score > existing.score) {
      byKey.set(key, {
        item: {
          ...item,
          ...(scored.distanceKm !== null ? { distanceKm: scored.distanceKm } : {}),
        },
        score: scored.score,
        textScore: scored.textScore,
        distanceKm: scored.distanceKm,
      });
    }
  }

  return Array.from(byKey.values())
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const dA = a.distanceKm ?? Number.POSITIVE_INFINITY;
      const dB = b.distanceKm ?? Number.POSITIVE_INFINITY;
      return dA - dB;
    })
    .slice(0, limit)
    .map((entry) => entry.item);
}

function findCachedFuzzyMatches(query, station) {
  hydrateSearchCache();
  const candidates = [];
  const normQuery = normalizeSearchText(query);

  for (const cachedPayload of destinationSearchCache.values()) {
    for (const item of cachedPayload.results || []) {
      const normName = normalizeSearchText(item.name);
      const editDist = normQuery.length <= 16 && normName.length <= 20
        ? levenshteinDistance(normQuery, normName)
        : 99;
      const { textScore } = scoreDestinationMatch(item, query, station);
      if (textScore >= 26 || editDist <= 2) {
        candidates.push(item);
      }
    }
  }

  return rankAndDeduplicatePlaces(candidates, query, station, MAX_SEARCH_RESULTS);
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

async function fetchNominatimSearch(queryText, station, signal) {
  await throttleNominatim(signal);

  const nomParams = new URLSearchParams({
    q: queryText,
    format: 'jsonv2',
    addressdetails: '1',
    limit: '10',
    countrycodes: 'in',
  });
  if (station?.searchViewbox) {
    nomParams.set('viewbox', station.searchViewbox.join(','));
    nomParams.set('bounded', '0'); // Softly prioritize station city while allowing outside-city places
  }

  const res = await fetchWithTimeout(
    `https://nominatim.openstreetmap.org/search?${nomParams.toString()}`,
    { signal, headers: { Accept: 'application/json' } },
    NOMINATIM_TIMEOUT_MS
  );

  if (res.status === 429 || res.status === 403) {
    nominatimDownUntil = Date.now() + NOMINATIM_RATE_LIMIT_COOLDOWN_MS;
    const err = new Error(`Nominatim HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  if (!res.ok) {
    throw new Error(`Nominatim HTTP ${res.status}`);
  }

  const list = await res.json();
  return (Array.isArray(list) ? list : []).map(formatNominatimItem).filter(Boolean);
}

async function fetchPhotonSearch(queryText, station, signal) {
  const photonParams = new URLSearchParams({
    q: queryText,
    limit: '10',
  });
  if (station) {
    photonParams.set('lat', String(station.latitude));
    photonParams.set('lon', String(station.longitude));
  }

  const res = await fetchWithTimeout(
    `https://photon.komoot.io/api/?${photonParams.toString()}`,
    { signal, headers: { Accept: 'application/json' } },
    PHOTON_TIMEOUT_MS
  );

  if (!res.ok) {
    throw new Error(`Photon HTTP ${res.status}`);
  }

  const geo = await res.json();
  const features = Array.isArray(geo?.features) ? geo.features : [];
  return features.map(normalizePhotonFeature).filter(Boolean);
}

/**
 * Searches real OpenStreetMap destinations prioritized around the selected station.
 * Primary: Nominatim (throttled <= 1 req/sec, bounded=0 soft station bias, timeout-safe).
 * Fallback A: Photon (soft lat/lon bias, 60s circuit-breaker cooldown if unreachable).
 * Fallback B: Instant fuzzy match over cached real OSM results, then 1 shortened-stem
 *             Nominatim lookup for typos/incomplete single-word queries.
 * Never returns fake or hardcoded destinations.
 */
export async function searchDestinations(query, stationCode, signal) {
  if (!APP_CONFIG.enableDestinationGeocoding) {
    return {
      results: [],
      provider: null,
      failed: false,
      timedOut: false,
      errorMessage: '',
      isFuzzyMatch: false,
      fromCache: false,
    };
  }

  const trimmed = String(query || '').trim();
  if (trimmed.length < 3) {
    return {
      results: [],
      provider: null,
      failed: false,
      timedOut: false,
      errorMessage: '',
      isFuzzyMatch: false,
      fromCache: false,
    };
  }

  hydrateSearchCache();
  const station = getStationByCode(stationCode);
  const cacheKey = `${station?.code || 'ALL'}|${normalizeSearchText(trimmed)}`;
  const cached = getLruCache(destinationSearchCache, cacheKey);
  if (cached) {
    return { ...cached, fromCache: true };
  }

  let anyError = false;
  let anyTimeout = false;
  let nominatimSucceeded = false;

  // 1. Primary: Nominatim (fast direct search with soft viewbox bias around selected station)
  if (Date.now() >= nominatimDownUntil) {
    try {
      const items = await fetchNominatimSearch(trimmed, station, signal);
      nominatimSucceeded = true;
      const results = rankAndDeduplicatePlaces(items, trimmed, station, MAX_SEARCH_RESULTS);
      if (results.length > 0) {
        const payload = {
          results,
          provider: 'nominatim',
          failed: false,
          timedOut: false,
          errorMessage: '',
          isFuzzyMatch: false,
          fromCache: false,
        };
        setLruCache(destinationSearchCache, cacheKey, payload, true);
        return payload;
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      if (err?.name === 'TimeoutError') anyTimeout = true;
      anyError = true;
    }
  } else {
    anyError = true;
  }

  // 2. Fallback A: Photon (soft lat/lon bias — NO hard bbox — skipped when in cooldown)
  if (Date.now() >= photonDownUntil) {
    try {
      const items = await fetchPhotonSearch(trimmed, station, signal);
      const results = rankAndDeduplicatePlaces(items, trimmed, station, MAX_SEARCH_RESULTS);
      if (results.length > 0) {
        const payload = {
          results,
          provider: 'photon',
          failed: false,
          timedOut: false,
          errorMessage: '',
          isFuzzyMatch: false,
          fromCache: false,
        };
        setLruCache(destinationSearchCache, cacheKey, payload, true);
        return payload;
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      photonDownUntil = Date.now() + PROVIDER_COOLDOWN_MS;
      if (err?.name === 'TimeoutError') anyTimeout = true;
      anyError = true;
    }
  }

  // 3. Fallback B: Instant fuzzy match against already-cached real OSM results
  const cachedFuzzy = findCachedFuzzyMatches(trimmed, station);
  if (cachedFuzzy.length > 0) {
    return {
      results: cachedFuzzy,
      provider: 'cache',
      failed: false,
      timedOut: false,
      errorMessage: '',
      isFuzzyMatch: true,
      fromCache: true,
    };
  }

  // 4. Fallback C: Single shortened-stem Nominatim query for typos/incomplete words (e.g., "Navrangpua" -> "Navrang")
  const stemQuery = buildFuzzyPrefixQuery(trimmed);
  if (stemQuery && nominatimSucceeded && Date.now() >= nominatimDownUntil) {
    try {
      const stemItems = await fetchNominatimSearch(stemQuery, station, signal);
      const relevant = stemItems.filter((item) => {
        const { textScore } = scoreDestinationMatch(item, trimmed, station);
        return textScore >= 20;
      });
      const results = rankAndDeduplicatePlaces(relevant, trimmed, station, MAX_SEARCH_RESULTS);
      if (results.length > 0) {
        const payload = {
          results,
          provider: 'nominatim',
          failed: false,
          timedOut: false,
          errorMessage: '',
          isFuzzyMatch: true,
          fromCache: false,
        };
        setLruCache(destinationSearchCache, cacheKey, payload, true);
        return payload;
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      if (err?.name === 'TimeoutError') anyTimeout = true;
      anyError = true;
    }
  }

  if (anyError && !nominatimSucceeded) {
    return {
      results: [],
      provider: null,
      failed: true,
      timedOut: anyTimeout,
      errorMessage: anyTimeout
        ? 'Search is taking longer than expected. Tap Retry or pin your destination directly on the map.'
        : 'Destination search is temporarily unavailable. Tap Retry or pin your destination on the map.',
      isFuzzyMatch: false,
      fromCache: false,
    };
  }

  return {
    results: [],
    provider: nominatimSucceeded ? 'nominatim' : null,
    failed: false,
    timedOut: false,
    errorMessage: '',
    isFuzzyMatch: false,
    fromCache: false,
  };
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
 * Uses Nominatim (throttled, timeout-safe) first, then Photon as fallback. Never invents fake names.
 */
export async function reverseGeocodeDestination(lat, lng, signal) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) {
    return { name: '', subtitle: '', failed: true };
  }

  const cacheKey = `${nLat.toFixed(4)},${nLng.toFixed(4)}`;
  const cached = getLruCache(reverseGeocodeCache, cacheKey);
  if (cached) return cached;

  // 1. Nominatim reverse (throttled, timeout-safe)
  if (Date.now() >= nominatimDownUntil) {
    try {
      await throttleNominatim(signal);
      const res = await fetchWithTimeout(
        `https://nominatim.openstreetmap.org/reverse?lat=${encodeURIComponent(nLat)}&lon=${encodeURIComponent(nLng)}&format=jsonv2&addressdetails=1`,
        { signal, headers: { Accept: 'application/json' } },
        NOMINATIM_TIMEOUT_MS
      );
      if (res.status === 429 || res.status === 403) {
        nominatimDownUntil = Date.now() + NOMINATIM_RATE_LIMIT_COOLDOWN_MS;
      } else if (res.ok) {
        const data = await res.json();
        const formatted = formatNominatimItem(data);
        if (formatted) {
          const result = { name: formatted.name, subtitle: formatted.subtitle, failed: false };
          setLruCache(reverseGeocodeCache, cacheKey, result);
          return result;
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
    }
  }

  // 2. Photon reverse fallback (skipped during cooldown)
  if (Date.now() >= photonDownUntil) {
    try {
      const res = await fetchWithTimeout(
        `https://photon.komoot.io/reverse?lat=${encodeURIComponent(nLat)}&lon=${encodeURIComponent(nLng)}`,
        { signal, headers: { Accept: 'application/json' } },
        PHOTON_TIMEOUT_MS
      );
      if (res.ok) {
        const geo = await res.json();
        const formatted = normalizePhotonFeature(geo?.features?.[0]);
        if (formatted) {
          const result = { name: formatted.name, subtitle: formatted.subtitle, failed: false };
          setLruCache(reverseGeocodeCache, cacheKey, result);
          return result;
        }
      } else {
        photonDownUntil = Date.now() + PROVIDER_COOLDOWN_MS;
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      photonDownUntil = Date.now() + PROVIDER_COOLDOWN_MS;
    }
  }

  return { name: '', subtitle: '', failed: true };
}

