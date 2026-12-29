# RailMates

> **Your Journey Doesn't End at the Station.**  
> A student startup web app that connects train passengers arriving at the same railway station and heading the same way, so they can form a small group, meet up, arrange their own auto/taxi, and mutually split the actual fare.

**Important:** RailMates does **not** book vehicles, assign drivers, process ride payments, or invent fares. Passengers arrange transportation independently.

Initially supported stations (extensible in `js/stations.js` and `public.stations`):
- **Ahmedabad Junction (`ADI`)**
- **Sabarmati Junction (`SBI`)**
- **Vadodara Junction (`BRC`)**

---

## Current Status / Pending Blocker

- **Database schema not executed yet:** Read-only verification against the configured Supabase project returned `PGRST205: Could not find the table 'public.stations' in the schema cache`.
- **Action needed:** Paste and run [`supabase/schema.sql`](supabase/schema.sql) once in your Supabase **SQL Editor**, then run the **Two-Account Final Test Checklist** below.
- **Note on `index.html`:** Keep the production `index.html` (which links `css/app.css`, `favicon.svg`, and `js/pages/main.js`) rather than the original uploaded frontend-only demo copy.

---

## Folder Structure

```text
├── index.html          # Landing page (preserves your uploaded design)
├── signup.html         # Real Supabase signup with password checklist
├── login.html          # Real Supabase login with show/hide password
├── dashboard.html      # Protected: "Where are you right now?" (2 cards only)
├── journey.html        # Protected: 4-step journey creation & editing
├── results.html        # Protected: Real matching groups + create group form
├── group.html          # Protected: Group details, join/leave/delete, private chat
├── css/
│   ├── style.css       # Your uploaded design system & shared styles
│   └── app.css         # Extra component styles reusing your CSS variables
├── js/
│   ├── config.js       # ⭐ Paste your Supabase Project URL & anon key here
│   ├── stations.js     # ADI, SBI, BRC data & preset meeting points
│   ├── supabaseClient.js # Supabase v2 initializer & friendly error messages
│   ├── auth.js         # Signup, login, logout, session, route protection
│   ├── api.js          # Database CRUD, atomic RPCs & destination search
│   ├── matching.js     # Pure matching rules (station, time, destination, seats)
│   ├── validation.js   # Shared client-side form checks mirroring SQL rules
│   ├── ui.js           # Safe escaping (XSS), navbar, errors, loaders, formatters
│   └── pages/          # Page controllers (main, signup, login, dashboard, journey, results, group)
├── supabase/
│   └── schema.sql      # ⭐ Tables, constraints, triggers, RLS policies & atomic RPCs
└── tests/
    └── matching-and-validation.test.mjs # Unit tests for business rules & validation
```

---

## How to Connect Supabase (Beginner-Friendly Guide)

### Step 1: Create a free Supabase project
1. Go to [https://supabase.com](https://supabase.com) and sign in.
2. Click **New project**, pick a name (like `railmates`), choose a strong database password (save it somewhere safe), and pick the **Mumbai (ap-south-1)** region if available.
3. Wait about 1–2 minutes for the project to finish provisioning.

### Step 2: Run the database schema & security policies
1. In your Supabase dashboard, click **SQL Editor** in the left sidebar.
2. Click **New query**.
3. Open [`supabase/schema.sql`](supabase/schema.sql) in this project, copy **all** of it, paste it into the SQL Editor, and click **Run**.
4. You should see a green **Success** message. This creates:
   - `stations` (seeded with **only** `ADI`, `SBI`, `BRC`)
   - `profiles` (auto-populated when users sign up)
   - `journeys` (stores `destination_name`, `destination_lat`, `destination_lng`)
   - `groups` (configurable `max_capacity`, default `4`)
   - `group_members` (unique `(group_id, user_id)` + capacity trigger)
   - `group_messages` (private member-only coordination chat)
   - **Row Level Security (RLS)** policies on every table (`is_group_member(uuid)` uses `auth.uid()` internally—no user can probe other users' memberships)
   - **Atomic RPC functions:** `create_group_atomic`, `update_group_details_atomic` (creator-only safe edits), `join_group_atomic`, `leave_group_atomic`, `delete_group_atomic`, `search_matching_groups`, `get_group_overview`, `get_group_messages_with_names`, and `get_user_active_groups`

### Step 3: Check Authentication settings
1. In Supabase, go to **Authentication → Providers → Email**.
2. Make sure **Email** is enabled.
3. **Optional for easier local testing:** If you want new accounts to log in immediately without clicking an email confirmation link during development, toggle **Confirm email** OFF (remember to turn it back ON for production!).
4. Under **Authentication → URL Configuration**, set **Site URL** to your local server URL (e.g. `http://localhost:8080`) and add it to **Redirect URLs**.

### Step 4: Verify your Project URL & public key in `js/config.js`
1. In Supabase, go to **Project Settings → API Keys**.
2. Copy:
   - **Project URL** (looks like `https://abcdefghijklm.supabase.co`)
   - **Publishable key** (`sb_publishable_...`) or **anon / public** key (both work with `@supabase/supabase-js@2.121.0`!)
   - ⚠️ **Never** paste a `service_role` or `sb_secret_...` key into frontend files!
3. Make sure [`js/config.js`](js/config.js) holds your Project URL and public key, then refresh the app.

---

## How to Run Locally

Because the app uses standard ES modules (`<script type="module">`), open it through a local HTTP server instead of double-clicking `index.html`:

```bash
# Option A: Python (built-in)
python3 -m http.server 8080

# Option B: Node.js
npx serve -l 8080 .
```

Then visit `http://localhost:8080`.

To run the automated unit tests for validation and matching rules:

```bash
node --test tests/matching-and-validation.test.mjs
```

---

## How Security Works (Simple Explanation)

- **No fake localStorage auth:** Sessions are managed by Supabase Auth with signed JWT tokens. Passwords are hashed by Supabase and never visible to your app.
- **Strict profile privacy:** `profiles` RLS only allows a user to read their own row and update **only `full_name`** (column-level grant—cannot alter `id`, `email`, or `created_at`). Other passengers never see your email address.
- **Own journeys only:** `journeys` RLS ensures you can only read, edit, or delete your own journeys.
- **Safe matching:** `search_matching_groups()` only matches the **exact same arrival station**, cross-midnight compatible arrival time, and same/nearby destination (using literal `strpos()` matching instead of wildcard `LIKE`), returning only non-private summary fields.
- **No direct group writes:** Direct client `INSERT`, `UPDATE`, and `DELETE` on `groups` and `group_members` are blocked by RLS **and** revoked privileges. Changes go through atomic `SECURITY DEFINER` RPCs with safe `search_path = public, pg_temp`.
- **Atomic capacity locks:** `join_group_atomic()` locks the group row (`FOR UPDATE`) so concurrent joins cannot exceed `max_capacity`, and verifies same station, compatible arrival date (±1 day), open status, and no duplicate membership. Triggers enforce both the capacity ceiling and capacity floor as defense-in-depth.
- **Creator-only editing & deletion:** `update_group_details_atomic()` lets only the creator update safe fields (`meeting_point`, `custom_meeting_point`, `note`, `open`/`closed` status). `delete_group_atomic()` locks the row `FOR UPDATE` before verifying ownership and deleting.
- **Private group chat:** `group_messages` RLS and `get_group_messages_with_names()` allow access only to current members of that group. Authors can delete only their own messages while they remain members; message updates are disabled.

---

## Future Leaflet + OpenStreetMap Integration

The destination architecture is already ready for a map without changing your database:
- `public.journeys` and `public.groups` already store `destination_name`, `destination_lat`, and `destination_lng`.
- `js/pages/journey.js` already reads OpenStreetMap Nominatim coordinates when a user picks a search suggestion (and leaves them `null` for unrestricted free text).
- To add an interactive map later:
  1. Include Leaflet CSS/JS inside `journey.html`.
  2. Render the map container inside `#step2` (where `.map-ready-note` currently sits), centered on the selected station's `latitude`/`longitude` from `js/stations.js`.
  3. On map click/drag, update `destinationInput.value`, `state.destinationLat`, and `state.destinationLng` in `js/pages/journey.js`.

---

## Two-Account Final Test Checklist (Run After Connecting Supabase)

1. Sign up Account A (`aarav@example.com`) and try a weak password & mismatched confirm password first.
2. Log in with wrong password (must reject), then log in with correct password.
3. Visit `dashboard.html` in an incognito window (must redirect to `login.html`).
4. Create an **Inside Train** journey (ADI → Navrangpura) and verify it persists after refresh.
5. Edit the journey and confirm changes persist.
6. Verify honest **No matching groups found yet.** state appears when no groups exist.
7. Create a group with **Other** custom meeting point and confirm it opens `group.html`.
8. Sign up/log in Account B in another browser/incognito window:
   - Create an **On Platform** journey at **BRC** → confirm ADI group does **NOT** match!
   - Create a compatible journey at **ADI** → confirm Account A's group **DOES** match!
   - Before joining, verify Account B cannot see Account A's full name, email, note, or chat.
9. Join the group as Account B, verify both members can chat privately, and try joining again (duplicate blocked).
10. Test capacity limit with a party larger than remaining seats (blocked on backend).
11. Test leaving group (Account B can rejoin or create another group) and creator-only deletion (Account A deletes; Account B cannot).
12. Check layout on mobile (`375px`), tablet (`768px`), and desktop (`1280px`).
