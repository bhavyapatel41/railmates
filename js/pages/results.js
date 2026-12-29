/**
 * RailMates - Matching Results & Create Group Controller (results.html)
 */

import { APP_CONFIG } from '../config.js';
import { requireAuth } from '../auth.js';
import { createGroup, findMatchingGroups, getJourneyById } from '../api.js';
import { getMatchBadgeLabel } from '../matching.js';
import { formatStationLabel, getMeetingPointsForStation } from '../stations.js';
import {
  clearFormErrors,
  escapeHtml,
  formatDate,
  formatFlexibility,
  formatLuggage,
  formatMeetingPoint,
  formatStationHtml,
  formatTime,
  renderConfigBannerIfNeeded,
  renderSeatDots,
  setButtonLoading,
  setFieldError,
  showMessage,
} from '../ui.js';
import { validateCreateGroupForm } from '../validation.js';

renderConfigBannerIfNeeded();

const params = new URLSearchParams(window.location.search);
const journeyId = params.get('journeyId');

const loadingState = document.getElementById('loadingState');
const pageError = document.getElementById('pageError');
const pageErrorText = document.getElementById('pageErrorText');
const resultsContent = document.getElementById('resultsContent');

const matchesList = document.getElementById('matchesList');
const noMatchState = document.getElementById('noMatchState');
const matchCountBadge = document.getElementById('matchCountBadge');

const toggleCreateBtn = document.getElementById('toggleCreateBtn');
const emptyCreateBtn = document.getElementById('emptyCreateBtn');
const cancelCreateBtn = document.getElementById('cancelCreateBtn');
const createGroupForm = document.getElementById('createGroupForm');
const meetingPointChips = document.getElementById('meetingPointChips');
const customMeetingField = document.getElementById('customMeetingField');
const customMeetingInput = document.getElementById('customMeetingPoint');
const maxCapacitySelect = document.getElementById('maxCapacity');
const groupNoteInput = document.getElementById('groupNote');
const submitCreateGroupBtn = document.getElementById('submitCreateGroupBtn');

let currentJourney = null;

function showFatalError(message) {
  loadingState.hidden = true;
  resultsContent.hidden = true;
  pageError.hidden = false;
  pageErrorText.textContent = message;
}

function renderJourneySummary(journey) {
  const modeEl = document.getElementById('summaryMode');
  const isPlatform = journey.journey_type === 'on_platform';
  modeEl.textContent = isPlatform
    ? 'On Platform'
    : `Inside Train${journey.train_number ? ` · ${journey.train_number}` : ''}`;
  modeEl.className = isPlatform ? 'tag-mode platform' : 'tag-mode';

  document.getElementById('summaryTitle').textContent =
    `${journey.arrival_station_code} → ${journey.destination_name}`;

  document.getElementById('editJourneyLink').href =
    `journey.html?type=${encodeURIComponent(journey.journey_type)}&id=${encodeURIComponent(journey.id)}`;

  const grid = document.getElementById('summaryGrid');
  grid.innerHTML = `
    <div>
      <dt>Arrival station</dt>
      <dd>${escapeHtml(formatStationLabel(journey.arrival_station_code))}</dd>
    </div>
    <div>
      <dt>Arrival time</dt>
      <dd>${escapeHtml(formatDate(journey.arrival_date))} · ${escapeHtml(formatTime(journey.arrival_time))}</dd>
    </div>
    <div>
      <dt>Passengers</dt>
      <dd>${Number(journey.passenger_count)} passenger${Number(journey.passenger_count) === 1 ? '' : 's'}</dd>
    </div>
    <div>
      <dt>Luggage</dt>
      <dd>${escapeHtml(formatLuggage(journey.luggage))}</dd>
    </div>
    <div>
      <dt>Wait flexibility</dt>
      <dd>${escapeHtml(formatFlexibility(journey.waiting_flexibility))}</dd>
    </div>
  `;
}

function renderMatches(matches) {
  const count = matches.length;
  matchCountBadge.textContent = `${count} found`;

  if (count === 0) {
    matchesList.innerHTML = '';
    noMatchState.hidden = false;
    return;
  }

  noMatchState.hidden = true;
  matchesList.innerHTML = matches
    .map((m) => {
      const statusClass =
        m.status === 'full' ? 'status-full' : m.status === 'closed' ? 'status-closed' : 'status-open';
      const statusLabel = m.status === 'full' ? 'Full' : m.status === 'closed' ? 'Closed' : 'Open';
      const meeting = formatMeetingPoint(m.meeting_point, m.custom_meeting_point);
      const matchBadge = getMatchBadgeLabel(m.destination_match_type, m.distance_km);

      return `
        <a href="group.html?id=${encodeURIComponent(m.group_id)}&amp;journeyId=${encodeURIComponent(currentJourney.id)}" class="group-item group-card">
          <div class="group-top">
            <span class="group-route">${escapeHtml(m.destination_name)}</span>
            <div class="group-badges">
              <span class="match-chip">${escapeHtml(matchBadge)}</span>
              <span class="group-status ${statusClass}" style="margin-top:0;">${statusLabel}</span>
              ${m.is_member ? '<span class="badge" style="margin-top:0;">Joined</span>' : ''}
            </div>
          </div>

          <div class="group-meta">
            ${formatStationHtml(m.arrival_station_code)} · ${escapeHtml(formatDate(m.arrival_date))} at ${escapeHtml(formatTime(m.arrival_time))}
            ${m.time_diff_minutes === 0 ? '(same time)' : `(${m.time_diff_minutes} min apart)`}
          </div>

          <div class="group-meta mt-1">
            Meet at: <strong>${escapeHtml(meeting)}</strong> · Started by ${escapeHtml(m.creator_first_name || 'RailMate')}
          </div>

          <div class="group-meta mt-1">
            ${Number(m.member_count)} member${Number(m.member_count) === 1 ? '' : 's'} ·
            <strong>${Number(m.available_seats)} seat${Number(m.available_seats) === 1 ? '' : 's'} left</strong>
            (${Number(m.filled_seats)}/${Number(m.max_capacity)}) · Luggage: ${escapeHtml(formatLuggage(m.luggage_level))}
          </div>

          ${renderSeatDots(m.filled_seats, m.max_capacity)}
        </a>
      `;
    })
    .join('');
}

function setupCreateGroupForm(journey) {
  const presets = getMeetingPointsForStation(journey.arrival_station_code);
  const allOptions = [
    ...presets,
    { value: 'Other', label: 'Other', emoji: '📍' },
  ];

  meetingPointChips.innerHTML = allOptions
    .map(
      (opt, idx) => `
        <label class="chip">
          <input type="radio" name="meetingPoint" value="${escapeHtml(opt.value)}" ${idx === 0 ? 'checked' : ''}>
          <span>
            <span class="chip-emoji" aria-hidden="true">${opt.emoji}</span>
            ${escapeHtml(opt.label)}
          </span>
        </label>
      `
    )
    .join('');

  meetingPointChips.querySelectorAll('input[name="meetingPoint"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      const isOther = radio.value === 'Other' && radio.checked;
      customMeetingField.hidden = !isOther;
      if (!isOther) {
        customMeetingInput.value = '';
        setFieldError('customMeetingPoint', '');
      } else {
        customMeetingInput.focus();
      }
      document.getElementById('meetingPointError').textContent = '';
      meetingPointChips.closest('.form-field')?.classList.remove('has-error');
    });
  });

  // Capacity options: min = max(2, my passengers), max = 4 (configurable in APP_CONFIG)
  const minCap = Math.max(APP_CONFIG.minGroupCapacity, Number(journey.passenger_count) || 1);
  const maxCap = Math.max(minCap, APP_CONFIG.maxConfigurableCapacity);
  let optionsHtml = '';
  for (let c = minCap; c <= maxCap; c += 1) {
    optionsHtml += `<option value="${c}" ${c === maxCap ? 'selected' : ''}>${c} passengers total</option>`;
  }
  maxCapacitySelect.innerHTML = optionsHtml;
}

function openCreateForm() {
  createGroupForm.hidden = false;
  toggleCreateBtn.setAttribute('aria-expanded', 'true');
  toggleCreateBtn.textContent = 'Hide form';
  createGroupForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function closeCreateForm() {
  createGroupForm.hidden = true;
  toggleCreateBtn.setAttribute('aria-expanded', 'false');
  toggleCreateBtn.textContent = 'Create group';
  showMessage('createError', '', '');
}

toggleCreateBtn.addEventListener('click', () => {
  if (createGroupForm.hidden) openCreateForm();
  else closeCreateForm();
});
emptyCreateBtn.addEventListener('click', openCreateForm);
cancelCreateBtn.addEventListener('click', closeCreateForm);

createGroupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormErrors(createGroupForm);
  showMessage('createError', '', '');

  const checkedMeeting = createGroupForm.querySelector('input[name="meetingPoint"]:checked');
  const meetingPoint = checkedMeeting ? checkedMeeting.value : '';
  const customMeetingPoint = customMeetingInput.value.trim();
  const maxCapacity = Number(maxCapacitySelect.value);
  const note = groupNoteInput.value.trim();

  const errors = validateCreateGroupForm({
    meetingPoint,
    customMeetingPoint,
    maxCapacity,
    myPassengers: currentJourney.passenger_count,
    note,
  });

  if (Object.keys(errors).length > 0) {
    if (errors.meetingPoint) {
      document.getElementById('meetingPointError').textContent = errors.meetingPoint;
      meetingPointChips.closest('.form-field')?.classList.add('has-error');
    }
    if (errors.customMeetingPoint) setFieldError('customMeetingPoint', errors.customMeetingPoint);
    if (errors.maxCapacity) setFieldError('maxCapacity', errors.maxCapacity);
    if (errors.note) setFieldError('groupNote', errors.note);
    return;
  }

  setButtonLoading(submitCreateGroupBtn, true, 'Creating group…');
  try {
    const newGroupId = await createGroup({
      journeyId: currentJourney.id,
      meetingPoint,
      customMeetingPoint: meetingPoint === 'Other' ? customMeetingPoint : null,
      maxCapacity,
      note: note || null,
    });
    window.location.href = `group.html?id=${encodeURIComponent(newGroupId)}&journeyId=${encodeURIComponent(currentJourney.id)}&created=1`;
  } catch (err) {
    showMessage('createError', 'error', err.message || 'Could not create group. Please try again.');
    setButtonLoading(submitCreateGroupBtn, false);
  }
});

const refreshMatchesBtn = document.getElementById('refreshMatchesBtn');

refreshMatchesBtn.addEventListener('click', async () => {
  if (!currentJourney) return;
  showMessage('toast', '', '');
  setButtonLoading(refreshMatchesBtn, true, 'Refreshing…');
  try {
    const matches = await findMatchingGroups(currentJourney.id);
    renderMatches(matches);
  } catch (err) {
    showMessage('toast', 'error', err.message || 'Could not refresh matching groups.');
  } finally {
    setButtonLoading(refreshMatchesBtn, false);
  }
});

// Bootstrap protected page
(async () => {
  const auth = await requireAuth();
  if (!auth) return;

  if (!journeyId) {
    showFatalError('No journey was specified. Please pick or create a journey from your dashboard.');
    return;
  }

  try {
    const journey = await getJourneyById(journeyId);
    if (!journey) {
      showFatalError('This journey could not be found, or it belongs to another account.');
      return;
    }

    currentJourney = journey;
    renderJourneySummary(journey);
    setupCreateGroupForm(journey);

    const matches = await findMatchingGroups(journey.id);
    renderMatches(matches);

    loadingState.hidden = true;
    resultsContent.hidden = false;

    if (params.get('left') === '1') {
      showMessage('toast', 'success', 'You left the previous group. You can join or create another group below.');
    } else if (params.get('deleted') === '1') {
      showMessage('toast', 'success', 'Group deleted. You can join another group or start a new one below.');
    }
  } catch (err) {
    showFatalError(err.message || 'Could not load matching groups.');
  }
})();
