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
  formatNominatimItem,
  isDateCompatibleForJoin,
  normalizeLatLngPair,
  normalizePhotonFeature,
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
