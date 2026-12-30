import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getActiveStations,
  isSupportedStationCode,
  getMeetingPointsForStation,
} from '../js/stations.js';
import {
  evaluateDestinationMatch,
  haversineDistanceKm,
  isGroupCompatible,
} from '../js/matching.js';
import {
  validateCreateGroupForm,
  validateJourneyDetails,
  validateSignupForm,
  validateUpdateGroupForm,
} from '../js/validation.js';
import { SUPABASE_CONFIG, isSupabaseConfigured } from '../js/config.js';
import { getSafeRedirectUrl } from '../js/ui.js';
import {
  buildFuzzyPrefixQuery,
  formatNominatimItem,
  isDateCompatibleForJoin,
  levenshteinDistance,
  normalizeLatLngPair,
  normalizePhotonFeature,
  rankAndDeduplicatePlaces,
  resetGeocodingState,
  scoreDestinationMatch,
  searchDestinations,
} from '../js/api.js';
import { formatAuthOrDbError } from '../js/supabaseClient.js';

test('supports ONLY ADI, SBI, and BRC stations', () => {
  const codes = getActiveStations().map((s) => s.code);
  assert.deepEqual(codes, ['ADI', 'SBI', 'BRC']);
  assert.equal(isSupportedStationCode('ADI'), true);
  assert.equal(isSupportedStationCode('sbi'), true);
  assert.equal(isSupportedStationCode('BRC'), true);
  assert.equal(isSupportedStationCode('ST'), false);
  assert.equal(isSupportedStationCode('NDLS'), false);
});

test('each supported station has 3 preset meeting points', () => {
  for (const code of ['ADI', 'SBI', 'BRC']) {
    const pts = getMeetingPointsForStation(code);
    assert.equal(pts.length, 3);
  }
});

test('config never uses a service_role secret key', () => {
  assert.equal(typeof isSupabaseConfigured(), 'boolean');
  assert.equal(String(SUPABASE_CONFIG.anonKey).includes('service_role'), false);
  assert.equal(String(SUPABASE_CONFIG.anonKey).startsWith('sb_secret_'), false);
});

test('signup validation catches weak password, mismatch, and invalid email', () => {
  const bad = validateSignupForm({
    fullName: 'A',
    email: 'not-an-email',
    password: 'short',
    confirmPassword: 'different',
  });
  assert.ok(bad.fullName);
  assert.ok(bad.email);
  assert.ok(bad.password);
  assert.ok(bad.confirmPassword);

  const ok = validateSignupForm({
    fullName: 'Aarav Patel',
    email: 'aarav@example.com',
    password: 'Password12',
    confirmPassword: 'Password12',
  });
  assert.deepEqual(ok, {});
});

test('journey validation requires train number for inside_train and rejects unsupported stations', () => {
  const missingTrain = validateJourneyDetails({
    journey_type: 'inside_train',
    train_number: '',
    arrival_station_code: 'ADI',
    arrival_date: '2026-12-30',
    arrival_time: '14:30',
    waiting_flexibility: 20,
  });
  assert.ok(missingTrain.train_number);

  const badStation = validateJourneyDetails({
    journey_type: 'on_platform',
    train_number: null,
    arrival_station_code: 'NDLS',
    arrival_date: '2026-12-30',
    arrival_time: '14:30',
    waiting_flexibility: 30,
  });
  assert.ok(badStation.arrival_station_code);

  const validPlatform = validateJourneyDetails({
    journey_type: 'on_platform',
    train_number: null,
    arrival_station_code: 'BRC',
    arrival_date: '2026-12-30',
    arrival_time: '14:30',
    waiting_flexibility: 20,
  });
  assert.deepEqual(validPlatform, {});
});

test('create group validation requires custom text when meeting point is Other', () => {
  const missingCustom = validateCreateGroupForm({
    meetingPoint: 'Other',
    customMeetingPoint: ' ',
    maxCapacity: 4,
    myPassengers: 1,
    note: '',
  });
  assert.ok(missingCustom.customMeetingPoint);

  const tooSmall = validateCreateGroupForm({
    meetingPoint: 'Prepaid Auto Stand',
    customMeetingPoint: '',
    maxCapacity: 2,
    myPassengers: 3,
    note: '',
  });
  assert.ok(tooSmall.maxCapacity);

  const valid = validateCreateGroupForm({
    meetingPoint: 'Other',
    customMeetingPoint: 'Outside Platform 1 tea stall',
    maxCapacity: 4,
    myPassengers: 2,
    note: 'Carrying blue cabin bag',
  });
  assert.deepEqual(valid, {});
});

test('matching NEVER pairs different arrival stations', () => {
  const journey = {
    arrival_station_code: 'ADI',
    arrival_date: '2026-12-30',
    arrival_time: '10:00',
    destination_name: 'Navrangpura',
    destination_lat: 23.0373,
    destination_lng: 72.5612,
    passenger_count: 1,
    luggage: 'medium',
    waiting_flexibility: 20,
  };
  const differentStationGroup = {
    ...journey,
    arrival_station_code: 'SBI',
    filled_seats: 1,
    max_capacity: 4,
    luggage_level: 'light',
    status: 'open',
  };
  const res = isGroupCompatible(journey, differentStationGroup);
  assert.equal(res.compatible, false);
  assert.equal(res.reason, 'different_station');
});

test('matching supports exact name, area substring, and nearby Haversine coordinates', () => {
  const dist = haversineDistanceKm(23.0373, 72.5612, 23.0469, 72.5317); // Navrangpura -> Vastrapur (~3.2 km)
  assert.ok(dist !== null && dist > 2 && dist < 4.5);

  const exact = evaluateDestinationMatch(
    { destination_name: 'Navrangpura' },
    { destination_name: '  navrangpura  ' }
  );
  assert.equal(exact.matched, true);
  assert.equal(exact.type, 'exact');

  const nearby = evaluateDestinationMatch(
    { destination_name: 'Navrangpura', destination_lat: 23.0373, destination_lng: 72.5612 },
    { destination_name: 'Vastrapur', destination_lat: 23.0469, destination_lng: 72.5317 }
  );
  assert.equal(nearby.matched, true);
  assert.equal(nearby.type, 'nearby');

  const area = evaluateDestinationMatch(
    { destination_name: 'LD College Navrangpura' },
    { destination_name: 'Navrangpura' }
  );
  assert.equal(area.matched, true);
  assert.equal(area.type, 'same_area');

  const far = evaluateDestinationMatch(
    { destination_name: 'Maninagar', destination_lat: 22.9962, destination_lng: 72.6003 },
    { destination_name: 'Bopal', destination_lat: 23.0338, destination_lng: 72.4634 }
  );
  assert.equal(far.matched, false);
});

test('matching enforces available capacity and time compatibility', () => {
  const baseJourney = {
    arrival_station_code: 'ADI',
    arrival_date: '2026-12-30',
    arrival_time: '10:00',
    destination_name: 'Navrangpura',
    passenger_count: 2,
    luggage: 'medium',
    waiting_flexibility: 20,
  };

  const fullForTwo = {
    arrival_station_code: 'ADI',
    arrival_date: '2026-12-30',
    arrival_time: '10:15',
    destination_name: 'Navrangpura',
    filled_seats: 3,
    max_capacity: 4,
    luggage_level: 'light',
    status: 'open',
  };
  assert.equal(isGroupCompatible(baseJourney, fullForTwo).compatible, false);
  assert.equal(isGroupCompatible(baseJourney, fullForTwo).reason, 'full');

  const tooLate = {
    ...fullForTwo,
    arrival_time: '15:00',
    filled_seats: 1,
  };
  assert.equal(isGroupCompatible(baseJourney, tooLate).compatible, false);
  assert.equal(isGroupCompatible(baseJourney, tooLate).reason, 'time_mismatch');

  const goodMatch = {
    ...fullForTwo,
    filled_seats: 2,
  };
  const ok = isGroupCompatible(baseJourney, goodMatch);
  assert.equal(ok.compatible, true);
  assert.equal(ok.availableSeats, 2);
  assert.equal(ok.fitsParty, true);
});

test('safe redirect blocks external open redirects', () => {
  assert.equal(getSafeRedirectUrl('dashboard.html'), 'dashboard.html');
  assert.equal(getSafeRedirectUrl('results.html?journeyId=123'), 'results.html?journeyId=123');
  assert.equal(getSafeRedirectUrl('https://evil.example'), 'dashboard.html');
  assert.equal(getSafeRedirectUrl('//evil.example'), 'dashboard.html');
});

test('update group validation mirrors update_group_details_atomic rules', () => {
  const missingCustom = validateUpdateGroupForm({
    meetingPoint: 'Other',
    customMeetingPoint: 'A',
    note: '',
    status: 'open',
  });
  assert.ok(missingCustom.customMeetingPoint);

  const badStatus = validateUpdateGroupForm({
    meetingPoint: 'Prepaid Auto Stand',
    customMeetingPoint: '',
    note: 'Near pillar 4',
    status: 'full',
  });
  assert.ok(badStatus.status);

  const longNote = validateUpdateGroupForm({
    meetingPoint: 'Prepaid Auto Stand',
    customMeetingPoint: '',
    note: 'x'.repeat(241),
    status: 'closed',
  });
  assert.ok(longNote.note);

  const valid = validateUpdateGroupForm({
    meetingPoint: 'Other',
    customMeetingPoint: 'Outside Platform 1 Gate 2',
    note: 'Wearing red cap',
    status: 'open',
  });
  assert.deepEqual(valid, {});
});

test('normalizeLatLngPair enforces paired valid coordinates or both null', () => {
  assert.deepEqual(normalizeLatLngPair(23.0258, 72.6003), { lat: 23.0258, lng: 72.6003 });
  assert.deepEqual(normalizeLatLngPair(23.0258, null), { lat: null, lng: null });
  assert.deepEqual(normalizeLatLngPair('', 72.6003), { lat: null, lng: null });
  assert.deepEqual(normalizeLatLngPair(95, 72.6003), { lat: null, lng: null });
  assert.deepEqual(normalizeLatLngPair(23.0258, -190), { lat: null, lng: null });
});

test('isDateCompatibleForJoin allows same or ±1 day only', () => {
  assert.equal(isDateCompatibleForJoin('2026-12-30', '2026-12-30'), true);
  assert.equal(isDateCompatibleForJoin('2026-12-30', '2026-12-31'), true);
  assert.equal(isDateCompatibleForJoin('2026-12-30', '2026-12-29'), true);
  assert.equal(isDateCompatibleForJoin('2026-12-30', '2027-01-01'), false);
  assert.equal(isDateCompatibleForJoin('2026-12-30', '2026-12-27'), false);
});

test('formatAuthOrDbError gives friendly guidance for PGRST205 and auth errors', () => {
  const missingSchema = formatAuthOrDbError({
    code: 'PGRST205',
    message: "Could not find the table 'public.stations' in the schema cache",
  });
  assert.match(missingSchema, /supabase\/schema\.sql/i);

  const badCreds = formatAuthOrDbError({ message: 'Invalid login credentials' });
  assert.match(badCreds, /incorrect/i);

  const dup = formatAuthOrDbError({ code: '23505', message: 'duplicate key value' });
  assert.match(dup, /already exists/i);
});

test('normalizePhotonFeature parses real GeoJSON and filters non-India results', () => {
  const valid = normalizePhotonFeature({
    geometry: { coordinates: [72.5465846, 23.0331328] },
    properties: {
      name: 'LD college of Engineering',
      district: 'Navrangpura',
      city: 'Ahmedabad',
      state: 'Gujarat',
      countrycode: 'IN',
    },
  });
  assert.equal(valid.name, 'LD college of Engineering');
  assert.equal(valid.lat, 23.0331328);
  assert.equal(valid.lng, 72.5465846);
  assert.match(valid.subtitle, /Navrangpura/);

  const nonIndia = normalizePhotonFeature({
    geometry: { coordinates: [-0.1276, 51.5072] },
    properties: { name: 'London', countrycode: 'GB' },
  });
  assert.equal(nonIndia, null);
});

test('formatNominatimItem handles reverse geocode objects without a top-level name', () => {
  const item = formatNominatimItem({
    lat: '23.0373101',
    lon: '72.5612042',
    name: '',
    display_name: 'Usmanpura, Navrangpura, Ahmedabad, Gujarat, 380009, India',
    address: {
      suburb: 'Usmanpura',
      village: 'Navrangpura',
      city: 'Ahmedabad',
      state: 'Gujarat',
    },
  });
  assert.equal(item.name, 'Usmanpura');
  assert.equal(item.lat, 23.0373101);
  assert.equal(item.lng, 72.5612042);
  assert.match(item.subtitle, /Ahmedabad/);
});

test('levenshteinDistance and buildFuzzyPrefixQuery handle typos and incomplete queries', () => {
  assert.equal(levenshteinDistance('Navrangpura', 'Navrangpua'), 1);
  assert.equal(levenshteinDistance('Sayajigunj', 'Sayajiganj'), 1);
  assert.equal(levenshteinDistance('Alkapuri', 'Alkapuri'), 0);

  assert.equal(buildFuzzyPrefixQuery('Navrangpua'), 'navrang');
  assert.equal(buildFuzzyPrefixQuery('Sayajigun'), 'sayaji');
  assert.equal(buildFuzzyPrefixQuery('Alkap'), '');
  assert.equal(buildFuzzyPrefixQuery('LD College'), '');
});

test('scoreDestinationMatch ranks exact > prefix > fuzzy and prioritizes station proximity', () => {
  const adi = getActiveStations().find((s) => s.code === 'ADI');
  const exactAdi = {
    name: 'Navrangpura',
    subtitle: 'Ahmedabad, Gujarat',
    displayName: 'Navrangpura, Ahmedabad, Gujarat',
    lat: 23.036,
    lng: 72.564,
  };
  const prefixAdi = {
    name: 'Navrangpura Bus Stand',
    subtitle: 'Ahmedabad, Gujarat',
    displayName: 'Navrangpura Bus Stand, Ahmedabad, Gujarat',
    lat: 23.037,
    lng: 72.562,
  };
  const farSameName = {
    name: 'Navrangpura',
    subtitle: 'Surat, Gujarat',
    displayName: 'Navrangpura, Surat, Gujarat',
    lat: 21.1702,
    lng: 72.8311,
  };
  const outsideCity = {
    name: 'Gandhinagar',
    subtitle: 'Gujarat',
    displayName: 'Gandhinagar, Gujarat, India',
    lat: 23.2233,
    lng: 72.6492,
  };

  const sExact = scoreDestinationMatch(exactAdi, 'Navrangpura', adi).score;
  const sPrefix = scoreDestinationMatch(prefixAdi, 'Navrangpura', adi).score;
  const sFar = scoreDestinationMatch(farSameName, 'Navrangpura', adi).score;
  const sOutside = scoreDestinationMatch(outsideCity, 'Gandhinagar', adi).score;

  assert.ok(sExact > sPrefix, 'exact name should outrank prefix match');
  assert.ok(sExact > sFar, 'nearby ADI match should outrank far-away duplicate name');
  assert.ok(sOutside >= 100, 'valid outside-city exact match must still score highly');
});

test('rankAndDeduplicatePlaces deduplicates rounded coords and caps at 8 results', () => {
  const adi = getActiveStations().find((s) => s.code === 'ADI');
  const items = [];
  for (let i = 0; i < 12; i += 1) {
    items.push({
      name: `Place ${i}`,
      subtitle: 'Ahmedabad, Gujarat',
      displayName: `Place ${i}, Ahmedabad, Gujarat`,
      lat: 23.03 + i * 0.01,
      lng: 72.56,
    });
  }
  // Duplicate of Place 0 at identical rounded coords
  items.push({
    name: 'place 0',
    subtitle: 'Ahmedabad, Gujarat',
    displayName: 'place 0, Ahmedabad, Gujarat',
    lat: 23.0301,
    lng: 72.5601,
  });

  const ranked = rankAndDeduplicatePlaces(items, 'Place', adi);
  assert.equal(ranked.length, 8);
  assert.equal(ranked.filter((p) => p.name.toLowerCase() === 'place 0').length, 1);
  assert.ok(Number.isFinite(ranked[0].distanceKm));
});

test('searchDestinations caches hits, recovers typos from cache, cools down failing Photon, and skips caching errors', async () => {
  const origFetch = globalThis.fetch;
  resetGeocodingState();

  const calls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('nominatim.openstreetmap.org')) {
      const q = new URL(u).searchParams.get('q') || '';
      if (q.toLowerCase() === 'navrangpura') {
        return new Response(
          JSON.stringify([
            {
              name: 'Navrangpura',
              lat: '23.036',
              lon: '72.564',
              display_name: 'Navrangpura, Ahmedabad, Gujarat, India',
              address: { suburb: 'Navrangpura', city: 'Ahmedabad', state: 'Gujarat' },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('photon.komoot.io')) {
      throw new Error('ECONNREFUSED');
    }
    throw new Error('Unexpected URL: ' + u);
  };

  try {
    // 1. Exact search hits Nominatim and caches
    const first = await searchDestinations('Navrangpura', 'ADI');
    assert.equal(first.failed, false);
    assert.equal(first.fromCache, false);
    assert.equal(first.provider, 'nominatim');
    assert.equal(first.results.length, 1);
    assert.equal(calls.length, 1);

    // 2. Repeated search returns immediately from cache (0 fetch calls)
    const repeat = await searchDestinations('  navrangpura ', 'ADI');
    assert.equal(repeat.fromCache, true);
    assert.equal(repeat.results[0].name, 'Navrangpura');
    assert.equal(calls.length, 1);

    // 3. Typo query misses Nominatim, tries Photon once (triggers 60s cooldown), recovers real cached Navrangpura
    const typo = await searchDestinations('Navrangpua', 'ADI');
    assert.equal(typo.failed, false);
    assert.equal(typo.isFuzzyMatch, true);
    assert.equal(typo.results[0].name, 'Navrangpura');
    const photonCallsAfterFirstFail = calls.filter((c) => c.includes('photon.komoot.io')).length;
    assert.equal(photonCallsAfterFirstFail, 1);

    // 4. Subsequent unknown query skips Photon immediately due to cooldown
    const empty = await searchDestinations('zzzzqwerty999', 'ADI');
    assert.equal(empty.failed, false);
    assert.equal(empty.results.length, 0);
    assert.equal(calls.filter((c) => c.includes('photon.komoot.io')).length, 1);

    // 5. External abort rejects cleanly with AbortError
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(() => searchDestinations('Alkapuri', 'BRC', ac.signal), { name: 'AbortError' });
  } finally {
    globalThis.fetch = origFetch;
    resetGeocodingState();
  }
});

test('searchDestinations reports failure cleanly and does not cache failed responses', async () => {
  const origFetch = globalThis.fetch;
  resetGeocodingState();
  let attempts = 0;

  globalThis.fetch = async () => {
    attempts += 1;
    return new Response('Too Many Requests', { status: 429 });
  };

  try {
    const failed = await searchDestinations('Alkapuri', 'BRC');
    assert.equal(failed.failed, true);
    assert.equal(failed.results.length, 0);
    assert.match(failed.errorMessage, /retry/i);
    assert.ok(attempts >= 1);

    // Confirm failed response was NOT cached (after cooldown expires, we retry fresh)
    resetGeocodingState();
    globalThis.fetch = async () => {
      attempts += 1;
      return new Response(
        JSON.stringify([
          {
            name: 'Alkapuri',
            lat: '22.310',
            lon: '73.176',
            display_name: 'Alkapuri, Vadodara, Gujarat, India',
            address: { suburb: 'Alkapuri', city: 'Vadodara', state: 'Gujarat' },
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    const recovered = await searchDestinations('Alkapuri', 'BRC');
    assert.equal(recovered.failed, false);
    assert.equal(recovered.results[0].name, 'Alkapuri');
  } finally {
    globalThis.fetch = origFetch;
    resetGeocodingState();
  }
});

