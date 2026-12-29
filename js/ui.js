/**
 * RailMates - Shared UI Helpers
 * ============================================================
 * Reusable helpers for safe HTML escaping, navbar toggling,
 * inline errors, loading buttons, banners, and formatting.
 */

import { isSupabaseConfigured } from './config.js';
import { getStationByCode } from './stations.js';

/** Escapes user-provided strings before inserting into HTML (prevents XSS). */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Shows the subtle setup banner ONLY while js/config.js still has placeholder keys. */
export function renderConfigBannerIfNeeded() {
  const existing = document.getElementById('configBanner');
  if (isSupabaseConfigured()) {
    if (existing) existing.remove();
    return false;
  }

  if (existing) return true;

  const banner = document.createElement('div');
  banner.id = 'configBanner';
  banner.className = 'config-banner';
  banner.setAttribute('role', 'status');
  banner.innerHTML =
    '<strong>Setup required:</strong> Connect your Supabase project in <code>js/config.js</code> after running <code>supabase/schema.sql</code> to enable real accounts, journeys, and matching.';
  document.body.prepend(banner);
  return true;
}

/** Initializes the responsive mobile hamburger menu from style.css. */
export function initNavbar() {
  const toggle = document.getElementById('navToggle');
  const links = document.getElementById('navLinks');
  if (!toggle || !links) return;

  toggle.addEventListener('click', () => {
    const isOpen = links.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(isOpen));
    toggle.setAttribute('aria-label', isOpen ? 'Close menu' : 'Open menu');
    toggle.textContent = isOpen ? '✕' : '☰';
  });

  // Close mobile menu when a link is clicked
  links.querySelectorAll('a').forEach((anchor) => {
    anchor.addEventListener('click', () => {
      if (links.classList.contains('open')) {
        links.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-label', 'Open menu');
        toggle.textContent = '☰';
      }
    });
  });

  // Close mobile menu with Escape key
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && links.classList.contains('open')) {
      links.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'Open menu');
      toggle.textContent = '☰';
      toggle.focus();
    }
  });
}

/** Sets or clears inline validation error on a .form-field wrapper. */
export function setFieldError(fieldId, message) {
  const input = document.getElementById(fieldId);
  const wrapper = input?.closest('.form-field') || document.getElementById(`${fieldId}Field`);
  if (!wrapper) return;
  const errEl = wrapper.querySelector('.error-text');
  if (message) {
    wrapper.classList.add('has-error');
    if (errEl) errEl.textContent = message;
    if (input) input.setAttribute('aria-invalid', 'true');
  } else {
    wrapper.classList.remove('has-error');
    if (errEl) errEl.textContent = '';
    if (input) input.removeAttribute('aria-invalid');
  }
}

export function clearFormErrors(formEl) {
  if (!formEl) return;
  formEl.querySelectorAll('.form-field.has-error').forEach((el) => {
    el.classList.remove('has-error');
  });
  formEl.querySelectorAll('[aria-invalid="true"]').forEach((el) => {
    el.removeAttribute('aria-invalid');
  });
  formEl.querySelectorAll('.error-text').forEach((el) => {
    el.textContent = '';
  });
}

/** Shows success/error banner inside a .form-message element. */
export function showMessage(elementId, type, text) {
  const el = document.getElementById(elementId);
  if (!el) return;
  if (!text) {
    el.className = 'form-message';
    el.textContent = '';
    el.setAttribute('hidden', '');
    return;
  }
  el.removeAttribute('hidden');
  el.className = `form-message show ${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.textContent = text;
}

/** Toggles loading spinner state on buttons using .is-loading from style.css. */
export function setButtonLoading(btn, isLoading, loadingText = '') {
  if (!btn) return;
  if (isLoading) {
    if (!btn.dataset.originalText) {
      btn.dataset.originalText = btn.textContent;
    }
    btn.disabled = true;
    btn.classList.add('is-loading');
    if (loadingText) btn.textContent = loadingText;
  } else {
    btn.disabled = false;
    btn.classList.remove('is-loading');
    if (btn.dataset.originalText) {
      btn.textContent = btn.dataset.originalText;
    }
  }
}

/** Formats YYYY-MM-DD into a friendly Indian date string (e.g. "29 Dec 2026"). */
export function formatDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Formats HH:MM(:SS) into 12-hour time (e.g. "2:30 PM"). */
export function formatTime(timeStr) {
  if (!timeStr) return '—';
  const [hh, mm] = String(timeStr).split(':');
  const hour = Number(hh);
  const minute = Number(mm);
  if (Number.isNaN(hour) || Number.isNaN(minute)) return String(timeStr);
  const period = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
}

/** Returns local today date as YYYY-MM-DD. */
export function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Returns current local time rounded up to nearest 5 min as HH:MM. */
export function getNowTimeIso() {
  const now = new Date();
  const rounded = new Date(Math.ceil(now.getTime() / (5 * 60000)) * (5 * 60000));
  return `${String(rounded.getHours()).padStart(2, '0')}:${String(rounded.getMinutes()).padStart(2, '0')}`;
}

export function formatLuggage(luggage) {
  const map = {
    light: 'Light (backpack)',
    medium: 'Medium (cabin bag)',
    heavy: 'Heavy (suitcase)',
  };
  return map[luggage] || String(luggage || '—');
}

export function formatMeetingPoint(meetingPoint, customMeetingPoint) {
  if (meetingPoint === 'Other' && customMeetingPoint) {
    return customMeetingPoint;
  }
  return meetingPoint || 'To be decided';
}

export function formatFlexibility(minutes) {
  if (minutes === null || minutes === undefined || minutes === '') return 'Flexible / not set';
  return `Up to ${minutes} min`;
}

export function formatStationHtml(code) {
  const st = getStationByCode(code);
  const name = st ? st.name : code || 'Station';
  return `<span class="station-badge">${escapeHtml(code)}</span>${escapeHtml(name)}`;
}

/** Renders visual seat dots matching style.css (.seats / .seat / .seat.filled). */
export function renderSeatDots(filled, maxCapacity) {
  const max = Math.max(1, Number(maxCapacity) || 4);
  const used = Math.max(0, Math.min(max, Number(filled) || 0));
  let dots = '';
  for (let i = 0; i < max; i += 1) {
    dots += `<span class="seat${i < used ? ' filled' : ''}" aria-hidden="true"></span>`;
  }
  return `<div class="seats" aria-label="${used} of ${max} seats filled">${dots}</div>`;
}

/** Allows only safe local relative page redirects (blocks open redirects). */
export function getSafeRedirectUrl(candidate, fallback = 'dashboard.html') {
  if (!candidate) return fallback;
  const trimmed = String(candidate).trim();
  const allowedPrefixes = ['dashboard.html', 'journey.html', 'results.html', 'group.html'];
  if (allowedPrefixes.some((prefix) => trimmed === prefix || trimmed.startsWith(`${prefix}?`))) {
    return trimmed;
  }
  return fallback;
}

export function getInitials(fullName) {
  const clean = String(fullName || '').trim();
  if (!clean) return 'R';
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
