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

// ---------- DESTINATION SEARCH (OpenStreetMap Nominatim, Map-Ready, No Map UI) ----------

/**
 * Searches real places around the selected station using OpenStreetMap Nominatim.
 * Always optional: users can type ANY destination freely even if offline.
 * Stores name, latitude, and longitude so Leaflet + OpenStreetMap can drop right in later.
 */
export async function searchDestinationSuggestions(query, stationCode, signal) {
  if (!APP_CONFIG.enableDestinationGeocoding) return [];
  const trimmed = String(query || '').trim();
  if (trimmed.length < 3) return [];

  const station = getStationByCode(stationCode);
  const params = new URLSearchParams({
    q: station ? `${trimmed}, ${station.city}, Gujarat, India` : `${trimmed}, Gujarat, India`,
    format: 'jsonv2',
    addressdetails: '1',
    limit: '5',
    countrycodes: 'in',
  });

  if (station?.searchViewbox) {
    params.set('viewbox', station.searchViewbox.join(','));
    params.set('bounded', '0');
  }

  try {
    const response = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
      signal,
      headers: {
        Accept: 'application/json',
      },
    });
    if (!response.ok) return [];
    const results = await response.json();
    if (!Array.isArray(results)) return [];

    return results.map((item) => {
      const shortName = item.name || String(item.display_name || '').split(',')[0].trim();
      const subtitleParts = String(item.display_name || '')
        .split(',')
        .slice(1, 4)
        .map((part) => part.trim())
        .filter(Boolean);
      return {
        name: shortName,
        displayName: item.display_name || shortName,
        subtitle: subtitleParts.join(', '),
        lat: Number(item.lat),
        lng: Number(item.lon),
      };
    });
  } catch {
    return [];
  }
}
