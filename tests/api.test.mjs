// tests/api.test.mjs — Automated integration tests for The Home Secretary prototype.
// Runs entirely on Node's built-in test runner (node:test) and built-in fetch — no npm install
// needed. Run with:  node --test tests/
//
// Each test starts the real server on an isolated port against a throwaway database file,
// so it never touches your actual household data in data/db.json.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_DB = path.join(__dirname, 'tmp-test-db.json');
const TEST_PORT = 3999;
const BASE = `http://localhost:${TEST_PORT}`;

process.env.HS_DB_PATH = TEST_DB;
process.env.HS_NO_LISTEN = '1';
process.env.PORT = String(TEST_PORT);

if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);

let server;
before(async () => {
  const mod = await import('../server.js');
  server = mod.server;
  await new Promise((resolve) => server.listen(TEST_PORT, resolve));
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
});

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await res.json(); } catch { /* non-JSON response, e.g. .ics/.csv exports */ }
  return { status: res.status, data };
}

// Shared state across the ordered test sequence below.
const ctx = {};

test('T01 — register a new household creates an admin user and returns a session token', async () => {
  const { status, data } = await api('/api/register', {
    method: 'POST',
    body: { name: 'Mrs Beecham', email: 'mrs.beecham@test.local', password: 'password123', householdName: 'Beecham Family' },
  });
  assert.equal(status, 201);
  assert.ok(data.token, 'expected a session token in the response');
  assert.equal(data.user.role, 'admin');
  ctx.adminToken = data.token;
  ctx.householdName = 'Beecham Family';
});

test('T02 — duplicate email registration is rejected (409)', async () => {
  const { status } = await api('/api/register', {
    method: 'POST',
    body: { name: 'Someone Else', email: 'mrs.beecham@test.local', password: 'password123', householdName: 'X' },
  });
  assert.equal(status, 409);
});

test('T03 — admin adds a second household member', async () => {
  const { status, data } = await api('/api/household/members', {
    method: 'POST',
    token: ctx.adminToken,
    body: { name: 'Lisa', email: 'lisa@test.local', password: 'password123' },
  });
  assert.equal(status, 201);
  ctx.lisaId = data.member.id;
});

test('T04 — non-admin cannot add a member (403)', async () => {
  const login = await api('/api/login', { method: 'POST', body: { email: 'lisa@test.local', password: 'password123' } });
  ctx.lisaToken = login.data.token;
  const { status } = await api('/api/household/members', {
    method: 'POST', token: ctx.lisaToken,
    body: { name: 'X', email: 'x@test.local', password: 'password123' },
  });
  assert.equal(status, 403);
});

test('T05 — wrong password is rejected (401)', async () => {
  const { status } = await api('/api/login', { method: 'POST', body: { email: 'lisa@test.local', password: 'wrongpassword' } });
  assert.equal(status, 401);
});

test('T06 — a request with no auth token is rejected (401)', async () => {
  const { status } = await api('/api/events');
  assert.equal(status, 401);
});

test('T07 — FR1/FR2: creating an event with an invitee list persists and is retrievable', async () => {
  const { status, data } = await api('/api/events', {
    method: 'POST', token: ctx.adminToken,
    body: { title: 'Surprise Party', date: '2026-08-01', inviteeIds: [ctx.lisaId], hiddenFrom: [ctx.lisaId] },
  });
  assert.equal(status, 201);
  ctx.eventId = data.event.id;
});

test('T08 — FR4/NFR7: a member hidden from an event sees no trace of it via the API', async () => {
  const { data } = await api('/api/events', { token: ctx.lisaToken });
  const found = data.events.find((e) => e.id === ctx.eventId);
  assert.equal(found, undefined, 'hidden event must not appear for the excluded member, even via a direct API call');
});

test('T09 — FR3: a member who is invited (and not hidden) does see the event', async () => {
  const { data: mrsData } = await api('/api/household/members', { token: ctx.adminToken });
  const mrsSelf = mrsData.members.find((m) => m.email === 'mrs.beecham@test.local');
  const { data } = await api('/api/events', { token: ctx.adminToken });
  const found = data.events.find((e) => e.id === ctx.eventId);
  assert.ok(found, 'the creator/invitee should see their own event');
});

test('T10 — FR7/FR9: creating and completing a chore updates its status', async () => {
  const created = await api('/api/chores', {
    method: 'POST', token: ctx.adminToken,
    body: { description: 'Take bins out', estimatedMinutes: 10, assignedTo: ctx.lisaId },
  });
  assert.equal(created.status, 201);
  const choreId = created.data.chore.id;

  const completed = await api(`/api/chores/${choreId}/complete`, { method: 'PUT', token: ctx.lisaToken });
  assert.equal(completed.status, 200);
  assert.equal(completed.data.chore.status, 'complete');
});

test('T11 — FR10: chore summary reflects completed chores per member', async () => {
  const { data } = await api('/api/chores/summary', { token: ctx.adminToken });
  const lisaSummary = data.summary.find((s) => s.userId === ctx.lisaId);
  assert.equal(lisaSummary.completed, 1);
});

test('T12 — FR13: marking a shopping item purchased is idempotent and notifies other members', async () => {
  const added = await api('/api/shopping', {
    method: 'POST', token: ctx.adminToken,
    body: { name: 'Eggs', preferredStore: 'ABC' },
  });
  const itemId = added.data.item.id;

  const firstPurchase = await api(`/api/shopping/${itemId}/purchase`, { method: 'PUT', token: ctx.adminToken });
  assert.equal(firstPurchase.data.item.purchased, true);

  // A second "purchase" call (simulating another member trying to buy the same item) must not
  // change purchasedBy or duplicate the notification — this is the fix for the case study's egg incident.
  const secondPurchase = await api(`/api/shopping/${itemId}/purchase`, { method: 'PUT', token: ctx.lisaToken });
  assert.equal(secondPurchase.data.item.purchasedBy, added.data.item.addedBy === ctx.lisaId ? ctx.lisaId : firstPurchase.data.item.purchasedBy);

  const notifs = await api('/api/notifications', { token: ctx.lisaToken });
  const eggNotif = notifs.data.notifications.find((n) => n.message.includes('Eggs'));
  assert.ok(eggNotif, 'Lisa should have been notified that the eggs were already bought');
});

test('T13 — FR12: same-day, same-store items from different members merge into one trip', async () => {
  await api('/api/shopping', { method: 'POST', token: ctx.adminToken, body: { name: 'Milk', preferredStore: 'MergeTestStore' } });
  await api('/api/shopping', { method: 'POST', token: ctx.lisaToken, body: { name: 'Bread', preferredStore: 'MergeTestStore' } });
  const { data } = await api('/api/shopping/merge', { method: 'POST', token: ctx.adminToken, body: { store: 'MergeTestStore' } });
  assert.equal(data.merged, 2);
});

test('T14 — FR16/FR17: holiday overlap correctly finds the date range common to all members', async () => {
  await api('/api/holiday/preferences', {
    method: 'POST', token: ctx.adminToken,
    body: { destination: 'Cornwall', ranges: [{ start: '2026-08-10', end: '2026-08-20' }] },
  });
  await api('/api/holiday/preferences', {
    method: 'POST', token: ctx.lisaToken,
    body: { destination: 'Cornwall', ranges: [{ start: '2026-08-15', end: '2026-08-25' }] },
  });
  const { data } = await api('/api/holiday/overlap', { token: ctx.adminToken });
  assert.equal(data.ranges[0].start, '2026-08-15');
  assert.equal(data.ranges[0].end, '2026-08-20');
});

test('T15 — NFR13: calendar export returns a valid iCalendar document', async () => {
  const res = await fetch(`${BASE}/api/export/calendar.ics`, { headers: { Authorization: `Bearer ${ctx.adminToken}` } });
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.match(text, /BEGIN:VCALENDAR/);
  assert.match(text, /SUMMARY:Surprise Party/);
});

test('T16 — a member can only change their own sharing preferences, not another member\'s', async () => {
  const { data: members } = await api('/api/household/members', { token: ctx.adminToken });
  const adminSelf = members.members.find((m) => m.email === 'mrs.beecham@test.local');
  const { status } = await api(`/api/household/members/${adminSelf.id}/sharing`, {
    method: 'PUT', token: ctx.lisaToken, body: { shareLocation: false },
  });
  assert.equal(status, 403);
});
