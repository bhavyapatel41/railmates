/**
 * RailMates - 4-Step Journey Creation & Editing Controller (journey.html)
 * =========================================================================
 * Destination search is Leaflet + OpenStreetMap ready:
 * it stores { name, lat, lng } without rendering a map yet.
 * Users are NEVER restricted to a fixed locality list.
 */

import { APP_CONFIG } from '../config.js';
import { requireAuth } from '../auth.js';
import { createJourney, getJourneyById, searchDestinationSuggestions, updateJourney } from '../api.js';
import { formatStationLabel, getActiveStations } from '../stations.js';
import {
  clearFormErrors,
  escapeHtml,
  formatDate,
  formatFlexibility,
  formatLuggage,
  formatTime,
  getNowTimeIso,
  getTodayIso,
  renderConfigBannerIfNeeded,
  setButtonLoading,
  setFieldError,
  showMessage,
} from '../ui.js';
import { validateDestination, validateJourneyDetails, validatePartyAndLuggage } from '../validation.js';

renderConfigBannerIfNeeded();

const params = new URLSearchParams(window.location.search);
const editJourneyId = params.get('id');
let mode = params.get('type') === 'on_platform' ? 'on_platform' : 'inside_train';

const state = {
  currentStep: 1,
  passengerCount: 1,
  destinationLat: null,
  destinationLng: null,
  selectedDestinationText: '',
};

const STEP_LABELS = {
  1: 'Journey details',
  2: 'Destination',
  3: 'Passengers & luggage',
  4: 'Review & confirm',
};

// DOM elements
const authLoading = document.getElementById('authLoading');
const journeyCard = document.getElementById('journeyCard');
const modeKicker = document.getElementById('modeKicker');
const flowTitle = document.getElementById('flowTitle');
const progressText = document.getElementById('progressText');
const progressFill = document.getElementById('progressFill');
const form = document.getElementById('journeyForm');
const trainNumberField = document.getElementById('trainNumberField');
const trainNumberInput = document.getElementById('trainNumber');
const stationSelect = document.getElementById('stationCode');
const arrivalDateInput = document.getElementById('arrivalDate');
const arrivalTimeInput = document.getElementById('arrivalTime');
const switchModeLink = document.getElementById('switchModeLink');
const destinationInput = document.getElementById('destinationInput');
const destinationList = document.getElementById('destinationList');
const coordStatus = document.getElementById('coordStatus');
const paxMinus = document.getElementById('paxMinus');
const paxPlus = document.getElementById('paxPlus');
const paxValue = document.getElementById('paxValue');
const reviewList = document.getElementById('reviewList');
const confirmBtn = document.getElementById('confirmJourneyBtn');

// Populate ONLY the supported stations (ADI, SBI, BRC)
function populateStations() {
  const stations = getActiveStations();
  stationSelect.innerHTML =
    '<option value="">Select a supported station</option>' +
    stations
      .map((s) => `<option value="${escapeHtml(s.code)}">${escapeHtml(s.name)} (${escapeHtml(s.code)})</option>`)
      .join('');
}

function applyModeUI() {
  const isPlatform = mode === 'on_platform';
  modeKicker.textContent = isPlatform ? '🚉 On Platform' : '🚆 Inside Train';
  flowTitle.textContent = editJourneyId
    ? 'Edit your journey'
    : isPlatform
      ? 'Ready to share a ride now'
      : 'Find partners before arrival';
  trainNumberField.hidden = isPlatform;
  trainNumberInput.required = !isPlatform;
  switchModeLink.textContent = isPlatform ? 'Switch to Inside Train' : 'Switch to On Platform';

  if (isPlatform && !editJourneyId) {
    if (!arrivalDateInput.value) arrivalDateInput.value = getTodayIso();
    if (!arrivalTimeInput.value) arrivalTimeInput.value = getNowTimeIso();
  }
}

function updatePaxUI() {
  paxValue.textContent = String(state.passengerCount);
  paxMinus.disabled = state.passengerCount <= 1;
  paxPlus.disabled = state.passengerCount >= APP_CONFIG.maxPassengersPerJourney;
}

function updateCoordBadge() {
  if (state.destinationLat !== null && state.destinationLng !== null) {
    coordStatus.hidden = false;
    coordStatus.className = 'coord-status';
    coordStatus.textContent = `Coordinates saved (${state.destinationLat.toFixed(4)}, ${state.destinationLng.toFixed(4)}) for nearby matching`;
  } else if (destinationInput.value.trim().length >= 2) {
    coordStatus.hidden = false;
    coordStatus.className = 'coord-status manual';
    coordStatus.textContent = 'Custom destination saved (no coordinates — matches by station & area name)';
  } else {
    coordStatus.hidden = true;
  }
}

function getSelectedRadio(name) {
  const checked = form.querySelector(`input[name="${name}"]:checked`);
  return checked ? checked.value : '';
}

function setSelectedRadio(name, value) {
  const target = form.querySelector(`input[name="${name}"][value="${CSS.escape(String(value))}"]`);
  if (target) target.checked = true;
}

function collectPayload() {
  const flex = getSelectedRadio('waitingFlexibility');
  return {
    journey_type: mode,
    train_number: mode === 'inside_train' ? trainNumberInput.value.trim().toUpperCase() : null,
    arrival_station_code: stationSelect.value,
    arrival_date: arrivalDateInput.value,
    arrival_time: arrivalTimeInput.value,
    destination_name: destinationInput.value.trim(),
    destination_lat: state.destinationLat,
    destination_lng: state.destinationLng,
    passenger_count: state.passengerCount,
    luggage: getSelectedRadio('luggage') || 'medium',
    waiting_flexibility: flex ? Number(flex) : null,
  };
}

function renderReview() {
  const data = collectPayload();
  const rows = [
    { label: 'Mode', value: data.journey_type === 'on_platform' ? 'On Platform' : 'Inside Train', step: 1 },
    ...(data.journey_type === 'inside_train'
      ? [{ label: 'Train number', value: data.train_number || '—', step: 1 }]
      : []),
    { label: 'Arrival station', value: formatStationLabel(data.arrival_station_code), step: 1 },
    { label: 'Arrival', value: `${formatDate(data.arrival_date)} at ${formatTime(data.arrival_time)}`, step: 1 },
    { label: 'Waiting flexibility', value: formatFlexibility(data.waiting_flexibility), step: 1 },
    {
      label: 'Destination',
      value:
        data.destination_lat !== null && data.destination_lng !== null
          ? `${data.destination_name} (${data.destination_lat.toFixed(4)}, ${data.destination_lng.toFixed(4)})`
          : data.destination_name,
      step: 2,
    },
    {
      label: 'Passengers',
      value: `${data.passenger_count} passenger${data.passenger_count === 1 ? '' : 's'}`,
      step: 3,
    },
    { label: 'Luggage', value: formatLuggage(data.luggage), step: 3 },
  ];

  reviewList.innerHTML = rows
    .map(
      (row) => `
        <div class="review-row">
          <div>
            <div class="review-label">${escapeHtml(row.label)}</div>
            <div class="review-value">${escapeHtml(row.value)}</div>
          </div>
          <button type="button" class="link-btn" data-jump-step="${row.step}">Edit</button>
        </div>
      `
    )
    .join('');

  reviewList.querySelectorAll('[data-jump-step]').forEach((btn) => {
    btn.addEventListener('click', () => goToStep(Number(btn.dataset.jumpStep)));
  });

  confirmBtn.textContent = editJourneyId ? 'Save Changes & View Matches' : 'Confirm & Find Matches';
}

function goToStep(stepNumber) {
  state.currentStep = stepNumber;
  document.querySelectorAll('.flow-step').forEach((section) => {
    section.hidden = Number(section.dataset.step) !== stepNumber;
  });

  progressText.textContent = `Step ${stepNumber} of 4 · ${STEP_LABELS[stepNumber]}`;
  progressFill.style.width = `${stepNumber * 25}%`;

  if (stepNumber === 4) {
    renderReview();
  }

  const heading = document.querySelector(`#step${stepNumber} h2`);
  heading?.focus();
}

function validateStep1() {
  clearFormErrors(document.getElementById('step1'));
  const data = collectPayload();
  const errors = validateJourneyDetails(data);

  const mapField = {
    train_number: 'trainNumber',
    arrival_station_code: 'stationCode',
    arrival_date: 'arrivalDate',
    arrival_time: 'arrivalTime',
  };

  Object.entries(errors).forEach(([key, msg]) => {
    const id = mapField[key];
    if (id) setFieldError(id, msg);
  });

  const firstKey = Object.keys(errors)[0];
  if (firstKey && mapField[firstKey]) {
    document.getElementById(mapField[firstKey])?.focus();
  }
  return Object.keys(errors).length === 0;
}

function validateStep2() {
  clearFormErrors(document.getElementById('step2'));
  const err = validateDestination(destinationInput.value);
  if (err) {
    setFieldError('destinationInput', err);
    destinationInput.focus();
    return false;
  }
  return true;
}

function validateStep3() {
  const data = collectPayload();
  const errors = validatePartyAndLuggage(data);
  if (Object.keys(errors).length > 0) {
    showMessage('flowError', 'error', Object.values(errors)[0]);
    return false;
  }
  showMessage('flowError', '', '');
  return true;
}

// ---------- Destination Autocomplete (OpenStreetMap Nominatim, optional) ----------
let acTimer = null;
let acAbort = null;
let acItems = [];
let acIndex = -1;

function closeSuggestions() {
  destinationList.hidden = true;
  destinationList.innerHTML = '';
  destinationInput.setAttribute('aria-expanded', 'false');
  acItems = [];
  acIndex = -1;
}

function selectSuggestion(item) {
  destinationInput.value = item.name;
  state.selectedDestinationText = item.name;
  state.destinationLat = Number.isFinite(item.lat) ? item.lat : null;
  state.destinationLng = Number.isFinite(item.lng) ? item.lng : null;
  setFieldError('destinationInput', '');
  updateCoordBadge();
  closeSuggestions();
}

function highlightSuggestion(index) {
  const options = destinationList.querySelectorAll('.ac-option');
  options.forEach((el, idx) => {
    el.classList.toggle('is-active', idx === index);
  });
  acIndex = index;
}

destinationInput.addEventListener('input', () => {
  setFieldError('destinationInput', '');
  const query = destinationInput.value.trim();

  // Clear previously saved coordinates if user edits the text manually
  if (query !== state.selectedDestinationText) {
    state.destinationLat = null;
    state.destinationLng = null;
  }
  updateCoordBadge();

  if (acTimer) clearTimeout(acTimer);
  if (acAbort) acAbort.abort();

  if (query.length < 3) {
    closeSuggestions();
    return;
  }

  acTimer = setTimeout(async () => {
    acAbort = new AbortController();
    const results = await searchDestinationSuggestions(query, stationSelect.value, acAbort.signal);
    if (!results.length) {
      closeSuggestions();
      return;
    }

    acItems = results;
    acIndex = -1;
    destinationList.innerHTML = results
      .map(
        (item, idx) => `
          <div class="ac-option" role="option" data-idx="${idx}" aria-selected="false">
            <strong>${escapeHtml(item.name)}</strong>
            ${item.subtitle ? `<small>${escapeHtml(item.subtitle)}</small>` : ''}
          </div>
        `
      )
      .join('');
    destinationList.hidden = false;
    destinationInput.setAttribute('aria-expanded', 'true');

    destinationList.querySelectorAll('.ac-option').forEach((opt) => {
      opt.addEventListener('mousedown', (event) => {
        event.preventDefault();
        const item = acItems[Number(opt.dataset.idx)];
        if (item) selectSuggestion(item);
      });
    });
  }, 350);
});

destinationInput.addEventListener('keydown', (event) => {
  if (destinationList.hidden || !acItems.length) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    highlightSuggestion((acIndex + 1) % acItems.length);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    highlightSuggestion((acIndex - 1 + acItems.length) % acItems.length);
  } else if (event.key === 'Enter' && acIndex >= 0) {
    event.preventDefault();
    selectSuggestion(acItems[acIndex]);
  } else if (event.key === 'Escape') {
    closeSuggestions();
  }
});

destinationInput.addEventListener('blur', () => {
  setTimeout(closeSuggestions, 150);
});

// Wire controls
switchModeLink.addEventListener('click', (event) => {
  event.preventDefault();
  mode = mode === 'inside_train' ? 'on_platform' : 'inside_train';
  clearFormErrors(document.getElementById('step1'));
  applyModeUI();
});

paxMinus.addEventListener('click', () => {
  if (state.passengerCount > 1) {
    state.passengerCount -= 1;
    updatePaxUI();
  }
});

paxPlus.addEventListener('click', () => {
  if (state.passengerCount < APP_CONFIG.maxPassengersPerJourney) {
    state.passengerCount += 1;
    updatePaxUI();
  }
});

document.getElementById('nextFrom1').addEventListener('click', () => {
  if (validateStep1()) goToStep(2);
});
document.getElementById('backFrom2').addEventListener('click', () => goToStep(1));
document.getElementById('nextFrom2').addEventListener('click', () => {
  if (validateStep2()) goToStep(3);
});
document.getElementById('backFrom3').addEventListener('click', () => goToStep(2));
document.getElementById('nextFrom3').addEventListener('click', () => {
  if (validateStep3()) goToStep(4);
});
document.getElementById('backFrom4').addEventListener('click', () => goToStep(3));

// Submit journey to Supabase
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  showMessage('flowError', '', '');

  if (!validateStep1()) {
    goToStep(1);
    return;
  }
  if (!validateStep2()) {
    goToStep(2);
    return;
  }
  if (!validateStep3()) {
    goToStep(3);
    return;
  }

  const payload = collectPayload();
  setButtonLoading(confirmBtn, true, editJourneyId ? 'Saving changes…' : 'Saving journey…');

  try {
    const saved = editJourneyId
      ? await updateJourney(editJourneyId, payload)
      : await createJourney(payload);
    window.location.href = `results.html?journeyId=${encodeURIComponent(saved.id)}`;
  } catch (err) {
    showMessage('flowError', 'error', err.message || 'Could not save your journey. Please try again.');
    setButtonLoading(confirmBtn, false);
  }
});

// Clear field errors on change
[trainNumberInput, stationSelect, arrivalDateInput, arrivalTimeInput].forEach((el) => {
  el.addEventListener('input', () => setFieldError(el.id, ''));
  el.addEventListener('change', () => setFieldError(el.id, ''));
});

// Bootstrap protected page
(async () => {
  const auth = await requireAuth();
  if (!auth) return;

  populateStations();
  arrivalDateInput.value = getTodayIso();
  arrivalTimeInput.value = getNowTimeIso();

  if (editJourneyId) {
    try {
      const existing = await getJourneyById(editJourneyId);
      if (!existing) {
        authLoading.hidden = true;
        journeyCard.hidden = false;
        form.hidden = true;
        flowTitle.textContent = 'Journey not found';
        showMessage('flowError', 'error', 'This journey could not be found, or you do not have access to edit it. Return to your dashboard to pick another journey.');
        return;
      }

      mode = existing.journey_type;
      trainNumberInput.value = existing.train_number || '';
      stationSelect.value = existing.arrival_station_code || '';
      arrivalDateInput.value = existing.arrival_date || getTodayIso();
      arrivalTimeInput.value = String(existing.arrival_time || '').slice(0, 5);
      if (existing.waiting_flexibility) {
        setSelectedRadio('waitingFlexibility', existing.waiting_flexibility);
      }
      destinationInput.value = existing.destination_name || '';
      state.selectedDestinationText = existing.destination_name || '';
      state.destinationLat = existing.destination_lat;
      state.destinationLng = existing.destination_lng;
      state.passengerCount = Number(existing.passenger_count) || 1;
      setSelectedRadio('luggage', existing.luggage || 'medium');
      updateCoordBadge();
    } catch (err) {
      authLoading.hidden = true;
      journeyCard.hidden = false;
      form.hidden = true;
      flowTitle.textContent = 'Could not load journey';
      showMessage('flowError', 'error', err.message || 'Could not load journey for editing.');
      return;
    }
  }

  applyModeUI();
  updatePaxUI();
  goToStep(1);

  authLoading.hidden = true;
  journeyCard.hidden = false;
})();
