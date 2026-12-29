/**
 * RailMates - Supported Railway Stations
 * ============================================================
 * Initially supports ONLY:
 * - Ahmedabad Junction (ADI)
 * - Sabarmati Junction (SBI)
 * - Vadodara Junction (BRC)
 *
 * Structured as an extensible array so future stations can be added
 * by inserting a new object here and a matching row in public.stations.
 */

export const SUPPORTED_STATIONS = Object.freeze([
  {
    code: 'ADI',
    name: 'Ahmedabad Junction',
    city: 'Ahmedabad',
    state: 'Gujarat',
    latitude: 23.0258,
    longitude: 72.6003,
    isActive: true,
    // Bounding box (west, south, east, north) for optional destination search suggestions
    searchViewbox: [72.42, 22.90, 72.76, 23.16],
    meetingPoints: [
      { value: 'Platform 1 Main Exit', label: 'Platform 1 Exit', emoji: '🚪' },
      { value: 'Prepaid Auto Stand', label: 'Prepaid Auto', emoji: '🛺' },
      { value: 'Kalupur Parking Gate', label: 'Parking Gate', emoji: '🅿️' },
    ],
  },
  {
    code: 'SBI',
    name: 'Sabarmati Junction',
    city: 'Ahmedabad',
    state: 'Gujarat',
    latitude: 23.0762,
    longitude: 72.5831,
    isActive: true,
    searchViewbox: [72.42, 22.92, 72.74, 23.22],
    meetingPoints: [
      { value: 'Main Station Exit', label: 'Main Exit', emoji: '🚪' },
      { value: 'Auto & Taxi Pickup Bay', label: 'Pickup Bay', emoji: '🛺' },
      { value: 'Foot Overbridge Gate', label: 'Bridge Gate', emoji: '🌉' },
    ],
  },
  {
    code: 'BRC',
    name: 'Vadodara Junction',
    city: 'Vadodara',
    state: 'Gujarat',
    latitude: 22.3106,
    longitude: 73.1806,
    isActive: true,
    searchViewbox: [73.04, 22.19, 73.32, 22.42],
    meetingPoints: [
      { value: 'Platform 1 Main Porch', label: 'Platform 1 Porch', emoji: '🚪' },
      { value: 'ST Bus Depot Side Exit', label: 'Depot Side Exit', emoji: '🚌' },
      { value: 'Prepaid Taxi Counter', label: 'Taxi Counter', emoji: '🚕' },
    ],
  },
]);

export function getActiveStations() {
  return SUPPORTED_STATIONS.filter((station) => station.isActive);
}

export function getStationByCode(code) {
  if (!code) return null;
  const normalized = String(code).trim().toUpperCase();
  return SUPPORTED_STATIONS.find((station) => station.code === normalized) || null;
}

export function isSupportedStationCode(code) {
  return Boolean(getStationByCode(code));
}

export function formatStationLabel(code) {
  const station = getStationByCode(code);
  return station ? `${station.name} (${station.code})` : String(code || 'Unknown station');
}

export function getMeetingPointsForStation(code) {
  const station = getStationByCode(code);
  if (!station) {
    return [
      { value: 'Main Station Exit', label: 'Main Exit', emoji: '🚪' },
      { value: 'Prepaid Auto Stand', label: 'Prepaid Auto', emoji: '🛺' },
      { value: 'Parking Gate', label: 'Parking Gate', emoji: '🅿️' },
    ];
  }
  return station.meetingPoints;
}
