/**
 * RailMates - Dashboard Controller (dashboard.html)
 */

import { requireAuth, signOutUser } from '../auth.js';
import { deleteJourney, getUserActiveGroups, getUserJourneys } from '../api.js';
import {
  escapeHtml,
  formatDate,
  formatLuggage,
  formatMeetingPoint,
  formatStationHtml,
  formatTime,
  getInitials,
  initNavbar,
  renderConfigBannerIfNeeded,
  renderSeatDots,
  showMessage,
} from '../ui.js';

renderConfigBannerIfNeeded();
initNavbar();

const authLoading = document.getElementById('authLoading');
const dashContent = document.getElementById('dashContent');
const logoutBtn = document.getElementById('logoutBtn');
const refreshActivityBtn = document.getElementById('refreshActivityBtn');

logoutBtn.addEventListener('click', async () => {
  logoutBtn.disabled = true;
  logoutBtn.textContent = 'Logging out…';
  try {
    await signOutUser();
    window.location.href = 'login.html?logged_out=1';
  } catch (err) {
    logoutBtn.disabled = false;
    logoutBtn.textContent = 'Logout';
    showMessage('dashError', 'error', err.message || 'Could not log out.');
  }
});

function renderActiveGroups(groups) {
  const wrap = document.getElementById('activeGroupsWrap');
  const list = document.getElementById('activeGroupsList');
  if (!groups || groups.length === 0) {
    wrap.hidden = true;
    list.innerHTML = '';
    return;
  }

  wrap.hidden = false;
  list.innerHTML = groups
    .map((g) => {
      const statusClass = g.status === 'full' ? 'status-full' : g.status === 'closed' ? 'status-closed' : 'status-open';
      const statusLabel = g.status === 'full' ? 'Full' : g.status === 'closed' ? 'Closed' : 'Open';
      const meeting = formatMeetingPoint(g.meeting_point, g.custom_meeting_point);
      return `
        <a href="group.html?id=${encodeURIComponent(g.group_id)}" class="group-item group-card">
          <div class="group-top">
            <span class="group-route">${escapeHtml(g.destination_name)}</span>
            <span class="group-status ${statusClass}">${statusLabel}</span>
          </div>
          <div class="group-meta">
            ${formatStationHtml(g.arrival_station_code)} · ${escapeHtml(formatDate(g.arrival_date))} at ${escapeHtml(formatTime(g.arrival_time))}
          </div>
          <div class="group-meta mt-1">
            Meet at: <strong>${escapeHtml(meeting)}</strong> · ${Number(g.filled_seats)}/${Number(g.max_capacity)} seats
            ${g.is_creator ? ' · <span class="badge" style="margin-top:0;">Creator</span>' : ''}
          </div>
          ${renderSeatDots(g.filled_seats, g.max_capacity)}
        </a>
      `;
    })
    .join('');
}

function renderSavedJourneys(journeys, reloadActivity) {
  const wrap = document.getElementById('savedJourneysWrap');
  const list = document.getElementById('savedJourneysList');
  if (!journeys || journeys.length === 0) {
    wrap.hidden = true;
    list.innerHTML = '';
    return;
  }

  wrap.hidden = false;
  list.innerHTML = journeys
    .map((j) => {
      const isPlatform = j.journey_type === 'on_platform';
      const modeBadge = isPlatform
        ? '<span class="tag-mode platform">On Platform</span>'
        : `<span class="tag-mode">Inside Train${j.train_number ? ` · ${escapeHtml(j.train_number)}` : ''}</span>`;
      return `
        <article class="journey-item" data-journey-id="${escapeHtml(j.id)}">
          <div class="journey-item-top">
            <div>
              <div class="group-route">${escapeHtml(j.destination_name)}</div>
              <div class="group-meta">
                ${formatStationHtml(j.arrival_station_code)} · ${escapeHtml(formatDate(j.arrival_date))} at ${escapeHtml(formatTime(j.arrival_time))}
              </div>
              <div class="group-meta">
                ${Number(j.passenger_count)} passenger${Number(j.passenger_count) === 1 ? '' : 's'} · ${escapeHtml(formatLuggage(j.luggage))}
              </div>
            </div>
            ${modeBadge}
          </div>
          <div class="journey-item-actions">
            <a href="results.html?journeyId=${encodeURIComponent(j.id)}" class="btn btn-primary btn-sm">Find matches</a>
            <a href="journey.html?type=${encodeURIComponent(j.journey_type)}&amp;id=${encodeURIComponent(j.id)}" class="btn btn-outline btn-sm">Edit</a>
            <button type="button" class="btn btn-danger-outline btn-sm" data-open-delete="${escapeHtml(j.id)}">Delete</button>
          </div>
          <div class="confirm-box" data-confirm-delete="${escapeHtml(j.id)}" hidden>
            <p class="text-small"><strong>Delete this saved journey?</strong> Any groups you already created will remain active.</p>
            <div class="confirm-actions">
              <button type="button" class="btn btn-danger btn-sm" data-confirm-yes="${escapeHtml(j.id)}">Yes, delete</button>
              <button type="button" class="btn btn-outline btn-sm" data-confirm-cancel="${escapeHtml(j.id)}">Cancel</button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  list.querySelectorAll('[data-open-delete]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.openDelete;
      list.querySelectorAll('[data-confirm-delete]').forEach((box) => {
        box.hidden = box.dataset.confirmDelete !== id;
      });
    });
  });

  list.querySelectorAll('[data-confirm-cancel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.confirmCancel;
      const box = list.querySelector(`[data-confirm-delete="${CSS.escape(id)}"]`);
      if (box) box.hidden = true;
    });
  });

  list.querySelectorAll('[data-confirm-yes]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.confirmYes;
      btn.disabled = true;
      btn.textContent = 'Deleting…';
      try {
        await deleteJourney(id);
        showMessage('dashToast', 'success', 'Saved journey deleted.');
        await reloadActivity();
      } catch (err) {
        btn.disabled = false;
        btn.textContent = 'Yes, delete';
        showMessage('dashError', 'error', err.message || 'Could not delete journey.');
      }
    });
  });
}

async function loadActivity() {
  const loading = document.getElementById('activityLoading');
  const content = document.getElementById('activityContent');
  const empty = document.getElementById('activityEmpty');
  showMessage('dashError', '', '');

  loading.hidden = false;
  content.hidden = true;

  const [groupsResult, journeysResult] = await Promise.allSettled([
    getUserActiveGroups(),
    getUserJourneys(),
  ]);

  const errors = [];
  const groups = groupsResult.status === 'fulfilled' ? groupsResult.value : (errors.push(groupsResult.reason?.message || 'Could not load active groups.'), []);
  const journeys = journeysResult.status === 'fulfilled' ? journeysResult.value : (errors.push(journeysResult.reason?.message || 'Could not load saved journeys.'), []);

  if (errors.length > 0) {
    showMessage('dashError', 'error', errors[0]);
  }

  renderActiveGroups(groups);
  renderSavedJourneys(journeys, loadActivity);
  empty.hidden = groups.length > 0 || journeys.length > 0;

  loading.hidden = true;
  content.hidden = false;
}

refreshActivityBtn.addEventListener('click', async () => {
  refreshActivityBtn.disabled = true;
  refreshActivityBtn.textContent = 'Refreshing…';
  showMessage('dashToast', '', '');
  try {
    await loadActivity();
  } finally {
    refreshActivityBtn.disabled = false;
    refreshActivityBtn.textContent = 'Refresh';
  }
});

(async () => {
  const auth = await requireAuth();
  if (!auth) return;

  const { profile } = auth;
  document.getElementById('navUserName').textContent = profile.full_name;
  document.getElementById('profileName').textContent = profile.full_name;
  document.getElementById('profileEmail').textContent = profile.email;
  document.getElementById('profileAvatar').textContent = getInitials(profile.full_name);

  authLoading.hidden = true;
  dashContent.hidden = false;

  const params = new URLSearchParams(window.location.search);
  if (params.get('deleted') === '1') {
    showMessage('dashToast', 'success', 'Group deleted successfully.');
  } else if (params.get('left') === '1') {
    showMessage('dashToast', 'success', 'You left the group. You can join or create another group anytime.');
  }

  await loadActivity();
})();
