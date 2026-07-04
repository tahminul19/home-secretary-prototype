// server.js — The Home Secretary prototype backend.
// Pure Node.js (http, crypto, fs, path, url — all built-in). No npm install required.
// Run with:  node server.js   then open http://localhost:3000

import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import url from 'url';
import { fileURLToPath } from 'url';
import { load, save, genId } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = process.env.PORT || 3000;
const SESSION_TTL_MS = 30 * 60 * 1000; // 30 min inactivity expiry — NFR21

// ---------- password hashing (Node's built-in scrypt; no external crypto lib needed) ----------
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}
function verifyPassword(password, salt, hash) {
  const check = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(check), Buffer.from(hash));
}

// ---------- session helpers ----------
function createSession(db, userId) {
  const token = crypto.randomBytes(24).toString('hex');
  db.sessions = db.sessions.filter((s) => s.userId !== userId); // one active session per user, keeps demo simple
  db.sessions.push({ token, userId, expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}
function getUserFromToken(db, token) {
  const session = db.sessions.find((s) => s.token === token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) return null; // expired — NFR21
  session.expiresAt = Date.now() + SESSION_TTL_MS; // sliding expiry
  return db.users.find((u) => u.id === session.userId) || null;
}

// ---------- notification helper (simulated push — client polls /api/notifications) ----------
function notify(db, userIds, message) {
  const now = new Date().toISOString();
  userIds.forEach((uid) => {
    db.notifications.push({ id: genId('notif'), userId: uid, message, timestamp: now, read: false });
  });
}

// ---------- request body parsing ----------
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); }
    });
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function requireAuth(db, req, res, queryToken) {
  const authHeader = req.headers['authorization'] || '';
  const headerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const token = headerToken || queryToken || null;
  const user = token ? getUserFromToken(db, token) : null;
  if (!user) {
    sendJson(res, 401, { error: 'Not authenticated. Please log in again.' });
    return null;
  }
  return user;
}

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, role: u.role, householdId: u.householdId, shareCalendar: u.shareCalendar, shareLocation: u.shareLocation };
}

// ---------- seed data (the Beecham household) so the app is demoable immediately ----------
function seedIfEmpty() {
  const db = load();
  if (db.users.length > 0) return;

  const householdId = genId('hh');
  db.households.push({ id: householdId, name: 'Beecham Family' });

  const members = [
    { name: 'Mr Beecham', email: 'mr.beecham@example.com', role: 'admin' },
    { name: 'Mrs Beecham', email: 'mrs.beecham@example.com', role: 'member' },
    { name: 'John', email: 'john@example.com', role: 'member' },
    { name: 'Anna', email: 'anna@example.com', role: 'member' },
    { name: 'Thomas', email: 'thomas@example.com', role: 'member' },
    { name: 'Lisa', email: 'lisa@example.com', role: 'member' },
  ];
  members.forEach((m) => {
    const { salt, hash } = hashPassword('password123');
    db.users.push({
      id: genId('user'), name: m.name, email: m.email, salt, hash,
      role: m.role, householdId, shareCalendar: true, shareLocation: true,
    });
  });
  save(db);
  console.log('Seeded demo household "Beecham Family" — 6 members, password for all: password123');
}

// ================= ROUTE HANDLERS =================

async function handleRegister(req, res) {
  const db = load();
  const { name, email, password, householdName } = await readBody(req);
  if (!name || !email || !password) return sendJson(res, 400, { error: 'name, email and password are required.' });
  if (db.users.find((u) => u.email === email)) return sendJson(res, 409, { error: 'An account with that email already exists.' });

  let householdId;
  if (householdName) {
    householdId = genId('hh');
    db.households.push({ id: householdId, name: householdName });
  } else {
    return sendJson(res, 400, { error: 'householdName is required when creating a new household.' });
  }
  const { salt, hash } = hashPassword(password);
  const user = { id: genId('user'), name, email, salt, hash, role: 'admin', householdId, shareCalendar: true, shareLocation: true };
  db.users.push(user);
  save(db);
  const token = createSession(db, user.id);
  save(db);
  sendJson(res, 201, { token, user: publicUser(user) });
}

async function handleLogin(req, res) {
  const db = load();
  const { email, password } = await readBody(req);
  const user = db.users.find((u) => u.email === email);
  if (!user || !verifyPassword(password, user.salt, user.hash)) {
    return sendJson(res, 401, { error: 'Incorrect email or password.' });
  }
  const token = createSession(db, user.id);
  save(db);
  sendJson(res, 200, { token, user: publicUser(user) });
}

function handleMe(db, user, res) {
  sendJson(res, 200, { user: publicUser(user) });
}

// ---- household / member management (FR20, FR21) ----
function handleGetMembers(db, user, res) {
  const members = db.users.filter((u) => u.householdId === user.householdId).map(publicUser);
  sendJson(res, 200, { members });
}

async function handleAddMember(db, user, req, res) {
  if (user.role !== 'admin') return sendJson(res, 403, { error: 'Only the household administrator can add members.' });
  const { name, email, password } = await readBody(req);
  if (!name || !email || !password) return sendJson(res, 400, { error: 'name, email and password are required.' });
  if (db.users.find((u) => u.email === email)) return sendJson(res, 409, { error: 'That email is already registered.' });
  const { salt, hash } = hashPassword(password);
  const newUser = { id: genId('user'), name, email, salt, hash, role: 'member', householdId: user.householdId, shareCalendar: true, shareLocation: true };
  db.users.push(newUser);
  save(db);
  sendJson(res, 201, { member: publicUser(newUser) });
}

function handleRemoveMember(db, user, memberId, res) {
  if (user.role !== 'admin') return sendJson(res, 403, { error: 'Only the household administrator can remove members.' });
  const before = db.users.length;
  db.users = db.users.filter((u) => !(u.id === memberId && u.householdId === user.householdId));
  if (db.users.length === before) return sendJson(res, 404, { error: 'Member not found in this household.' });
  save(db);
  sendJson(res, 200, { removed: memberId });
}

async function handleSharingPrefs(db, user, memberId, req, res) {
  if (memberId !== user.id) return sendJson(res, 403, { error: 'You can only change your own sharing preferences.' }); // NFR21
  const { shareCalendar, shareLocation } = await readBody(req);
  const target = db.users.find((u) => u.id === user.id);
  if (typeof shareCalendar === 'boolean') target.shareCalendar = shareCalendar;
  if (typeof shareLocation === 'boolean') target.shareLocation = shareLocation;
  save(db);
  sendJson(res, 200, { user: publicUser(target) });
}

// ---- events (FR1, FR2, FR3, FR4) ----
function visibleEventsFor(db, user) {
  return db.events
    .filter((e) => e.householdId === user.householdId)
    .map((e) => {
      const myInvite = db.invitations.find((i) => i.eventId === e.id && i.userId === user.id);
      if (!myInvite) return null; // not invited at all
      if (myInvite.visible === false) return null; // FR4 / NFR7: hidden — filtered at the data layer, not just the UI
      return { ...e, myStatus: myInvite.status };
    })
    .filter(Boolean);
}

function handleGetEvents(db, user, res) {
  sendJson(res, 200, { events: visibleEventsFor(db, user) });
}

async function handleCreateEvent(db, user, req, res) {
  const { title, date, time, location, description, inviteeIds, recurrence, hiddenFrom } = await readBody(req);
  if (!title || !date) return sendJson(res, 400, { error: 'title and date are required.' });
  const event = {
    id: genId('evt'), householdId: user.householdId, title, date, time: time || '', location: location || '',
    description: description || '', recurrence: recurrence || 'none', creatorId: user.id, createdAt: new Date().toISOString(),
  };
  db.events.push(event);

  const invitees = Array.isArray(inviteeIds) && inviteeIds.length ? [...new Set([...inviteeIds, user.id])] : db.users.filter((u) => u.householdId === user.householdId).map((u) => u.id);
  const hiddenSet = new Set(hiddenFrom || []);
  const notifyIds = [];
  invitees.forEach((uid) => {
    const visible = !hiddenSet.has(uid);
    db.invitations.push({ id: genId('inv'), eventId: event.id, userId: uid, status: 'pending', visible });
    if (visible && uid !== user.id) notifyIds.push(uid); // excluded members are filtered BEFORE notification fan-out (FR4 + NFR3 sequence)
  });
  notify(db, notifyIds, `New event "${title}" on ${date}${time ? ' ' + time : ''}`);
  save(db);
  sendJson(res, 201, { event });
}

async function handleHideEvent(db, user, eventId, req, res) {
  const event = db.events.find((e) => e.id === eventId);
  if (!event) return sendJson(res, 404, { error: 'Event not found.' });
  if (event.creatorId !== user.id) return sendJson(res, 403, { error: 'Only the event creator can change visibility.' });
  const { memberId } = await readBody(req);
  const invite = db.invitations.find((i) => i.eventId === eventId && i.userId === memberId);
  if (!invite) return sendJson(res, 404, { error: 'That member is not invited to this event.' });
  invite.visible = false;
  save(db);
  sendJson(res, 200, { ok: true });
}

// ---- chores (FR7, FR8, FR9, FR10) ----
function handleGetChores(db, user, res) {
  const chores = db.chores.filter((c) => c.householdId === user.householdId);
  sendJson(res, 200, { chores });
}

async function handleCreateChore(db, user, req, res) {
  const { description, dueDate, estimatedMinutes, assignedTo } = await readBody(req);
  if (!description) return sendJson(res, 400, { error: 'description is required.' });
  let assignee = assignedTo;
  if (!assignee) {
    // FR8 fair-rotation suggestion: simplified round-robin against completed-chore counts
    const members = db.users.filter((u) => u.householdId === user.householdId);
    const counts = members.map((m) => ({
      id: m.id,
      count: db.chores.filter((c) => c.householdId === user.householdId && c.assignedTo === m.id && c.status === 'complete').length,
    }));
    counts.sort((a, b) => a.count - b.count);
    assignee = counts[0]?.id || user.id;
  }
  const chore = {
    id: genId('chore'), householdId: user.householdId, description, dueDate: dueDate || null,
    estimatedMinutes: estimatedMinutes || 15, assignedTo: assignee, status: 'pending', createdAt: new Date().toISOString(), completedAt: null,
  };
  db.chores.push(chore);
  notify(db, [assignee].filter((id) => id !== user.id), `New chore assigned: "${description}"`);
  save(db);
  sendJson(res, 201, { chore });
}

async function handleAssignChore(db, user, choreId, req, res) {
  const chore = db.chores.find((c) => c.id === choreId && c.householdId === user.householdId);
  if (!chore) return sendJson(res, 404, { error: 'Chore not found.' });
  const { assignedTo } = await readBody(req);
  chore.assignedTo = assignedTo;
  save(db);
  sendJson(res, 200, { chore });
}

function handleCompleteChore(db, user, choreId, res) {
  const chore = db.chores.find((c) => c.id === choreId && c.householdId === user.householdId);
  if (!chore) return sendJson(res, 404, { error: 'Chore not found.' });
  chore.status = 'complete';
  chore.completedAt = new Date().toISOString();
  save(db);
  sendJson(res, 200, { chore });
}

function handleChoreSummary(db, user, query, res) {
  const from = query.from ? new Date(query.from) : null;
  const to = query.to ? new Date(query.to) : null;
  const chores = db.chores.filter((c) => {
    if (c.householdId !== user.householdId || c.status !== 'complete') return false;
    if (!c.completedAt) return false;
    const d = new Date(c.completedAt);
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  });
  const members = db.users.filter((u) => u.householdId === user.householdId);
  const summary = members.map((m) => ({
    userId: m.id, name: m.name, completed: chores.filter((c) => c.assignedTo === m.id).length,
  }));
  sendJson(res, 200, { summary });
}

// ---- shopping list (FR11, FR12, FR13) ----
function handleGetShopping(db, user, res) {
  const items = db.shoppingItems.filter((i) => i.householdId === user.householdId);
  sendJson(res, 200, { items });
}

async function handleAddShoppingItem(db, user, req, res) {
  const { name, preferredStore } = await readBody(req);
  if (!name) return sendJson(res, 400, { error: 'name is required.' });
  const item = {
    id: genId('item'), householdId: user.householdId, name, preferredStore: preferredStore || null,
    purchased: false, purchasedBy: null, addedBy: user.id, addedAt: new Date().toISOString(), mergedGroup: null,
  };
  db.shoppingItems.push(item);
  save(db);
  sendJson(res, 201, { item });
}

function handlePurchaseItem(db, user, itemId, res) {
  const item = db.shoppingItems.find((i) => i.id === itemId && i.householdId === user.householdId);
  if (!item) return sendJson(res, 404, { error: 'Item not found.' });
  if (item.purchased) return sendJson(res, 200, { item }); // already handled — stops duplicate-purchase alerts, FR13
  item.purchased = true;
  item.purchasedBy = user.id;
  item.purchasedAt = new Date().toISOString();
  const others = db.users.filter((u) => u.householdId === user.householdId && u.id !== user.id).map((u) => u.id);
  notify(db, others, `"${item.name}" was just bought by ${user.name} — no need to buy it again.`);
  save(db);
  sendJson(res, 200, { item });
}

async function handleMergeShopping(db, user, req, res) {
  const { store } = await readBody(req);
  if (!store) return sendJson(res, 400, { error: 'store is required.' });
  const today = new Date().toISOString().slice(0, 10);
  const candidates = db.shoppingItems.filter((i) =>
    i.householdId === user.householdId && !i.purchased && i.preferredStore === store &&
    i.addedAt.slice(0, 10) === today && !i.mergedGroup);
  if (candidates.length < 2) return sendJson(res, 200, { merged: 0, message: 'Nothing to merge yet for that store today.' });
  const groupId = genId('trip');
  const affectedUsers = new Set();
  candidates.forEach((i) => { i.mergedGroup = groupId; affectedUsers.add(i.addedBy); });
  notify(db, [...affectedUsers], `Your shopping list for ${store} was merged with another member's list.`);
  save(db);
  sendJson(res, 200, { merged: candidates.length, groupId });
}

// ---- notifications (FR18 — simulated push via polling) ----
function handleGetNotifications(db, user, res) {
  const mine = db.notifications.filter((n) => n.userId === user.id).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  sendJson(res, 200, { notifications: mine });
}

function handleReadNotification(db, user, notifId, res) {
  const n = db.notifications.find((x) => x.id === notifId && x.userId === user.id);
  if (!n) return sendJson(res, 404, { error: 'Notification not found.' });
  n.read = true;
  save(db);
  sendJson(res, 200, { ok: true });
}

// ---- holiday planning (FR16, FR17) ----
function handleGetHolidayPrefs(db, user, res) {
  if (!db.holidayPrefs) db.holidayPrefs = [];
  const prefs = db.holidayPrefs.filter((p) => p.householdId === user.householdId);
  sendJson(res, 200, { preferences: prefs });
}

async function handleSubmitHolidayPref(db, user, req, res) {
  if (!db.holidayPrefs) db.holidayPrefs = [];
  const { destination, ranges } = await readBody(req);
  if (!Array.isArray(ranges) || ranges.length === 0) return sendJson(res, 400, { error: 'At least one available date range is required.' });
  for (const r of ranges) {
    if (!r.start || !r.end || new Date(r.start) > new Date(r.end)) return sendJson(res, 400, { error: 'Each date range needs a valid start and end.' });
  }
  db.holidayPrefs = db.holidayPrefs.filter((p) => !(p.householdId === user.householdId && p.userId === user.id));
  const pref = { id: genId('hol'), householdId: user.householdId, userId: user.id, destination: destination || '', ranges, submittedAt: new Date().toISOString() };
  db.holidayPrefs.push(pref);
  save(db);
  sendJson(res, 201, { preference: pref });
}

// Finds the date range(s) with the largest number of members available (FR17: full match if possible,
// otherwise the largest overlapping subset), by sweeping day-by-day across every submitted range.
function handleHolidayOverlap(db, user, res) {
  if (!db.holidayPrefs) db.holidayPrefs = [];
  const prefs = db.holidayPrefs.filter((p) => p.householdId === user.householdId);
  const totalMembers = db.users.filter((u) => u.householdId === user.householdId).length;

  if (prefs.length === 0) return sendJson(res, 200, { totalMembers, bestCount: 0, ranges: [] });

  // Build a day -> Set(userId) availability map across the whole span
  const dayMap = new Map(); // 'YYYY-MM-DD' -> Set of userIds
  prefs.forEach((p) => {
    p.ranges.forEach((r) => {
      let d = new Date(r.start);
      const end = new Date(r.end);
      while (d <= end) {
        const key = d.toISOString().slice(0, 10);
        if (!dayMap.has(key)) dayMap.set(key, new Set());
        dayMap.get(key).add(p.userId);
        d.setDate(d.getDate() + 1);
      }
    });
  });

  const sortedDays = [...dayMap.keys()].sort();
  const bestCount = Math.max(...sortedDays.map((d) => dayMap.get(d).size));

  // Group consecutive days that hit bestCount into contiguous ranges
  const ranges = [];
  let current = null;
  sortedDays.forEach((day) => {
    const hits = dayMap.get(day).size === bestCount;
    if (hits) {
      if (current && isNextDay(current.end, day)) current.end = day;
      else { current = { start: day, end: day }; ranges.push(current); }
    } else {
      current = null;
    }
  });

  const destinations = [...new Set(prefs.filter((p) => p.destination).map((p) => p.destination))];
  sendJson(res, 200, { totalMembers, bestCount, ranges, fullMatch: bestCount === totalMembers, destinations });
}
function isNextDay(dateStr, nextStr) {
  const d = new Date(dateStr); d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10) === nextStr;
}

// ---- exports (NFR13: portability) ----
function icsEscape(str) { return String(str || '').replace(/[\\,;]/g, (c) => '\\' + c); }

function handleExportIcs(db, user, res) {
  const events = visibleEventsFor(db, user);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//The Home Secretary//Prototype//EN'];
  events.forEach((e) => {
    const dt = (e.date || '').replace(/-/g, '');
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${e.id}@homesecretary`);
    lines.push(`DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').split('.')[0]}Z`);
    lines.push(`DTSTART;VALUE=DATE:${dt}`);
    lines.push(`SUMMARY:${icsEscape(e.title)}`);
    if (e.location) lines.push(`LOCATION:${icsEscape(e.location)}`);
    if (e.description) lines.push(`DESCRIPTION:${icsEscape(e.description)}`);
    lines.push('END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  const body = lines.join('\r\n');
  res.writeHead(200, {
    'Content-Type': 'text/calendar; charset=utf-8',
    'Content-Disposition': 'attachment; filename="my-calendar.ics"',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function handleExportChoresCsv(db, user, res) {
  const chores = db.chores.filter((c) => c.householdId === user.householdId);
  const rows = [['Description', 'Assigned To', 'Due Date', 'Estimated Minutes', 'Status', 'Completed At']];
  chores.forEach((c) => {
    rows.push([c.description, memberNameLookup(db, c.assignedTo), c.dueDate || '', c.estimatedMinutes, c.status, c.completedAt || '']);
  });
  const csv = rows.map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="my-tasks.csv"',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(csv);
}
function memberNameLookup(db, id) { const u = db.users.find((x) => x.id === id); return u ? u.name : ''; }

// ================= STATIC FILE SERVING =================
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };

function serveStatic(req, res) {
  let filePath = req.url === '/' ? '/index.html' : req.url;
  filePath = path.join(PUBLIC_DIR, filePath.split('?')[0]);
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

// ================= ROUTER =================
const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    });
    return res.end();
  }

  if (!pathname.startsWith('/api/')) return serveStatic(req, res);

  const db = load();

  try {
    if (pathname === '/api/register' && req.method === 'POST') return await handleRegister(req, res);
    if (pathname === '/api/login' && req.method === 'POST') return await handleLogin(req, res);

    // everything below requires auth
    const user = requireAuth(db, req, res, parsed.query.token);
    if (!user) return;

    if (pathname === '/api/me' && req.method === 'GET') return handleMe(db, user, res);

    if (pathname === '/api/household/members' && req.method === 'GET') return handleGetMembers(db, user, res);
    if (pathname === '/api/household/members' && req.method === 'POST') return await handleAddMember(db, user, req, res);
    let m;
    if ((m = pathname.match(/^\/api\/household\/members\/([^/]+)$/)) && req.method === 'DELETE')
      return handleRemoveMember(db, user, m[1], res);
    if ((m = pathname.match(/^\/api\/household\/members\/([^/]+)\/sharing$/)) && req.method === 'PUT')
      return await handleSharingPrefs(db, user, m[1], req, res);

    if (pathname === '/api/events' && req.method === 'GET') return handleGetEvents(db, user, res);
    if (pathname === '/api/events' && req.method === 'POST') return await handleCreateEvent(db, user, req, res);
    if ((m = pathname.match(/^\/api\/events\/([^/]+)\/hide$/)) && req.method === 'PUT')
      return await handleHideEvent(db, user, m[1], req, res);

    if (pathname === '/api/chores' && req.method === 'GET') return handleGetChores(db, user, res);
    if (pathname === '/api/chores' && req.method === 'POST') return await handleCreateChore(db, user, req, res);
    if (pathname === '/api/chores/summary' && req.method === 'GET') return handleChoreSummary(db, user, parsed.query, res);
    if ((m = pathname.match(/^\/api\/chores\/([^/]+)\/assign$/)) && req.method === 'PUT')
      return await handleAssignChore(db, user, m[1], req, res);
    if ((m = pathname.match(/^\/api\/chores\/([^/]+)\/complete$/)) && req.method === 'PUT')
      return handleCompleteChore(db, user, m[1], res);

    if (pathname === '/api/shopping' && req.method === 'GET') return handleGetShopping(db, user, res);
    if (pathname === '/api/shopping' && req.method === 'POST') return await handleAddShoppingItem(db, user, req, res);
    if (pathname === '/api/shopping/merge' && req.method === 'POST') return await handleMergeShopping(db, user, req, res);
    if ((m = pathname.match(/^\/api\/shopping\/([^/]+)\/purchase$/)) && req.method === 'PUT')
      return handlePurchaseItem(db, user, m[1], res);

    if (pathname === '/api/notifications' && req.method === 'GET') return handleGetNotifications(db, user, res);
    if ((m = pathname.match(/^\/api\/notifications\/([^/]+)\/read$/)) && req.method === 'PUT')
      return handleReadNotification(db, user, m[1], res);

    if (pathname === '/api/holiday/preferences' && req.method === 'GET') return handleGetHolidayPrefs(db, user, res);
    if (pathname === '/api/holiday/preferences' && req.method === 'POST') return await handleSubmitHolidayPref(db, user, req, res);
    if (pathname === '/api/holiday/overlap' && req.method === 'GET') return handleHolidayOverlap(db, user, res);

    if (pathname === '/api/export/calendar.ics' && req.method === 'GET') return handleExportIcs(db, user, res);
    if (pathname === '/api/export/tasks.csv' && req.method === 'GET') return handleExportChoresCsv(db, user, res);

    sendJson(res, 404, { error: 'No such API route.' });
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: 'Internal server error.' });
  }
});

seedIfEmpty();
if (process.env.HS_NO_LISTEN !== '1') {
  server.listen(PORT, () => {
    console.log(`The Home Secretary prototype running at http://localhost:${PORT}`);
    console.log('Demo login: mrs.beecham@example.com / password123 (or any *.@example.com address above)');
  });
}

export { server };
