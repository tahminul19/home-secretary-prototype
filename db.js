// db.js — lightweight JSON-file persistence layer.
// Stands in for MongoDB in this prototype: the document shape (plain JS objects
// keyed by collection, each with a string `id`) mirrors a Mongo collection closely
// enough that swapping this module for a Mongoose-backed one is a drop-in change
// later, without touching any route handler in server.js.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.HS_DB_PATH || path.join(__dirname, 'data', 'db.json');

const EMPTY = {
  users: [],
  households: [],
  events: [],
  invitations: [],
  chores: [],
  shoppingItems: [],
  notifications: [],
  holidayPrefs: [],
  sessions: [], // { token, userId, expiresAt }
};

function load() {
  if (!fs.existsSync(DB_PATH)) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    fs.writeFileSync(DB_PATH, JSON.stringify(EMPTY, null, 2));
  }
  const raw = fs.readFileSync(DB_PATH, 'utf-8');
  try {
    return JSON.parse(raw);
  } catch {
    return JSON.parse(JSON.stringify(EMPTY));
  }
}

function save(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

// Simple auto-incrementing-ish id generator (timestamp + random suffix)
function genId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export { load, save, genId };
