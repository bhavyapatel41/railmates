/**
 * RailMates - 4-Step Journey Creation & Editing Controller (journey.html)
 * =========================================================================
 * Integrates Leaflet.js + OpenStreetMap tiles with:
 * - Strictly ADI, SBI, and BRC supported stations
 * - Real OpenStreetMap geocoding (Photon primary + throttled Nominatim fallback)
 * - Map click/tap & draggable pin with reverse geocoding
 * - Destination review & confirmation saving { destination_name, destination_lat, destination_lng }
 *   through the existing Supabase journeys create/update flow.
 */

import { APP_CONFIG } from '../config.js';
import { requireAuth } from '../auth.js';
import {
  createJourney,
  getJourneyById,
  reverseGeocodeDestination,
  searchDestinations,
  updateJourney,
} from '../api.js';
import { haversineDistanceKm } from '../matching.js';
import { formatStationLabel, getActiveStations, getStationByCode } from '../stations.js';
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
  lastStationCode: '',
  destinationName: '',
  destinationSubtitle: '',
  destinationLat: null,
  destinationLng: null,
  destinationSource: 'manual', // 'search' | 'map' | 'saved' | 'manual'
};

const STEP_LABELS = {
  1: 'Journey details',
  2: 'Destination & map',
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

// Step 2 map & search elements
const mapStationCodeEl = document.getElementById('mapStationCode');
const mapStationNameEl = document.getElementById('mapStationName');
const recenterMapBtn = document.getElementById('recenterMapBtn');
const changeStationBtn = document.getElementById('changeStationBtn');
const destinationInput = document.getElementById('destinationInput');
const clearSearchBtn = document.getElementById('clearSearchBtn');
const searchDestBtn = document.getElementById('searchDestBtn');
const destinationList = document.getElementById('destinationList');
const searchFeedback = document.getElementById('searchFeedback');
const mapContainer = document.getElementById('destinationMap');
const mapOfflineFallback = document.getElementById('mapOfflineFallback');
const mapCoordHint = document.getElementById('mapCoordHint');
const selectedDestCard = document.getElementById('selectedDestCard');
const selectedDestName = document.getElementById('selectedDestName');
const selectedDestSub = document.getElementById('selectedDestSub');
const selectedDestSource = document.getElementById('selectedDestSource');
const selectedDestCoords = document.getElementById('selectedDestCoords');
const selectedDestDist = document.getElementById('selectedDestDist');
const editDestNameBtn = document.getElementById('editDestNameBtn');
const clearPinBtn = document.getElementById('clearPinBtn');
const destEditWrap = document.getElementById('destEditWrap');
const customDestNameInput = document.getElementById('customDestNameInput');
const saveDestNameBtn = document.getElementById('saveDestNameBtn');
const coordStatus = document.getElementById('coordStatus');

// Step 3 & 4 elements
const paxMinus = document.getElementById('paxMinus');
const paxPlus = document.getElementById('paxPlus');
const paxValue = document.getElementById('paxValue');
const reviewList = document.getElementById('reviewList');
const confirmBtn = document.getElementById('confirmJourneyBtn');

// Leaflet map instances
let map = null;
let stationMarker = null;
let destinationMarker = null;
let routeLine = null;
let reverseAbort = null;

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

function setSearchFeedback(text, isError = false) {
  if (!text) {
    searchFeedback.hidden = true;
    searchFeedback.textContent = '';
    searchFeedback.classList.remove('is-error');
    return;
  }
  searchFeedback.hidden = false;
  searchFeedback.textContent = text;
  searchFeedback.classList.toggle('is-error', isError);
}

function hasCoords() {
  return (
    state.destinationLat !== null &&
    state.destinationLng !== null &&
    Number.isFinite(Number(state.destinationLat)) &&
    Number.isFinite(Number(state.destinationLng))
  );
}

function roundCoord(value) {
  return Math.round(Number(value) * 1e6) / 1e6;
}

function getSelectedRadio(name) {
  const checked = form.querySelector(`input[name="${name}"]:checked`);
  return checked ? checked.value : '';
}

function setSelectedRadio(name, value) {
  const target = form.querySelector(`input[name="${name}"][value="${CSS.escape(String(value))}"]`);
  if (target) target.checked = true;
}

function updateClearSearchButton() {
  clearSearchBtn.hidden = destinationInput.value.length === 0;
}

function updateStationBar() {
  const station = getStationByCode(stationSelect.value);
  if (!station) {
    mapStationCodeEl.textContent = '—';
    mapStationNameEl.textContent = 'Select a station';
    recenterMapBtn.disabled = true;
    return;
  }
  mapStationCodeEl.textContent = station.code;
  mapStationNameEl.textContent = station.name;
  recenterMapBtn.disabled = false;
}

function updateDestinationCard() {
  const station = getStationByCode(stationSelect.value);
  const name = state.destinationName || destinationInput.value.trim();

  if (hasCoords()) {
    const lat = Number(state.destinationLat);
    const lng = Number(state.destinationLng);
    selectedDestCard.hidden = false;
    selectedDestCard.classList.remove('is-manual');
    selectedDestName.textContent = name || 'Pinned location (naming…)';

    if (state.destinationSubtitle) {
      selectedDestSub.hidden = false;
      selectedDestSub.textContent = state.destinationSubtitle;
    } else {
      selectedDestSub.hidden = true;
      selectedDestSub.textContent = '';
    }

    const sourceMap = {
      search: 'From map search',
      map: 'Pinned on map',
      saved: 'Saved location',
    };
    selectedDestSource.textContent = sourceMap[state.destinationSource] || 'Selected location';
    selectedDestCoords.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    mapCoordHint.textContent = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

    if (station) {
      const dist = haversineDistanceKm(station.latitude, station.longitude, lat, lng);
      if (dist !== null) {
        selectedDestDist.hidden = false;
        selectedDestDist.textContent = `~${dist} km from ${station.code}`;
      } else {
        selectedDestDist.hidden = true;
      }
    } else {
      selectedDestDist.hidden = true;
    }

    coordStatus.hidden = true;
    return;
  }

  selectedDestCard.hidden = true;
  destEditWrap.hidden = true;
  mapCoordHint.textContent = '';

  if (destinationInput.value.trim().length >= 2) {
    coordStatus.hidden = false;
    coordStatus.className = 'coord-status manual';
    coordStatus.textContent = 'Custom text destination (no map pin — tap the map or pick a search result to save coordinates)';
  } else {
    coordStatus.hidden = true;
  }
}

// ---------- Leaflet + OpenStreetMap Map ----------

function createStationIcon(stationCode) {
  return window.L.divIcon({
    className: 'rm-station-pin',
    html: `<span class="rm-station-badge">🚆 ${escapeHtml(stationCode)}</span>`,
    iconSize: [74, 30],
    iconAnchor: [37, 15],
  });
}

function createDestinationIcon() {
  return window.L.divIcon({
    className: 'rm-dest-pin',
    html: `<svg width="34" height="44" viewBox="0 0 34 44" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M17 2C8.716 2 2 8.716 2 17c0 10.75 15 25 15 25s15-14.25 15-25C32 8.716 25.284 2 17 2z" fill="#7657f6" stroke="#ffffff" stroke-width="3"/>
      <circle cx="17" cy="16.5" r="6" fill="#ff6b6b" stroke="#ffffff" stroke-width="2"/>
    </svg>`,
    iconSize: [34, 44],
    iconAnchor: [17, 42],
    popupAnchor: [0, -38],
  });
}

function updateRouteLine() {
  if (!map || !window.L) return;
  const station = getStationByCode(stationSelect.value);
  if (routeLine) {
    map.removeLayer(routeLine);
    routeLine = null;
  }
  if (station && hasCoords()) {
    routeLine = window.L.polyline(
      [
        [station.latitude, station.longitude],
        [Number(state.destinationLat), Number(state.destinationLng)],
      ],
      {
        color: '#ff6b6b',
        weight: 3,
        dashArray: '8 8',
        opacity: 0.9,
      }
    ).addTo(map);
  }
}

function renderStationMarker(station) {
  if (!map || !window.L || !station) return;
  if (stationMarker) {
    map.removeLayer(stationMarker);
    stationMarker = null;
  }
  stationMarker = window.L.marker([station.latitude, station.longitude], {
    icon: createStationIcon(station.code),
    zIndexOffset: 200,
    title: formatStationLabel(station.code),
  })
    .addTo(map)
    .bindPopup(`<strong>${escapeHtml(station.name)} (${escapeHtml(station.code)})</strong><br>Your arrival station`);
}

function renderDestinationMarker(openPopup = false) {
  if (!map || !window.L) return;

  if (!hasCoords()) {
    if (destinationMarker) {
      map.removeLayer(destinationMarker);
      destinationMarker = null;
    }
    updateRouteLine();
    return;
  }

  const lat = Number(state.destinationLat);
  const lng = Number(state.destinationLng);
  const label = state.destinationName || 'Selected destination';

  if (destinationMarker) {
    destinationMarker.setLatLng([lat, lng]);
  } else {
    destinationMarker = window.L.marker([lat, lng], {
      icon: createDestinationIcon(),
      draggable: true,
      autoPan: true,
      zIndexOffset: 400,
      title: 'Selected destination (drag to adjust)',
    }).addTo(map);

    destinationMarker.on('dragend', () => {
      const pos = destinationMarker.getLatLng();
      handleMapPinSelection(pos.lat, pos.lng, true);
    });
  }

  destinationMarker.bindPopup(
    `<strong>${escapeHtml(label)}</strong>${
      state.destinationSubtitle ? `<br><small>${escapeHtml(state.destinationSubtitle)}</small>` : ''
    }<br><small>${lat.toFixed(5)}, ${lng.toFixed(5)}</small>`
  );
  if (openPopup) {
    destinationMarker.openPopup();
  }

  updateRouteLine();
}

function fitStationAndDestination() {
  if (!map || !window.L) return;
  const station = getStationByCode(stationSelect.value);
  if (!station) return;

  if (hasCoords()) {
    const bounds = window.L.latLngBounds(
      [station.latitude, station.longitude],
      [Number(state.destinationLat), Number(state.destinationLng)]
    );
    map.fitBounds(bounds, { padding: [46, 46], maxZoom: 15 });
  } else {
    map.setView([station.latitude, station.longitude], 13);
  }
}

function ensureMapInitialized() {
  updateStationBar();
  const station = getStationByCode(stationSelect.value);
  if (!station) return;

  if (!window.L) {
    mapContainer.hidden = true;
    mapOfflineFallback.hidden = false;
    return;
  }

  mapContainer.hidden = false;
  mapOfflineFallback.hidden = true;

  if (!map) {
    map = window.L.map('destinationMap', {
      zoomControl: true,
      scrollWheelZoom: true,
    }).setView([station.latitude, station.longitude], 13);

    window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    }).addTo(map);

    map.on('click', (event) => {
      handleMapPinSelection(event.latlng.lat, event.latlng.lng, true);
    });
  }

  renderStationMarker(station);
  renderDestinationMarker(false);

  // Recalculate layout once #step2 is visible so tiles never clip or render gray
  requestAnimationFrame(() => {
    map.invalidateSize();
    fitStationAndDestination();
  });
}

async function handleMapPinSelection(lat, lng, shouldReverseGeocode = true) {
  closeSuggestions();
  setFieldError('destinationInput', '');
  setSearchFeedback('');

  state.destinationLat = roundCoord(lat);
  state.destinationLng = roundCoord(lng);
  state.destinationSource = 'map';

  if (shouldReverseGeocode) {
    state.destinationName = '';
    state.destinationSubtitle = 'Looking up place name…';
    destinationInput.value = '';
    updateClearSearchButton();
    updateDestinationCard();
    renderDestinationMarker(false);

    if (reverseAbort) reverseAbort.abort();
    reverseAbort = new AbortController();

    try {
      const geo = await reverseGeocodeDestination(state.destinationLat, state.destinationLng, reverseAbort.signal);
      if (geo.name) {
        state.destinationName = geo.name;
        state.destinationSubtitle = geo.subtitle || '';
        destinationInput.value = geo.name;
        setSearchFeedback('Location pinned! You can edit the name below or drag the pin to adjust.');
      } else {
        state.destinationName = '';
        state.destinationSubtitle = 'Could not detect a street/area name for this pin.';
        destEditWrap.hidden = false;
        customDestNameInput.value = '';
        customDestNameInput.focus();
        setSearchFeedback('Pin dropped! Please type a short name for this destination.', true);
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      state.destinationSubtitle = 'Name lookup unavailable right now.';
      destEditWrap.hidden = false;
      customDestNameInput.focus();
    }
  }

  updateClearSearchButton();
  updateDestinationCard();
  renderDestinationMarker(true);
}

function clearSelectedPin() {
  if (reverseAbort) reverseAbort.abort();
  state.destinationLat = null;
  state.destinationLng = null;
  state.destinationName = '';
  state.destinationSubtitle = '';
  state.destinationSource = 'manual';
  destinationInput.value = '';
  customDestNameInput.value = '';
  destEditWrap.hidden = true;
  updateClearSearchButton();
  setSearchFeedback('');
  updateDestinationCard();
  renderDestinationMarker(false);
  const station = getStationByCode(stationSelect.value);
  if (map && station) {
    map.setView([station.latitude, station.longitude], 13);
  }
}

// ---------- Destination Search (Nominatim primary + Photon fallback + fuzzy recovery) ----------

const SEARCH_DEBOUNCE_MS = 350;
let acTimer = null;
let acAbort = null;
let acItems = [];
let acIndex = -1;
let activeSearchId = 0;

function closeSuggestions() {
  destinationList.hidden = true;
  destinationList.innerHTML = '';
  destinationInput.setAttribute('aria-expanded', 'false');
  acItems = [];
  acIndex = -1;
}

function showDropdownStatus(message, { isError = false, showSpinner = false, retryQuery = '' } = {}) {
  const retryHtml = retryQuery
    ? `<button type="button" class="retry-search-btn" data-retry="${escapeHtml(retryQuery)}">Retry</button>`
    : '';
  destinationList.innerHTML = `<div class="ac-status${isError ? ' is-error' : ''}">
    <div class="ac-status-main">
      ${showSpinner ? '<span class="spinner" aria-hidden="true"></span>' : ''}
      <span>${escapeHtml(message)}</span>
    </div>
    ${retryHtml}
  </div>`;
  destinationList.hidden = false;
  destinationInput.setAttribute('aria-expanded', 'true');

  if (retryQuery) {
    const retryBtn = destinationList.querySelector('.retry-search-btn');
    if (retryBtn) {
      retryBtn.addEventListener('mousedown', (event) => {
        event.preventDefault();
        runDestinationSearch(retryQuery);
      });
    }
  }
}

function selectSuggestion(item) {
  activeSearchId += 1;
  if (acTimer) clearTimeout(acTimer);
  if (acAbort) acAbort.abort();
  if (reverseAbort) reverseAbort.abort();
  state.destinationName = item.name;
  state.destinationSubtitle = item.subtitle || '';
  state.destinationLat = roundCoord(item.lat);
  state.destinationLng = roundCoord(item.lng);
  state.destinationSource = 'search';

  destinationInput.value = item.name;
  updateClearSearchButton();
  setFieldError('destinationInput', '');
  setSearchFeedback('Destination selected! Drag the purple pin or click the map if you want to fine-tune it.');
  closeSuggestions();
  updateDestinationCard();
  renderDestinationMarker(true);

  if (map) {
    map.flyTo([state.destinationLat, state.destinationLng], 15, { duration: 0.6 });
  }
}

function highlightSuggestion(index) {
  const options = destinationList.querySelectorAll('.ac-option');
  options.forEach((el, idx) => {
    const active = idx === index;
    el.classList.toggle('is-active', active);
    el.setAttribute('aria-selected', String(active));
  });
  acIndex = index;
}

async function runDestinationSearch(query) {
  const trimmed = String(query || '').trim();
  const station = getStationByCode(stationSelect.value);

  if (trimmed.length < 3) {
    activeSearchId += 1;
    if (acAbort) acAbort.abort();
    closeSuggestions();
    setSearchFeedback('Type at least 3 letters to search, or tap directly on the map.');
    return;
  }

  if (acAbort) acAbort.abort();
  acAbort = new AbortController();
  const searchId = ++activeSearchId;

  setSearchFeedback('');
  showDropdownStatus(`Searching places near ${station ? station.city : 'station'}…`, { showSpinner: true });

  try {
    const { results, failed, errorMessage, isFuzzyMatch } = await searchDestinations(
      trimmed,
      stationSelect.value,
      acAbort.signal
    );

    // Ignore outdated responses even if abort resolved late
    if (searchId !== activeSearchId) return;

    if (failed && results.length === 0) {
      acItems = [];
      showDropdownStatus(errorMessage, { isError: true, retryQuery: trimmed });
      setSearchFeedback(errorMessage, true);
      return;
    }

    if (results.length === 0) {
      acItems = [];
      showDropdownStatus(`No places found for "${trimmed}". Try a nearby landmark or tap the map.`);
      setSearchFeedback('No search match found — try another spelling or tap directly on the map.');
      return;
    }

    acItems = results;
    acIndex = -1;
    const hintHtml = isFuzzyMatch
      ? `<div class="ac-hint">Showing close matches for "${escapeHtml(trimmed)}"</div>`
      : '';
    destinationList.innerHTML =
      hintHtml +
      results
        .map((item, idx) => {
          const distLabel = Number.isFinite(item.distanceKm)
            ? `<span class="ac-distance">${escapeHtml(item.distanceKm.toFixed(item.distanceKm < 10 ? 1 : 0))} km</span>`
            : '';
          return `
            <div class="ac-option" role="option" data-idx="${idx}" aria-selected="false">
              <div class="ac-option-top">
                <strong>${escapeHtml(item.name)}</strong>
                ${distLabel}
              </div>
              ${item.subtitle ? `<small>${escapeHtml(item.subtitle)}</small>` : ''}
            </div>
          `;
        })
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
  } catch (err) {
    if (err?.name === 'AbortError' || searchId !== activeSearchId) return;
    const msg = 'Could not search destinations right now. Tap Retry or pin your spot on the map.';
    showDropdownStatus(msg, { isError: true, retryQuery: trimmed });
    setSearchFeedback(msg, true);
  }
}

destinationInput.addEventListener('input', () => {
  setFieldError('destinationInput', '');
  updateClearSearchButton();
  const query = destinationInput.value.trim();

  // If the user types a new search query different from the selected destination name, clear old pin coordinates
  if (query !== state.destinationName) {
    state.destinationLat = null;
    state.destinationLng = null;
    state.destinationName = '';
    state.destinationSubtitle = '';
    state.destinationSource = 'manual';
    renderDestinationMarker(false);
  }
  updateDestinationCard();

  if (acTimer) clearTimeout(acTimer);
  if (acAbort) acAbort.abort();
  activeSearchId += 1;

  if (query.length < 3) {
    closeSuggestions();
    setSearchFeedback('');
    return;
  }

  acTimer = setTimeout(() => runDestinationSearch(query), SEARCH_DEBOUNCE_MS);
});

searchDestBtn.addEventListener('click', () => {
  if (acTimer) clearTimeout(acTimer);
  runDestinationSearch(destinationInput.value);
});

clearSearchBtn.addEventListener('click', () => {
  activeSearchId += 1;
  if (acTimer) clearTimeout(acTimer);
  if (acAbort) acAbort.abort();
  closeSuggestions();
  clearSelectedPin();
  destinationInput.focus();
});

destinationInput.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown' && !destinationList.hidden && acItems.length) {
    event.preventDefault();
    highlightSuggestion((acIndex + 1) % acItems.length);
  } else if (event.key === 'ArrowUp' && !destinationList.hidden && acItems.length) {
    event.preventDefault();
    highlightSuggestion((acIndex - 1 + acItems.length) % acItems.length);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    if (!destinationList.hidden && acIndex >= 0 && acItems[acIndex]) {
      selectSuggestion(acItems[acIndex]);
    } else {
      if (acTimer) clearTimeout(acTimer);
      runDestinationSearch(destinationInput.value);
    }
  } else if (event.key === 'Escape') {
    closeSuggestions();
  }
});

destinationInput.addEventListener('blur', () => {
  setTimeout(closeSuggestions, 160);
});

// Selected destination card buttons
recenterMapBtn.addEventListener('click', () => {
  const station = getStationByCode(stationSelect.value);
  if (map && station) {
    map.flyTo([station.latitude, station.longitude], 13, { duration: 0.5 });
  }
});

changeStationBtn.addEventListener('click', () => goToStep(1));

clearPinBtn.addEventListener('click', () => {
  clearSelectedPin();
  destinationInput.focus();
});

editDestNameBtn.addEventListener('click', () => {
  destEditWrap.hidden = !destEditWrap.hidden;
  if (!destEditWrap.hidden) {
    customDestNameInput.value = state.destinationName || destinationInput.value.trim();
    customDestNameInput.focus();
  }
});

saveDestNameBtn.addEventListener('click', () => {
  const label = customDestNameInput.value.trim();
  const err = validateDestination(label);
  if (err) {
    setFieldError('destinationInput', err);
    customDestNameInput.focus();
    return;
  }
  state.destinationName = label;
  destinationInput.value = label;
  destEditWrap.hidden = true;
  setFieldError('destinationInput', '');
  updateClearSearchButton();
  updateDestinationCard();
  renderDestinationMarker(false);
});

// ---------- Form Data, Steps & Validation ----------

function collectPayload() {
  const flex = getSelectedRadio('waitingFlexibility');
  const finalName = (state.destinationName || destinationInput.value).trim();
  return {
    journey_type: mode,
    train_number: mode === 'inside_train' ? trainNumberInput.value.trim().toUpperCase() : null,
    arrival_station_code: stationSelect.value,
    arrival_date: arrivalDateInput.value,
    arrival_time: arrivalTimeInput.value,
    destination_name: finalName,
    destination_lat: hasCoords() ? Number(state.destinationLat) : null,
    destination_lng: hasCoords() ? Number(state.destinationLng) : null,
    passenger_count: state.passengerCount,
    luggage: getSelectedRadio('luggage') || 'medium',
    waiting_flexibility: flex ? Number(flex) : null,
  };
}

function renderReview() {
  const data = collectPayload();
  const station = getStationByCode(data.arrival_station_code);
  const dist =
    station && data.destination_lat !== null && data.destination_lng !== null
      ? haversineDistanceKm(station.latitude, station.longitude, data.destination_lat, data.destination_lng)
      : null;

  const destText =
    data.destination_lat !== null && data.destination_lng !== null
      ? `${data.destination_name} (${data.destination_lat.toFixed(5)}, ${data.destination_lng.toFixed(5)})${
          dist !== null ? ` · ~${dist} km from ${station.code}` : ''
        }`
      : `${data.destination_name} (custom text, no map pin)`;

  const rows = [
    { label: 'Mode', value: data.journey_type === 'on_platform' ? 'On Platform' : 'Inside Train', step: 1 },
    ...(data.journey_type === 'inside_train'
      ? [{ label: 'Train number', value: data.train_number || '—', step: 1 }]
      : []),
    { label: 'Arrival station', value: formatStationLabel(data.arrival_station_code), step: 1 },
    { label: 'Arrival', value: `${formatDate(data.arrival_date)} at ${formatTime(data.arrival_time)}`, step: 1 },
    { label: 'Waiting flexibility', value: formatFlexibility(data.waiting_flexibility), step: 1 },
    { label: 'Destination', value: destText, step: 2 },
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

  journeyCard.classList.toggle('is-map-step', stepNumber === 2);
  progressText.textContent = `Step ${stepNumber} of 4 · ${STEP_LABELS[stepNumber]}`;
  progressFill.style.width = `${stepNumber * 25}%`;

  if (stepNumber === 2) {
    ensureMapInitialized();
    updateDestinationCard();
  } else if (stepNumber === 4) {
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
  const candidate = (state.destinationName || destinationInput.value).trim();
  const err = validateDestination(candidate);
  if (err) {
    setFieldError('destinationInput', hasCoords() ? 'Please give your pinned location a short name (at least 2 characters).' : err);
    if (hasCoords()) {
      destEditWrap.hidden = false;
      customDestNameInput.focus();
    } else {
      destinationInput.focus();
    }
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

// Clear incompatible city pin if user changes station city (e.g., ADI <-> BRC)
stationSelect.addEventListener('change', () => {
  const next = getStationByCode(stationSelect.value);
  const prev = getStationByCode(state.lastStationCode);
  if (next && prev && next.city !== prev.city && (hasCoords() || destinationInput.value.trim())) {
    clearSelectedPin();
    setSearchFeedback(`Station changed to ${next.name} (${next.code}) — please pick a destination near ${next.city}.`);
  }
  state.lastStationCode = stationSelect.value;
  updateStationBar();
  if (map && next) {
    renderStationMarker(next);
    updateRouteLine();
  }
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

// Submit journey to Supabase (existing flow & columns — no schema change!)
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
      state.lastStationCode = existing.arrival_station_code || '';
      arrivalDateInput.value = existing.arrival_date || getTodayIso();
      arrivalTimeInput.value = String(existing.arrival_time || '').slice(0, 5);
      if (existing.waiting_flexibility) {
        setSelectedRadio('waitingFlexibility', existing.waiting_flexibility);
      }
      destinationInput.value = existing.destination_name || '';
      state.destinationName = existing.destination_name || '';
      state.destinationLat = existing.destination_lat;
      state.destinationLng = existing.destination_lng;
      state.destinationSource = existing.destination_lat !== null && existing.destination_lng !== null ? 'saved' : 'manual';
      state.passengerCount = Number(existing.passenger_count) || 1;
      setSelectedRadio('luggage', existing.luggage || 'medium');
      updateClearSearchButton();
      updateDestinationCard();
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
  updateStationBar();
  goToStep(1);

  authLoading.hidden = true;
  journeyCard.hidden = false;
})();
