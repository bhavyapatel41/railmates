/**
 * RailMates - Pure Matching Helpers
 * ============================================================
 * Implements the exact matching rules:
 * 1. Same arrival station (MANDATORY - never matches different stations!)
 * 2. Same or nearby destination (normalized exact, area substring, or <= 5 km Haversine)
 * 3. Compatible arrival date & time window
 * 4. Available group capacity
 * 5. Luggage compatibility advisory
 *
 * Note: The authoritative query runs in PostgreSQL via search_matching_groups()
 * inside supabase/schema.sql. These helpers provide clean labels, compatibility
 * checks, and unit-testable pure logic.
 */

import { APP_CONFIG } from './config.js';

export function normalizeText(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  if (
    lat1 === null || lat1 === undefined ||
    lng1 === null || lng1 === undefined ||
    lat2 === null || lat2 === undefined ||
    lng2 === null || lng2 === undefined
  ) {
    return null;
  }

  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371.0;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.asin(Math.min(1, Math.sqrt(a)));
  return Math.round(R * c * 10) / 10;
}

export function getTimeDiffMinutes(dateA, timeA, dateB, timeB) {
  const safeTimeA = String(timeA || '00:00').slice(0, 5);
  const safeTimeB = String(timeB || '00:00').slice(0, 5);
  const a = new Date(`${dateA}T${safeTimeA}:00`);
  const b = new Date(`${dateB}T${safeTimeB}:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return Infinity;
  return Math.round(Math.abs(a.getTime() - b.getTime()) / 60000);
}

export function evaluateDestinationMatch(journey, group, radiusKm = APP_CONFIG.destinationMatchRadiusKm) {
  const a = normalizeText(journey.destination_name);
  const b = normalizeText(group.destination_name);

  if (a && b && a === b) {
    return { matched: true, type: 'exact', distanceKm: 0 };
  }

  const distanceKm = haversineDistanceKm(
    journey.destination_lat,
    journey.destination_lng,
    group.destination_lat,
    group.destination_lng
  );
  if (distanceKm !== null && distanceKm <= radiusKm) {
    return { matched: true, type: 'nearby', distanceKm };
  }

  if (a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a))) {
    return { matched: true, type: 'same_area', distanceKm };
  }

  return { matched: false, type: 'none', distanceKm };
}

export function evaluateLuggageCompatibility(journeyLuggage, groupLuggage, totalSeatsAfterJoin) {
  if (journeyLuggage === 'heavy' && groupLuggage === 'heavy' && totalSeatsAfterJoin >= 4) {
    return {
      compatible: true,
      note: 'Both have heavy luggage — a larger auto or taxi may be more comfortable.',
    };
  }
  if (journeyLuggage === 'heavy' || groupLuggage === 'heavy') {
    return {
      compatible: true,
      note: 'Includes heavy luggage — check boot space when arranging your ride.',
    };
  }
  return {
    compatible: true,
    note: 'Luggage looks easy to share.',
  };
}

/**
 * Pure reference evaluator matching the SQL RPC logic.
 */
export function isGroupCompatible(journey, group, options = {}) {
  const radiusKm = options.radiusKm ?? APP_CONFIG.destinationMatchRadiusKm;
  const maxWindow = Math.max(
    options.windowMinutes ?? APP_CONFIG.defaultTimeWindowMinutes,
    (Number(journey.waiting_flexibility) || 0) + 60
  );

  // Rule 1: Same arrival station (mandatory)
  if (!journey.arrival_station_code || journey.arrival_station_code !== group.arrival_station_code) {
    return { compatible: false, reason: 'different_station' };
  }

  // Rule 2: Group must not be closed
  if (group.status === 'closed') {
    return { compatible: false, reason: 'closed' };
  }

  // Rule 3: Compatible date & time window
  const diffMin = getTimeDiffMinutes(
    journey.arrival_date,
    journey.arrival_time,
    group.arrival_date,
    group.arrival_time
  );
  if (diffMin > maxWindow) {
    return { compatible: false, reason: 'time_mismatch', timeDiffMinutes: diffMin };
  }

  // Rule 4: Same or nearby destination
  const dest = evaluateDestinationMatch(journey, group, radiusKm);
  if (!dest.matched) {
    return { compatible: false, reason: 'destination_mismatch', distanceKm: dest.distanceKm };
  }

  // Rule 5: Available capacity
  const filled = Number(group.filled_seats) || 0;
  const maxCap = Number(group.max_capacity) || APP_CONFIG.defaultMaxGroupCapacity;
  const available = Math.max(0, maxCap - filled);
  const partySize = Number(journey.passenger_count) || 1;
  const fitsParty = available >= partySize;

  if (!fitsParty && !group.is_member) {
    return { compatible: false, reason: 'full', availableSeats: available };
  }

  const luggageCheck = evaluateLuggageCompatibility(journey.luggage, group.luggage_level, filled + partySize);

  return {
    compatible: true,
    matchType: dest.type,
    distanceKm: dest.distanceKm,
    timeDiffMinutes: diffMin,
    availableSeats: available,
    fitsParty,
    luggageNote: luggageCheck.note,
  };
}

export function getMatchBadgeLabel(matchType, distanceKm) {
  if (matchType === 'exact') return 'Exact destination';
  if (matchType === 'nearby' && distanceKm !== null && distanceKm !== undefined) {
    return `${distanceKm} km away`;
  }
  if (matchType === 'same_area') return 'Same area';
  return 'Nearby';
}
