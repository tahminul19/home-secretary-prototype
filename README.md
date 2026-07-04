# The Home Secretary — Prototype

A working prototype for the Beecham household's shared calendar, chores, shopping list and
holiday-planning app, built for Coursework 2, Component 1. Implements the Must Have tier of the
Coursework 1 MoSCoW table, plus several Should Have items, as justified in Section 5 of the
project report.

## Requirements

- **Node.js 18 or later** (check with `node -v`). Nothing else — no MongoDB install, no `npm install`
  needed to run it locally. The whole backend uses only Node's built-in modules.

## How to run it locally

1. Unzip/clone this folder.
2. Open a terminal in this folder.
3. Run:
   ```
   node server.js
   ```
4. Open your browser to **http://localhost:3000**

That's it. The app seeds a demo household automatically the first time it runs.

## Demo login

A demo household ("Beecham Family") is created automatically on first run, with six accounts:

| Email | Password | Role |
|---|---|---|
| mr.beecham@example.com | password123 | Administrator |
| mrs.beecham@example.com | password123 | Member |
| john@example.com | password123 | Member |
| anna@example.com | password123 | Member |
| thomas@example.com | password123 | Member |
| lisa@example.com | password123 | Member |

You can also register a brand-new household from the "Start a household" tab on the login screen.

## Resetting the demo data

Delete `data/db.json` and restart the server (`node server.js`). It will re-seed the Beecham
household from scratch. Do this before recording your demonstration video so the data is clean.

## Running the automated test suite

A real, automated integration test suite is included, using Node's built-in test runner —
no extra installs needed:

```
node --test tests/
```

This runs 16 automated tests covering registration, login/permission boundaries, event
visibility (including the FR4 hidden-event privacy rule), chore assignment and completion,
the shopping-list duplicate-purchase fix, list merging, holiday date-overlap, and calendar
export — each traced to a Coursework 1 requirement ID in the test names. It uses a throwaway
test database, so it never touches your real `data/db.json`.

## What's implemented (traced to Coursework 1 requirement IDs)

| Area | Requirements | Notes |
|---|---|---|
| Accounts & household management | FR20, FR21, NFR21 | Admin adds/removes members; each member controls their own calendar/location sharing prefs; sessions expire after 30 minutes idle |
| Events & calendar | FR1, FR2, FR3, FR4 | Create, invite, a real visual month-grid calendar plus list view, and server-side hidden events (NFR7 — filtering happens in the API layer, not just the UI) |
| Chores | FR7, FR8, FR9, FR10 | Create, fair-rotation auto-assign suggestion, manual reassignment, completion, date-filterable summary |
| Shopping list | FR11, FR12, FR13 | Add items, mark purchased (stops duplicate-purchase alerts — the egg scenario), same-day/same-store merge |
| Holiday planning | FR16, FR17 | Members submit available date ranges and a destination preference; the system computes the date range with the largest number of members free, or a full match if one exists |
| Notifications | FR18 | Simulated push via short-interval polling, **plus real desktop notifications** through the browser's Notification API |
| Data portability | NFR13 | Export your visible calendar as a standard `.ics` file, and your household's chores as `.csv` |
| Offline resilience | NFR5 (partial) | A registered service worker caches the app shell so the interface still loads offline; API data still requires a live connection |

Not implemented in this prototype (left in the backlog per the MoSCoW ranking from Coursework 1):
FR14, FR15 (GPS proximity alerts), FR19 (car-paired reminders) — these depend on live device
hardware or third-party vehicle API access not available to a solo developer in this timeframe.

## Accessibility (NFR12)

- Visible keyboard focus outlines on every interactive element
- A "skip to main content" link for keyboard/screen-reader users
- All form fields have associated `<label>` elements
- The modal dialog is reachable and closable via keyboard (Escape key), and moves focus to
  its first field on open
- Toast confirmations are announced to screen readers via `aria-live`

## Architecture notes

- **Backend:** pure Node.js `http` server (no Express) — zero dependencies to install.
- **Persistence:** a JSON file (`data/db.json`) acting as a document store. The document shape
  mirrors a MongoDB collection closely enough that swapping `db.js` for a Mongoose-backed module
  is a drop-in change for a production deployment, without touching any route handler in
  `server.js`.
- **Auth:** salted password hashing using Node's built-in `crypto.scrypt`, and bearer-token
  sessions with a sliding 30-minute expiry.
- **Frontend:** a single-page vanilla JS app styled as a household noticeboard, including a real
  month-view calendar grid, a registered service worker for offline app-shell caching, and
  browser desktop notifications.
- **Testing:** an automated integration suite using Node's built-in test runner (`node:test`).

---

## Deploying a live public link (recommended for your submission)

This gets you a real web address (e.g. `https://home-secretary.onrender.com`) that your
assessor can open directly — no downloads, no terminal. It uses **Render** (a free hosting
service) and **GitHub** (to store your code so Render can find it). Both are free and only need
an email address to sign up. Follow these steps in order.

### Step 1 — Put your code on GitHub

1. Go to **https://github.com** and sign up for a free account (if you don't have one).
2. Once logged in, click the **+** icon (top right) → **New repository**.
3. Name it something like `home-secretary-prototype`. Leave it **Public**. Click **Create repository**.
4. On the next page, click **uploading an existing file** (a link in the instructions).
5. Open your `prototype` folder in File Explorer/Finder, select **all the files and folders
   inside it** (not the `prototype` folder itself — its *contents*: `server.js`, `db.js`,
   `package.json`, `README.md`, the `public` folder, the `tests` folder, and the `data` folder),
   and **drag them all into the GitHub upload page** in your browser.
6. Scroll down, add a short message like "Initial prototype", and click **Commit changes**.

### Step 2 — Connect Render to your GitHub repo

1. Go to **https://render.com** and sign up for a free account — choose "Sign up with GitHub"
   to link the two automatically.
2. On the Render dashboard, click **New +** → **Web Service**.
3. Select the `home-secretary-prototype` repository you just created.
4. Fill in the settings:
   - **Name:** anything you like, e.g. `home-secretary` (this becomes part of your URL)
   - **Region:** whichever is closest to you
   - **Branch:** `main`
   - **Runtime:** Node
   - **Build Command:** leave blank (nothing to install)
   - **Start Command:** `node server.js`
   - **Instance Type:** Free
5. Click **Create Web Service**.

Render will now build and start your app automatically — this takes a minute or two. When it
says "Live" at the top, click the URL shown (something like
`https://home-secretary.onrender.com`) — that is your public link. Put this link in your
project report and give it to your assessor.

### Notes on the free tier

- The free Render tier "sleeps" the app after periods of inactivity, so the very first visit
  after a while might take 20-30 seconds to wake up — this is normal, just wait for it to load.
- The demo household re-seeds automatically the first time the app starts, exactly like running
  it locally.
- If you push new changes to GitHub later, Render automatically redeploys them.

