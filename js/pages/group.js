/**
 * RailMates - Group Details, Management & Private Chat Controller (group.html)
 */

import { requireAuth } from '../auth.js';
import {
  deleteGroup,
  deleteGroupMessage,
  getGroupDetails,
  getGroupMessages,
  getUserJourneys,
  isDateCompatibleForJoin,
  joinGroup,
  leaveGroup,
  sendGroupMessage,
  updateGroupDetails,
} from '../api.js';
import { formatStationLabel, getMeetingPointsForStation } from '../stations.js';
import {
  clearFormErrors,
  escapeHtml,
  formatDate,
  formatFlexibility,
  formatLuggage,
  formatMeetingPoint,
  formatTime,
  getInitials,
  renderConfigBannerIfNeeded,
  renderSeatDots,
  setButtonLoading,
  setFieldError,
  showMessage,
} from '../ui.js';
import { validateUpdateGroupForm } from '../validation.js';

renderConfigBannerIfNeeded();

const params = new URLSearchParams(window.location.search);
const groupId = params.get('id');
const journeyIdParam = params.get('journeyId');

const loadingState = document.getElementById('loadingState');
const pageError = document.getElementById('pageError');
const pageErrorText = document.getElementById('pageErrorText');
const groupContent = document.getElementById('groupContent');
const backLink = document.getElementById('backLink');

const joinPanel = document.getElementById('joinPanel');
const joinJourneySelectWrap = document.getElementById('joinJourneySelectWrap');
const joinJourneySelect = document.getElementById('joinJourneySelect');
const noMatchingJourneyNotice = document.getElementById('noMatchingJourneyNotice');
const requiredStationLabel = document.getElementById('requiredStationLabel');
const joinGroupBtn = document.getElementById('joinGroupBtn');

const memberActions = document.getElementById('memberActions');
const showEditGroupBtn = document.getElementById('showEditGroupBtn');
const editGroupForm = document.getElementById('editGroupForm');
const editMeetingPointChips = document.getElementById('editMeetingPointChips');
const editCustomMeetingField = document.getElementById('editCustomMeetingField');
const editCustomMeetingInput = document.getElementById('editCustomMeetingPoint');
const editGroupStatus = document.getElementById('editGroupStatus');
const editGroupNote = document.getElementById('editGroupNote');
const saveEditGroupBtn = document.getElementById('saveEditGroupBtn');
const cancelEditGroupBtn = document.getElementById('cancelEditGroupBtn');

const showLeaveConfirmBtn = document.getElementById('showLeaveConfirmBtn');
const showDeleteConfirmBtn = document.getElementById('showDeleteConfirmBtn');
const leaveConfirmBox = document.getElementById('leaveConfirmBox');
const leaveWarningText = document.getElementById('leaveWarningText');
const confirmLeaveBtn = document.getElementById('confirmLeaveBtn');
const cancelLeaveBtn = document.getElementById('cancelLeaveBtn');
const deleteConfirmBox = document.getElementById('deleteConfirmBox');
const confirmDeleteBtn = document.getElementById('confirmDeleteBtn');
const cancelDeleteBtn = document.getElementById('cancelDeleteBtn');

const chatSection = document.getElementById('chatSection');
const chatBox = document.getElementById('chatBox');
const chatForm = document.getElementById('chatForm');
const chatInput = document.getElementById('chatInput');
const sendMsgBtn = document.getElementById('sendMsgBtn');
const refreshChatBtn = document.getElementById('refreshChatBtn');

let currentGroup = null;
let eligibleJourneys = [];

function showFatalError(message) {
  loadingState.hidden = true;
  groupContent.hidden = true;
  pageError.hidden = false;
  pageErrorText.textContent = message;
}

function setupEditForm(group) {
  const presets = getMeetingPointsForStation(group.arrival_station_code);
  const allOptions = [
    ...presets,
    { value: 'Other', label: 'Other', emoji: '📍' },
  ];

  // If the current meeting point isn't one of the preset labels, select "Other"
  const matchedPreset = presets.some((p) => p.value === group.meeting_point);
  const selectedValue = matchedPreset ? group.meeting_point : 'Other';

  editMeetingPointChips.innerHTML = allOptions
    .map(
      (opt) => `
        <label class="chip">
          <input type="radio" name="editMeetingPoint" value="${escapeHtml(opt.value)}" ${opt.value === selectedValue ? 'checked' : ''}>
          <span>
            <span class="chip-emoji" aria-hidden="true">${opt.emoji}</span>
            ${escapeHtml(opt.label)}
          </span>
        </label>
      `
    )
    .join('');

  const isOther = selectedValue === 'Other';
  editCustomMeetingField.hidden = !isOther;
  editCustomMeetingInput.value =
    group.meeting_point === 'Other'
      ? group.custom_meeting_point || ''
      : !matchedPreset
        ? group.meeting_point
        : '';

  editGroupStatus.value = group.status === 'closed' ? 'closed' : 'open';
  editGroupNote.value = group.note || '';

  editMeetingPointChips.querySelectorAll('input[name="editMeetingPoint"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      const showCustom = radio.value === 'Other' && radio.checked;
      editCustomMeetingField.hidden = !showCustom;
      if (!showCustom) {
        editCustomMeetingInput.value = '';
        setFieldError('editCustomMeetingPoint', '');
      } else {
        editCustomMeetingInput.focus();
      }
      document.getElementById('editMeetingPointError').textContent = '';
      editMeetingPointChips.closest('.form-field')?.classList.remove('has-error');
    });
  });
}

function closeEditForm() {
  editGroupForm.hidden = true;
  showEditGroupBtn.setAttribute('aria-expanded', 'false');
  showEditGroupBtn.textContent = 'Edit Group';
  showMessage('editGroupError', '', '');
  clearFormErrors(editGroupForm);
}

function renderGroup(group) {
  currentGroup = group;

  if (journeyIdParam) {
    backLink.href = `results.html?journeyId=${encodeURIComponent(journeyIdParam)}`;
    backLink.textContent = '← Back to matches';
  }

  const statusBadge = document.getElementById('groupStatusBadge');
  statusBadge.className = `group-status ${
    group.status === 'full' ? 'status-full' : group.status === 'closed' ? 'status-closed' : 'status-open'
  }`;
  statusBadge.textContent = group.status === 'full' ? 'Full' : group.status === 'closed' ? 'Closed' : 'Open';

  const roleBadge = document.getElementById('groupRoleBadge');
  if (group.is_creator) {
    roleBadge.textContent = 'Creator';
    roleBadge.hidden = false;
  } else if (group.is_member) {
    roleBadge.textContent = 'Member';
    roleBadge.hidden = false;
  } else {
    roleBadge.hidden = true;
  }

  document.getElementById('groupSeatsBadge').textContent =
    `${group.available_seats} seat${group.available_seats === 1 ? '' : 's'} left`;

  document.getElementById('groupTitle').textContent =
    `${group.arrival_station_code} → ${group.destination_name}`;

  const meeting = formatMeetingPoint(group.meeting_point, group.custom_meeting_point);
  document.getElementById('groupSubtitle').textContent =
    `Meet at ${meeting} · Started by ${group.creator_first_name || 'RailMate'}`;

  document.getElementById('groupMetaGrid').innerHTML = `
    <div>
      <dt>Arrival station</dt>
      <dd>${escapeHtml(formatStationLabel(group.arrival_station_code))}</dd>
    </div>
    <div>
      <dt>Arrival</dt>
      <dd>${escapeHtml(formatDate(group.arrival_date))} · ${escapeHtml(formatTime(group.arrival_time))}</dd>
    </div>
    <div>
      <dt>Meeting point</dt>
      <dd>${escapeHtml(meeting)}</dd>
    </div>
    <div>
      <dt>Capacity</dt>
      <dd>${Number(group.filled_seats)} / ${Number(group.max_capacity)} seats filled</dd>
    </div>
    <div>
      <dt>Luggage</dt>
      <dd>${escapeHtml(formatLuggage(group.luggage_level))}</dd>
    </div>
    <div>
      <dt>Wait flexibility</dt>
      <dd>${escapeHtml(formatFlexibility(group.waiting_flexibility))}</dd>
    </div>
  `;

  document.getElementById('seatDotsWrap').innerHTML = renderSeatDots(group.filled_seats, group.max_capacity);

  // Private note (returned by backend ONLY for members)
  const noteWrap = document.getElementById('groupNoteWrap');
  if (group.is_member && group.note) {
    noteWrap.hidden = false;
    document.getElementById('groupNoteText').textContent = group.note;
  } else {
    noteWrap.hidden = true;
  }

  renderMembers(group);
  renderControls(group);
}

function renderMembers(group) {
  const privacyNote = document.getElementById('memberPrivacyNote');
  const memberList = document.getElementById('memberList');

  if (group.is_member) {
    privacyNote.hidden = true;
    const rows = (group.members || []).map((m) => `
      <div class="member-row">
        <div class="member">
          <div class="avatar avatar-sm" aria-hidden="true">${escapeHtml(getInitials(m.display_name))}</div>
          <div>
            <div>${escapeHtml(m.display_name)}${m.is_me ? ' (You)' : ''}</div>
            <div class="member-meta">
              ${Number(m.passenger_count)} passenger${Number(m.passenger_count) === 1 ? '' : 's'}
              ${m.is_creator ? ' · Creator' : ''}
            </div>
          </div>
        </div>
      </div>
    `);

    for (let i = 0; i < Number(group.available_seats); i += 1) {
      rows.push(`
        <div class="member empty">
          <div class="avatar avatar-sm" aria-hidden="true">+</div>
          <span>Open seat waiting for a co-passenger</span>
        </div>
      `);
    }

    memberList.innerHTML = rows.join('');
    return;
  }

  // Non-member view: protect identities and emails
  privacyNote.hidden = false;
  const slots = [];
  for (let i = 0; i < Number(group.filled_seats); i += 1) {
    slots.push(`
      <div class="member">
        <div class="avatar avatar-sm" aria-hidden="true">👤</div>
        <span>Passenger seat reserved</span>
      </div>
    `);
  }
  for (let i = 0; i < Number(group.available_seats); i += 1) {
    slots.push(`
      <div class="member empty">
        <div class="avatar avatar-sm" aria-hidden="true">+</div>
        <span>Open seat available</span>
      </div>
    `);
  }
  memberList.innerHTML = slots.join('');
}

function renderControls(group) {
  leaveConfirmBox.hidden = true;
  deleteConfirmBox.hidden = true;
  closeEditForm();

  if (group.is_member) {
    joinPanel.hidden = true;
    memberActions.hidden = false;
    chatSection.hidden = false;

    showEditGroupBtn.hidden = !group.is_creator;
    showDeleteConfirmBtn.hidden = !group.is_creator;
    if (group.is_creator) {
      setupEditForm(group);
    }

    leaveWarningText.textContent =
      group.is_creator && Number(group.member_count) > 1
        ? 'Since you are the creator, ownership will pass to the next member who joined.'
        : group.is_creator
          ? 'You are the only member, so leaving will remove this empty group.'
          : 'Your seat will open up for another passenger, and you can join or create another group anytime.';

    loadChatMessages();
    return;
  }

  memberActions.hidden = true;
  chatSection.hidden = true;
  joinPanel.hidden = false;

  if (group.status === 'closed' || Number(group.available_seats) === 0) {
    joinJourneySelectWrap.hidden = true;
    noMatchingJourneyNotice.hidden = true;
    joinGroupBtn.disabled = true;
    joinGroupBtn.textContent = group.status === 'closed' ? 'Group Closed' : 'Group Full';
    return;
  }

  if (eligibleJourneys.length === 0) {
    joinJourneySelectWrap.hidden = true;
    noMatchingJourneyNotice.hidden = false;
    requiredStationLabel.textContent = formatStationLabel(group.arrival_station_code);
    joinGroupBtn.disabled = true;
    joinGroupBtn.textContent = 'Create matching journey to join';
    return;
  }

  noMatchingJourneyNotice.hidden = true;
  joinJourneySelectWrap.hidden = false;

  joinJourneySelect.innerHTML = eligibleJourneys
    .map((j) => {
      const dateOk = isDateCompatibleForJoin(group.arrival_date, j.arrival_date);
      const fits = Number(j.passenger_count) <= Number(group.available_seats);
      const enabled = dateOk && fits;
      const reason = !dateOk ? ' — different arrival date' : !fits ? ' — not enough seats' : '';
      const label = `${j.destination_name} (${formatDate(j.arrival_date)} ${formatTime(j.arrival_time)}, ${j.passenger_count} pax)${reason}`;
      return `<option value="${escapeHtml(j.id)}" ${j.id === journeyIdParam ? 'selected' : ''} ${enabled ? '' : 'disabled'}>${escapeHtml(label)}</option>`;
    })
    .join('');

  const firstEnabled = [...joinJourneySelect.options].find((opt) => !opt.disabled);
  if (!firstEnabled) {
    const anyDateOk = eligibleJourneys.some((j) => isDateCompatibleForJoin(group.arrival_date, j.arrival_date));
    joinGroupBtn.disabled = true;
    joinGroupBtn.textContent = anyDateOk
      ? 'Not enough seats for your party'
      : 'No journey on a matching arrival date';
  } else {
    if (joinJourneySelect.selectedOptions[0]?.disabled) {
      firstEnabled.selected = true;
    }
    joinGroupBtn.disabled = false;
    joinGroupBtn.textContent = 'Join Group';
  }
}

async function loadChatMessages() {
  if (!currentGroup?.is_member) return;
  try {
    const messages = await getGroupMessages(currentGroup.id);
    if (!messages.length) {
      chatBox.innerHTML =
        '<p class="text-muted text-small mb-0">No messages yet. Say hi and confirm your exact meeting point!</p>';
      return;
    }

    chatBox.innerHTML = messages
      .map((msg) => {
        const ts = new Date(msg.created_at);
        const timeText = Number.isNaN(ts.getTime())
          ? ''
          : ts.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
        const deleteBtn = msg.is_me
          ? `<button type="button" class="chat-msg-delete" data-delete-msg="${escapeHtml(msg.id)}" aria-label="Delete your message">Delete</button>`
          : '';
        return `
          <div class="chat-msg ${msg.is_me ? 'mine' : ''}">
            <div class="chat-msg-head">
              <span>${escapeHtml(msg.is_me ? 'You' : msg.sender_name || 'Member')}</span>
              <span class="chat-msg-meta">${escapeHtml(timeText)} ${deleteBtn}</span>
            </div>
            <div class="chat-msg-text">${escapeHtml(msg.message)}</div>
          </div>
        `;
      })
      .join('');

    chatBox.querySelectorAll('[data-delete-msg]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = '…';
        try {
          await deleteGroupMessage(btn.dataset.deleteMsg);
          await loadChatMessages();
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Delete';
          showMessage('toast', 'error', err.message || 'Could not delete message.');
        }
      });
    });

    chatBox.scrollTop = chatBox.scrollHeight;
  } catch (err) {
    chatBox.innerHTML = `<p class="error-text" style="display:block;">${escapeHtml(err.message || 'Could not load messages.')}</p>`;
  }
}

async function refreshAll() {
  const [group, allJourneys] = await Promise.all([getGroupDetails(groupId), getUserJourneys()]);
  eligibleJourneys = allJourneys.filter((j) => j.arrival_station_code === group.arrival_station_code);
  renderGroup(group);
}

// Actions
joinGroupBtn.addEventListener('click', async () => {
  const chosenJourneyId = joinJourneySelect.value;
  if (!chosenJourneyId) return;

  showMessage('toast', '', '');
  setButtonLoading(joinGroupBtn, true, 'Joining group…');
  try {
    await joinGroup({ groupId: currentGroup.id, journeyId: chosenJourneyId });
    setButtonLoading(joinGroupBtn, false);
    await refreshAll();
    showMessage('toast', 'success', 'You joined the group! You can now view members and use the private group chat.');
  } catch (err) {
    setButtonLoading(joinGroupBtn, false);
    showMessage('toast', 'error', err.message || 'Could not join this group.');
    // Refresh group so true seat count/status is shown after any concurrent change
    try {
      await refreshAll();
    } catch {
      // Keep original error message visible
    }
  }
});

// Creator-only Edit Group
showEditGroupBtn.addEventListener('click', () => {
  leaveConfirmBox.hidden = true;
  deleteConfirmBox.hidden = true;
  if (editGroupForm.hidden) {
    setupEditForm(currentGroup);
    editGroupForm.hidden = false;
    showEditGroupBtn.setAttribute('aria-expanded', 'true');
    showEditGroupBtn.textContent = 'Hide Edit';
  } else {
    closeEditForm();
  }
});

cancelEditGroupBtn.addEventListener('click', closeEditForm);

editGroupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormErrors(editGroupForm);
  showMessage('editGroupError', '', '');

  const checkedMeeting = editGroupForm.querySelector('input[name="editMeetingPoint"]:checked');
  const meetingPoint = checkedMeeting ? checkedMeeting.value : '';
  const customMeetingPoint = editCustomMeetingInput.value.trim();
  const note = editGroupNote.value.trim();
  const status = editGroupStatus.value;

  const errors = validateUpdateGroupForm({ meetingPoint, customMeetingPoint, note, status });
  if (Object.keys(errors).length > 0) {
    if (errors.meetingPoint) {
      document.getElementById('editMeetingPointError').textContent = errors.meetingPoint;
      editMeetingPointChips.closest('.form-field')?.classList.add('has-error');
    }
    if (errors.customMeetingPoint) setFieldError('editCustomMeetingPoint', errors.customMeetingPoint);
    if (errors.note) setFieldError('editGroupNote', errors.note);
    if (errors.status) setFieldError('editGroupStatus', errors.status);
    return;
  }

  setButtonLoading(saveEditGroupBtn, true, 'Saving…');
  try {
    await updateGroupDetails({
      groupId: currentGroup.id,
      meetingPoint,
      customMeetingPoint: meetingPoint === 'Other' ? customMeetingPoint : null,
      note,
      status,
    });
    await refreshAll();
    showMessage('toast', 'success', 'Group details updated.');
  } catch (err) {
    showMessage('editGroupError', 'error', err.message || 'Could not update group.');
  } finally {
    setButtonLoading(saveEditGroupBtn, false);
  }
});

// Leave Group
showLeaveConfirmBtn.addEventListener('click', () => {
  deleteConfirmBox.hidden = true;
  closeEditForm();
  leaveConfirmBox.hidden = false;
});
cancelLeaveBtn.addEventListener('click', () => {
  leaveConfirmBox.hidden = true;
});

confirmLeaveBtn.addEventListener('click', async () => {
  setButtonLoading(confirmLeaveBtn, true, 'Leaving…');
  try {
    const result = await leaveGroup(currentGroup.id);
    if (journeyIdParam) {
      window.location.href = `results.html?journeyId=${encodeURIComponent(journeyIdParam)}&left=1`;
    } else if (result?.group_deleted) {
      window.location.href = 'dashboard.html?left=1';
    } else {
      await refreshAll();
      setButtonLoading(confirmLeaveBtn, false);
      showMessage('toast', 'success', 'You left the group. You can join or create another group anytime.');
    }
  } catch (err) {
    showMessage('toast', 'error', err.message || 'Could not leave group.');
    setButtonLoading(confirmLeaveBtn, false);
  }
});

// Creator-only Delete Group
showDeleteConfirmBtn.addEventListener('click', () => {
  leaveConfirmBox.hidden = true;
  closeEditForm();
  deleteConfirmBox.hidden = false;
});
cancelDeleteBtn.addEventListener('click', () => {
  deleteConfirmBox.hidden = true;
});

confirmDeleteBtn.addEventListener('click', async () => {
  setButtonLoading(confirmDeleteBtn, true, 'Deleting…');
  try {
    await deleteGroup(currentGroup.id);
    window.location.href = journeyIdParam
      ? `results.html?journeyId=${encodeURIComponent(journeyIdParam)}&deleted=1`
      : 'dashboard.html?deleted=1';
  } catch (err) {
    showMessage('toast', 'error', err.message || 'Could not delete group.');
    setButtonLoading(confirmDeleteBtn, false);
  }
});

// Private group chat
refreshChatBtn.addEventListener('click', async () => {
  setButtonLoading(refreshChatBtn, true, 'Refreshing…');
  try {
    await loadChatMessages();
  } finally {
    setButtonLoading(refreshChatBtn, false);
  }
});

chatForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  setFieldError('chatInput', '');
  const text = chatInput.value.trim();
  if (!text) {
    setFieldError('chatInput', 'Please enter a message before sending.');
    chatInput.focus();
    return;
  }

  setButtonLoading(sendMsgBtn, true, 'Sending…');
  try {
    await sendGroupMessage(currentGroup.id, text);
    chatInput.value = '';
    await loadChatMessages();
  } catch (err) {
    setFieldError('chatInput', err.message || 'Could not send message.');
  } finally {
    setButtonLoading(sendMsgBtn, false);
  }
});

chatInput.addEventListener('input', () => setFieldError('chatInput', ''));

// Bootstrap protected page
(async () => {
  const auth = await requireAuth();
  if (!auth) return;

  if (!groupId) {
    showFatalError('No group ID was provided. Please open a group from your dashboard or search results.');
    return;
  }

  try {
    await refreshAll();
    loadingState.hidden = true;
    groupContent.hidden = false;

    if (params.get('created') === '1') {
      showMessage('toast', 'success', 'Group created! Fellow passengers heading your way can now find and join it.');
    }
  } catch (err) {
    showFatalError(err.message || 'Could not load this group.');
  }
})();
