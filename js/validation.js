/**
 * RailMates - Shared Form & Business Rule Validation
 * ============================================================
 * Mirrors the database CHECK constraints in supabase/schema.sql.
 * Always remember: frontend validation improves UX, while backend SQL
 * enforces security and integrity.
 */

import { isSupportedStationCode } from './stations.js';
import { APP_CONFIG } from './config.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TRAIN_NO_RE = /^[A-Za-z0-9-]{4,10}$/;
const ALLOWED_LUGGAGE = new Set(['light', 'medium', 'heavy']);
const ALLOWED_FLEX = new Set([10, 20, 30, 45, 60]);

export function validateEmail(email) {
  const value = String(email || '').trim().toLowerCase();
  if (!value) return 'Please enter your email address.';
  if (!EMAIL_RE.test(value)) return 'Please enter a valid email address.';
  return null;
}

export function checkPasswordRules(password) {
  const value = String(password || '');
  return {
    minLength: value.length >= 8,
    hasLetter: /[A-Za-z]/.test(value),
    hasNumber: /\d/.test(value),
  };
}

export function validatePassword(password) {
  const rules = checkPasswordRules(password);
  if (!rules.minLength) return 'Password must be at least 8 characters long.';
  if (!rules.hasLetter || !rules.hasNumber) {
    return 'Password must include at least one letter and one number.';
  }
  return null;
}

export function validateSignupForm({ fullName, email, password, confirmPassword }) {
  const errors = {};
  const name = String(fullName || '').trim();

  if (name.length < 2) {
    errors.fullName = 'Please enter your full name (at least 2 characters).';
  } else if (name.length > 100) {
    errors.fullName = 'Name must be 100 characters or fewer.';
  }

  const emailErr = validateEmail(email);
  if (emailErr) errors.email = emailErr;

  const pwErr = validatePassword(password);
  if (pwErr) errors.password = pwErr;

  if (!confirmPassword) {
    errors.confirmPassword = 'Please confirm your password.';
  } else if (password !== confirmPassword) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  return errors;
}

export function validateLoginForm({ email, password }) {
  const errors = {};
  const emailErr = validateEmail(email);
  if (emailErr) errors.email = emailErr;
  if (!String(password || '')) errors.password = 'Please enter your password.';
  return errors;
}

export function validateJourneyDetails(data) {
  const errors = {};

  if (data.journey_type !== 'inside_train' && data.journey_type !== 'on_platform') {
    errors.journey_type = 'Choose either Inside Train or On Platform.';
  }

  if (data.journey_type === 'inside_train') {
    const trainNo = String(data.train_number || '').trim();
    if (!trainNo) {
      errors.train_number = 'Please enter your train number.';
    } else if (!TRAIN_NO_RE.test(trainNo)) {
      errors.train_number = 'Enter a valid train number (4 to 10 letters/digits, e.g. 12951).';
    }
  }

  if (!isSupportedStationCode(data.arrival_station_code)) {
    errors.arrival_station_code = 'Please select a supported station (ADI, SBI, or BRC).';
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data.arrival_date || ''))) {
    errors.arrival_date = 'Please choose a valid arrival date.';
  }

  if (!/^\d{2}:\d{2}/.test(String(data.arrival_time || ''))) {
    errors.arrival_time = 'Please choose a valid arrival time.';
  }

  if (
    data.waiting_flexibility !== null &&
    data.waiting_flexibility !== undefined &&
    data.waiting_flexibility !== '' &&
    !ALLOWED_FLEX.has(Number(data.waiting_flexibility))
  ) {
    errors.waiting_flexibility = 'Choose a valid waiting flexibility option.';
  }

  return errors;
}

export function validateDestination(destinationName) {
  const clean = String(destinationName || '').trim();
  if (clean.length < 2) return 'Please enter your destination (at least 2 characters).';
  if (clean.length > 160) return 'Destination must be 160 characters or fewer.';
  return null;
}

export function validatePartyAndLuggage({ passenger_count, luggage }) {
  const errors = {};
  const count = Number(passenger_count);
  if (!Number.isInteger(count) || count < 1 || count > APP_CONFIG.maxPassengersPerJourney) {
    errors.passenger_count = `Passenger count must be between 1 and ${APP_CONFIG.maxPassengersPerJourney}.`;
  }
  if (!ALLOWED_LUGGAGE.has(String(luggage || ''))) {
    errors.luggage = 'Please choose your luggage size.';
  }
  return errors;
}

export function validateCreateGroupForm({ meetingPoint, customMeetingPoint, maxCapacity, myPassengers, note }) {
  const errors = {};
  const mp = String(meetingPoint || '').trim();
  const custom = String(customMeetingPoint || '').trim();
  const cap = Number(maxCapacity);
  const minCap = Math.max(APP_CONFIG.minGroupCapacity, Number(myPassengers) || 1);

  if (!mp) {
    errors.meetingPoint = 'Please choose a meeting point.';
  } else if (mp === 'Other' && custom.length < 2) {
    errors.customMeetingPoint = 'Please enter a custom meeting point.';
  } else if (mp === 'Other' && custom.length > 160) {
    errors.customMeetingPoint = 'Custom meeting point must be 160 characters or fewer.';
  }

  if (!Number.isInteger(cap) || cap < minCap || cap > APP_CONFIG.maxConfigurableCapacity) {
    errors.maxCapacity = `Capacity must be between ${minCap} and ${APP_CONFIG.maxConfigurableCapacity} passengers.`;
  }

  if (note && String(note).trim().length > 240) {
    errors.note = 'Note must be 240 characters or fewer.';
  }

  return errors;
}

export function validateUpdateGroupForm({ meetingPoint, customMeetingPoint, note, status }) {
  const errors = {};
  const mp = String(meetingPoint || '').trim();
  const custom = String(customMeetingPoint || '').trim();

  if (mp.length < 2 || mp.length > 120) {
    errors.meetingPoint = 'Please choose a valid meeting point.';
  } else if (mp === 'Other' && (custom.length < 2 || custom.length > 160)) {
    errors.customMeetingPoint = 'Please enter a custom meeting point (2 to 160 characters).';
  }

  if (note && String(note).trim().length > 240) {
    errors.note = 'Note must be 240 characters or fewer.';
  }

  if (status !== undefined && status !== null && status !== '' && status !== 'open' && status !== 'closed') {
    errors.status = 'Status must be open or closed.';
  }

  return errors;
}
