// app.js — The Home Secretary frontend. Vanilla JS, no build step, no framework.

const state = {
  token: localStorage.getItem('hs_token') || null,
  user: null,
  members: [],
  calendarMonth: new Date(),
  lastSeenNotifId: null,
};

const API = '';

// ---------- Real PWA behaviour: service worker + offline shell caching ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* offline caching unavailable — app still works online */ });
  });
}

// ---------- Real desktop notifications (Notification API), on top of the in-app bell ----------
function ensureNotificationPermission() {
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission();
  }
}
function fireDesktopNotification(message) {
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification('The Home Secretary', { body: message, icon: undefined });
  }
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    logout();
    throw new Error(data.error || 'Session expired.');
  }
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 3200);
}

function memberName(id) {
  const m = state.members.find((x) => x.id === id);
  return m ? m.name : 'Unknown member';
}

// ================= AUTH =================
document.querySelectorAll('.auth-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.auth-tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('loginForm').classList.toggle('hidden', btn.dataset.tab !== 'login');
    document.getElementById('registerForm').classList.toggle('hidden', btn.dataset.tab !== 'register');
    document.getElementById('authError').classList.add('hidden');
  });
});

document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await api('/api/login', {
      method: 'POST',
      body: { email: document.getElementById('loginEmail').value, password: document.getElementById('loginPassword').value },
    });
    onAuthed(data);
  } catch (err) {
    authError(err.message);
  }
});

document.getElementById('registerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await api('/api/register', {
      method: 'POST',
      body: {
        name: document.getElementById('regName').value,
        email: document.getElementById('regEmail').value,
        password: document.getElementById('regPassword').value,
        householdName: document.getElementById('regHousehold').value,
      },
    });
    onAuthed(data);
  } catch (err) {
    authError(err.message);
  }
});

function authError(msg) {
  const el = document.getElementById('authError');
  el.textContent = msg;
  el.classList.remove('hidden');
}

function onAuthed({ token, user }) {
  state.token = token;
  state.user = user;
  localStorage.setItem('hs_token', token);
  document.getElementById('authScreen').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');
  document.getElementById('meName').textContent = user.name;
  document.getElementById('newMemberBtn').classList.toggle('hidden', user.role !== 'admin');
  ensureNotificationPermission();
  boot();
}

function logout() {
  state.token = null;
  state.user = null;
  localStorage.removeItem('hs_token');
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('authScreen').classList.remove('hidden');
  clearInterval(window._pollHandle);
}
document.getElementById('logoutBtn').addEventListener('click', logout);

// ================= NAV =================
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    document.getElementById('view-' + tab.dataset.view).classList.add('active');
    document.getElementById('notifDrawer').classList.add('hidden');
    if (tab.dataset.view === 'calendar') loadEvents();
    if (tab.dataset.view === 'chores') { loadChores(); loadSummary(); }
    if (tab.dataset.view === 'shopping') loadShopping();
    if (tab.dataset.view === 'holiday') loadHoliday();
    if (tab.dataset.view === 'household') loadMembers();
  });
});

// ================= MODAL HELPERS =================
function openModal(html) {
  document.getElementById('modalBox').innerHTML = html;
  document.getElementById('modalOverlay').classList.remove('hidden');
  const firstField = document.querySelector('#modalBox input, #modalBox select, #modalBox textarea');
  if (firstField) firstField.focus();
}
function closeModal() { document.getElementById('modalOverlay').classList.add('hidden'); }
document.getElementById('modalOverlay').addEventListener('click', (e) => { if (e.target.id === 'modalOverlay') closeModal(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.getElementById('modalOverlay').classList.contains('hidden')) closeModal();
});

// ================= EVENTS (Calendar) =================
async function loadEvents() {
  const { events } = await api('/api/events');
  state.events = events;
  renderCalendarGrid();
  renderEventList();
}

function renderEventList() {
  const container = document.getElementById('eventList');
  const events = state.events || [];
  if (!events.length) { container.innerHTML = '<div class="empty-state">No events yet. Create one to get the household on the same page.</div>'; return; }
  container.innerHTML = events
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .map((e) => `
      <div class="card">
        <h4>${escapeHtml(e.title)}</h4>
        <div class="meta">${e.date}${e.time ? ' at ' + e.time : ''}${e.location ? ' · ' + escapeHtml(e.location) : ''}</div>
        ${e.description ? `<div class="desc">${escapeHtml(e.description)}</div>` : ''}
        <div class="meta">Created by ${memberName(e.creatorId)}${e.recurrence !== 'none' ? ' · repeats ' + e.recurrence : ''}</div>
        ${e.creatorId === state.user.id ? `<div class="row-actions"><button class="btn-secondary" onclick="openHideModal('${e.id}')">Hide from a member</button></div>` : ''}
      </div>
    `).join('');
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function renderCalendarGrid() {
  const events = state.events || [];
  const month = state.calendarMonth;
  const year = month.getFullYear(), mo = month.getMonth();
  document.getElementById('calMonthLabel').textContent = month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  const firstDay = new Date(year, mo, 1);
  const startOffset = firstDay.getDay();
  const daysInMonth = new Date(year, mo + 1, 0).getDate();
  const todayStr = new Date().toISOString().slice(0, 10);

  const eventsByDate = {};
  events.forEach((e) => { (eventsByDate[e.date] ||= []).push(e); });

  let html = WEEKDAYS.map((d) => `<div class="cal-weekday">${d}</div>`).join('');
  for (let i = 0; i < startOffset; i++) html += `<div class="cal-day empty"></div>`;
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(mo + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dayEvents = eventsByDate[dateStr] || [];
    html += `<div class="cal-day ${dateStr === todayStr ? 'today' : ''}">
      <div class="num">${day}</div>
      ${dayEvents.slice(0, 2).map((e) => `<div class="cal-event" title="${escapeHtml(e.title)}">${escapeHtml(e.title)}</div>`).join('')}
      ${dayEvents.length > 2 ? `<div class="cal-event" style="background:transparent;color:var(--ink-soft);">+${dayEvents.length - 2} more</div>` : ''}
    </div>`;
  }
  document.getElementById('calendarGrid').innerHTML = html;
}

document.getElementById('calPrevBtn').addEventListener('click', () => {
  state.calendarMonth.setMonth(state.calendarMonth.getMonth() - 1);
  renderCalendarGrid();
});
document.getElementById('calNextBtn').addEventListener('click', () => {
  state.calendarMonth.setMonth(state.calendarMonth.getMonth() + 1);
  renderCalendarGrid();
});

document.getElementById('exportIcsBtn').addEventListener('click', () => {
  window.open('/api/export/calendar.ics?token=' + encodeURIComponent(state.token), '_blank');
});
document.getElementById('exportCsvBtn').addEventListener('click', () => {
  window.open('/api/export/tasks.csv?token=' + encodeURIComponent(state.token), '_blank');
});

document.getElementById('newEventBtn').addEventListener('click', () => {
  const checks = state.members.length ? state.members : [];
  openModal(`
    <h3>New event</h3>
    <form id="eventForm">
      <label>Title<input type="text" id="evTitle" required /></label>
      <label>Date<input type="date" id="evDate" required /></label>
      <label>Time<input type="time" id="evTime" /></label>
      <label>Location<input type="text" id="evLocation" /></label>
      <label>Description<textarea id="evDesc" rows="2"></textarea></label>
      <label>Repeats
        <select id="evRecurrence">
          <option value="none">Does not repeat</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
        </select>
      </label>
      <label>Invite<div class="checks" id="evInvitees"></div></label>
      <div class="modal-actions">
        <button type="button" class="btn-secondary" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn-primary">Create event</button>
      </div>
    </form>
  `);
  fillMemberChecks('evInvitees', 'evInv');
  document.getElementById('eventForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const inviteeIds = [...document.querySelectorAll('#evInvitees input:checked')].map((i) => i.value);
    try {
      await api('/api/events', {
        method: 'POST',
        body: {
          title: document.getElementById('evTitle').value,
          date: document.getElementById('evDate').value,
          time: document.getElementById('evTime').value,
          location: document.getElementById('evLocation').value,
          description: document.getElementById('evDesc').value,
          recurrence: document.getElementById('evRecurrence').value,
          inviteeIds,
        },
      });
      closeModal(); showToast('Event created and invitees notified.'); loadEvents();
    } catch (err) { showToast(err.message); }
  });
});

function openHideModal(eventId) {
  openModal(`
    <h3>Hide this event from a member</h3>
    <p class="meta">Hidden members will see no trace of it — no listing, no notification.</p>
    <form id="hideForm">
      <label>Member
        <select id="hideMember">${state.members.filter((m) => m.id !== state.user.id).map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}</select>
      </label>
      <div class="modal-actions">
        <button type="button" class="btn-secondary" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn-primary">Hide event</button>
      </div>
    </form>
  `);
  document.getElementById('hideForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const eventIdEl = document.getElementById('hideMember').value;
    try {
      await api(`/api/events/${eventId}/hide`, { method: 'PUT', body: { memberId: eventIdEl } });
      closeModal(); showToast('Event hidden from that member.');
    } catch (err) { showToast(err.message); }
  });
}
window.openHideModal = openHideModal;
window.closeModal = closeModal;

// ================= CHORES =================
async function loadChores() {
  const { chores } = await api('/api/chores');
  const container = document.getElementById('choreList');
  if (!chores.length) { container.innerHTML = '<div class="empty-state">No chores logged yet.</div>'; return; }
  container.innerHTML = chores
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'complete' ? 1 : -1))
    .map((c) => `
      <div class="card">
        <h4>${escapeHtml(c.description)}</h4>
        <div class="meta">Assigned to ${memberName(c.assignedTo)} · ~${c.estimatedMinutes} min${c.dueDate ? ' · due ' + c.dueDate : ''}</div>
        <span class="tag ${c.status === 'complete' ? 'done' : 'pending'}">${c.status === 'complete' ? 'Complete' : 'Pending'}</span>
        <div class="row-actions" style="margin-top:10px;">
          ${c.status !== 'complete' ? `<button class="btn-secondary" onclick="completeChore('${c.id}')">Mark complete</button>` : ''}
          ${c.status !== 'complete' ? `<button class="btn-secondary" onclick="reassignChore('${c.id}')">Reassign</button>` : ''}
        </div>
      </div>
    `).join('');
}

async function completeChore(id) {
  try { await api(`/api/chores/${id}/complete`, { method: 'PUT' }); showToast('Chore marked complete.'); loadChores(); loadSummary(); }
  catch (err) { showToast(err.message); }
}
window.completeChore = completeChore;

function reassignChore(id) {
  openModal(`
    <h3>Reassign chore</h3>
    <form id="reassignForm">
      <label>New assignee
        <select id="reassignTo">${state.members.map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}</select>
      </label>
      <div class="modal-actions">
        <button type="button" class="btn-secondary" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn-primary">Save</button>
      </div>
    </form>
  `);
  document.getElementById('reassignForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api(`/api/chores/${id}/assign`, { method: 'PUT', body: { assignedTo: document.getElementById('reassignTo').value } });
      closeModal(); showToast('Chore reassigned.'); loadChores();
    } catch (err) { showToast(err.message); }
  });
}
window.reassignChore = reassignChore;

document.getElementById('newChoreBtn').addEventListener('click', () => {
  openModal(`
    <h3>New chore</h3>
    <form id="choreForm">
      <label>Description<input type="text" id="choreDesc" required /></label>
      <label>Due date<input type="date" id="choreDue" /></label>
      <label>Estimated minutes<input type="number" id="choreMins" value="15" min="1" /></label>
      <label>Assign to (leave blank for fair-rotation suggestion)
        <select id="choreAssignee">
          <option value="">Auto-suggest (fair rotation)</option>
          ${state.members.map((m) => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')}
        </select>
      </label>
      <div class="modal-actions">
        <button type="button" class="btn-secondary" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn-primary">Create chore</button>
      </div>
    </form>
  `);
  document.getElementById('choreForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/chores', {
        method: 'POST',
        body: {
          description: document.getElementById('choreDesc').value,
          dueDate: document.getElementById('choreDue').value,
          estimatedMinutes: Number(document.getElementById('choreMins').value) || 15,
          assignedTo: document.getElementById('choreAssignee').value || null,
        },
      });
      closeModal(); showToast('Chore created.'); loadChores(); loadSummary();
    } catch (err) { showToast(err.message); }
  });
});

async function loadSummary() {
  const from = document.getElementById('summaryFrom').value;
  const to = document.getElementById('summaryTo').value;
  const q = new URLSearchParams();
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  const { summary } = await api('/api/chores/summary' + (q.toString() ? '?' + q.toString() : ''));
  const max = Math.max(1, ...summary.map((s) => s.completed));
  document.getElementById('summaryList').innerHTML = summary.map((s) => `
    <div class="summary-row-wrap">
      <div class="summary-row"><span>${escapeHtml(s.name)}</span><span>${s.completed}</span></div>
      <div class="bar-bg"><div class="bar-fill" style="width:${(s.completed / max) * 100}%"></div></div>
    </div>
  `).join('');
}
document.getElementById('refreshSummaryBtn').addEventListener('click', loadSummary);

// ================= SHOPPING =================
async function loadShopping() {
  const { items } = await api('/api/shopping');
  const container = document.getElementById('shoppingList');
  if (!items.length) { container.innerHTML = '<div class="empty-state">The shopping list is empty.</div>'; return; }
  container.innerHTML = items
    .sort((a, b) => a.purchased - b.purchased)
    .map((i) => `
      <div class="card">
        <h4>${escapeHtml(i.name)}</h4>
        <div class="meta">${i.preferredStore ? 'Store: ' + escapeHtml(i.preferredStore) : 'No preferred store'} · added by ${memberName(i.addedBy)}</div>
        <span class="tag ${i.purchased ? 'done' : 'pending'}">${i.purchased ? 'Purchased' : 'Outstanding'}</span>
        ${i.mergedGroup ? '<span class="tag">Merged trip</span>' : ''}
        ${!i.purchased ? `<div class="row-actions" style="margin-top:10px;"><button class="btn-secondary" onclick="purchaseItem('${i.id}')">Mark purchased</button></div>` : ''}
      </div>
    `).join('');
}

async function purchaseItem(id) {
  try { await api(`/api/shopping/${id}/purchase`, { method: 'PUT' }); showToast('Marked purchased — household notified, no more duplicate alerts.'); loadShopping(); }
  catch (err) { showToast(err.message); }
}
window.purchaseItem = purchaseItem;

document.getElementById('newItemBtn').addEventListener('click', () => {
  openModal(`
    <h3>Add shopping item</h3>
    <form id="itemForm">
      <label>Item name<input type="text" id="itemName" required /></label>
      <label>Preferred store (optional)<input type="text" id="itemStore" placeholder="e.g. ABC" /></label>
      <div class="modal-actions">
        <button type="button" class="btn-secondary" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn-primary">Add item</button>
      </div>
    </form>
  `);
  document.getElementById('itemForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/shopping', { method: 'POST', body: { name: document.getElementById('itemName').value, preferredStore: document.getElementById('itemStore').value || null } });
      closeModal(); showToast('Item added.'); loadShopping();
    } catch (err) { showToast(err.message); }
  });
});

document.getElementById('mergeBtn').addEventListener('click', async () => {
  const store = document.getElementById('mergeStoreInput').value.trim();
  if (!store) return showToast('Enter a store name first.');
  try {
    const res = await api('/api/shopping/merge', { method: 'POST', body: { store } });
    showToast(res.merged ? `Merged ${res.merged} items for ${store}.` : (res.message || 'Nothing to merge.'));
    loadShopping();
  } catch (err) { showToast(err.message); }
});

// ================= HOLIDAY PLANNER (FR16, FR17) =================
async function loadHoliday() {
  const { preferences } = await api('/api/holiday/preferences');
  const subContainer = document.getElementById('holidaySubmissions');
  subContainer.innerHTML = preferences.length
    ? preferences.map((p) => `
        <div class="holiday-sub-row">
          <strong>${escapeHtml(memberName(p.userId))}</strong>${p.destination ? ' — wants ' + escapeHtml(p.destination) : ''}<br>
          ${p.ranges.map((r) => `${r.start} to ${r.end}`).join(', ')}
        </div>`).join('')
    : '<div class="empty-state">No one has submitted their availability yet.</div>';

  const { totalMembers, bestCount, ranges, fullMatch, destinations } = await api('/api/holiday/overlap');
  const resultEl = document.getElementById('holidayResult');
  if (!ranges.length) {
    resultEl.innerHTML = '<div class="empty-state">Once at least one member submits dates, the best overlap will show here.</div>';
    return;
  }
  resultEl.innerHTML = `
    <div class="result-hero">${bestCount} of ${totalMembers} members available</div>
    <div class="result-sub">${fullMatch ? 'Everyone is free during:' : 'The largest overlapping group is free during:'}</div>
    <ul>${ranges.map((r) => `<li>${r.start} to ${r.end}</li>`).join('')}</ul>
    ${destinations.length ? `<div class="result-sub">Destinations mentioned: ${destinations.map(escapeHtml).join(', ')}</div>` : ''}
  `;
}

document.getElementById('holidayForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/holiday/preferences', {
      method: 'POST',
      body: {
        destination: document.getElementById('holDestination').value,
        ranges: [{ start: document.getElementById('holStart').value, end: document.getElementById('holEnd').value }],
      },
    });
    showToast('Availability submitted.');
    loadHoliday();
  } catch (err) { showToast(err.message); }
});
async function loadMembers() {
  const { members } = await api('/api/household/members');
  state.members = members;
  const container = document.getElementById('memberList');
  container.innerHTML = members.map((m) => `
    <div class="card">
      <h4>${escapeHtml(m.name)} ${m.id === state.user.id ? '(you)' : ''}</h4>
      <div class="meta">${escapeHtml(m.email)}</div>
      <span class="tag">${m.role === 'admin' ? 'Administrator' : 'Member'}</span>
      ${m.id === state.user.id ? `
        <div class="row-actions" style="margin-top:10px;">
          <label style="font-size:12px;"><input type="checkbox" ${m.shareCalendar ? 'checked' : ''} onchange="toggleSharing('${m.id}','shareCalendar',this.checked)"> Share calendar</label>
          <label style="font-size:12px;"><input type="checkbox" ${m.shareLocation ? 'checked' : ''} onchange="toggleSharing('${m.id}','shareLocation',this.checked)"> Share location</label>
        </div>` : ''}
      ${state.user.role === 'admin' && m.id !== state.user.id ? `<div class="row-actions" style="margin-top:10px;"><button class="btn-secondary" onclick="removeMember('${m.id}')">Remove from household</button></div>` : ''}
    </div>
  `).join('');
}

async function toggleSharing(id, field, value) {
  try { await api(`/api/household/members/${id}/sharing`, { method: 'PUT', body: { [field]: value } }); showToast('Preference updated.'); }
  catch (err) { showToast(err.message); }
}
window.toggleSharing = toggleSharing;

async function removeMember(id) {
  if (!confirm('Remove this member from the household?')) return;
  try { await api(`/api/household/members/${id}`, { method: 'DELETE' }); showToast('Member removed.'); loadMembers(); }
  catch (err) { showToast(err.message); }
}
window.removeMember = removeMember;

document.getElementById('newMemberBtn').addEventListener('click', () => {
  openModal(`
    <h3>Add household member</h3>
    <form id="memberForm">
      <label>Name<input type="text" id="mName" required /></label>
      <label>Email<input type="email" id="mEmail" required /></label>
      <label>Temporary password<input type="text" id="mPassword" required minlength="6" value="password123" /></label>
      <div class="modal-actions">
        <button type="button" class="btn-secondary" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn-primary">Add member</button>
      </div>
    </form>
  `);
  document.getElementById('memberForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/household/members', { method: 'POST', body: { name: document.getElementById('mName').value, email: document.getElementById('mEmail').value, password: document.getElementById('mPassword').value } });
      closeModal(); showToast('Member added.'); loadMembers();
    } catch (err) { showToast(err.message); }
  });
});

// ================= NOTIFICATIONS =================
async function pollNotifications() {
  try {
    const { notifications } = await api('/api/notifications');
    const unread = notifications.filter((n) => !n.read);
    const badge = document.getElementById('notifCount');
    if (unread.length) { badge.textContent = unread.length; badge.classList.remove('hidden'); }
    else badge.classList.add('hidden');

    // Fire a real OS-level notification only for items we haven't already seen this session.
    if (notifications.length && notifications[0].id !== state.lastSeenNotifId) {
      const newest = state.lastSeenNotifId
        ? notifications.filter((n) => n.id !== state.lastSeenNotifId).slice(0, notifications.findIndex((n) => n.id === state.lastSeenNotifId))
        : [];
      newest.reverse().forEach((n) => fireDesktopNotification(n.message));
      state.lastSeenNotifId = notifications[0].id;
    }

    document.getElementById('notifList').innerHTML = notifications.length
      ? notifications.slice(0, 20).map((n) => `
          <div class="notif-item" style="${n.read ? 'opacity:.55;' : ''}" onclick="readNotif('${n.id}')">
            ${escapeHtml(n.message)}
            <span class="ts">${new Date(n.timestamp).toLocaleString()}</span>
          </div>`).join('')
      : '<div class="empty-state">No notifications yet.</div>';
  } catch { /* ignore transient poll errors */ }
}
async function readNotif(id) { try { await api(`/api/notifications/${id}/read`, { method: 'PUT' }); pollNotifications(); } catch {} }
window.readNotif = readNotif;

document.getElementById('notifBtn').addEventListener('click', () => {
  document.getElementById('notifDrawer').classList.toggle('hidden');
});

// ================= HELPERS =================
function fillMemberChecks(containerId, namePrefix) {
  document.getElementById(containerId).innerHTML = state.members.map((m) => `
    <label><input type="checkbox" value="${m.id}" ${m.id === state.user.id ? 'checked' : ''}> ${escapeHtml(m.name)}</label>
  `).join('');
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ================= BOOT =================
async function boot() {
  try {
    const { members } = await api('/api/household/members');
    state.members = members;
  } catch { /* handled by 401 redirect already */ }
  loadEvents();
  pollNotifications();
  window._pollHandle = setInterval(pollNotifications, 8000);
}

// Resume session if a token is already stored (page refresh)
(async function init() {
  if (!state.token) return;
  try {
    const { user } = await api('/api/me');
    onAuthed({ token: state.token, user });
  } catch {
    logout();
  }
})();
