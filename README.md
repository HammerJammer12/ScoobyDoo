# Workout Planning Site (NAME TODO, liftlog?)

## Setup

1. Clone the repo and install dependencies:
   ```
   git clone https://github.com/HammerJammer12/ScoobyDoo.git
   cd DIRECTORY
   npm install
   ```
2. Create a local database:
   ```
   psql -U postgres -c "CREATE DATABASE liftlog;"
   ```
3. Copy `.env.example` to `.env` and set `DATABASE_URL` for your PostgreSQL instance:
   ```
   DATABASE_URL=postgres://postgres:YOURPASSWORD@localhost:5432/liftlog
   ```
   Special characters in the password (`@ # : / %`) must be URL-encoded.
   Never commit `.env`.
4. Start the server and open localhost. Tables are created automatically on startup:
   ```
   npm start
   ```
5. Load the exercise library (about 870 exercises, safe to re-run):
   ```
   npm run seed:exercises
   ```

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string |
| `DATABASE_SSL` | on the host | Set to `true` when the database requires SSL. Should be left unset locally |
| `NODE_ENV` | on the host | Set to `production` when serving over HTTPS so session cookies require HTTPS. Leave unset for local HTTP. |
| `PORT` | no | Server port, default 3000 |
| `EXERCISE_DATASET_URL` | no | Override the dataset used by `npm run seed:exercises` |

## Project structure

```
server.js     Express authentication, sessions, and file serving
db.js         Everything sql and database
routes/       Express routers mounted from server.js
lib/          Logic with no database access (plan recommendations)
scripts/      Exercise library seeding and development demo seeding
data/         Example lifts for the opt-in demo seed
test/         Unit and PostgreSQL integration tests, run with npm test
public/       Front end display logic
docs/         Project plan (PLAN.md) and Excalidraw diagram
```

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/signup` | Create an account and log in |
| POST | `/api/login` | Log in |
| POST | `/api/logout` | Log out |
| GET | `/api/me` | Current user (401 if logged out) |
| GET | `/api/dashboard` | Own saved-workout, logged-set, and PR counts, latest 3 saved workouts, recent PRs (kg) and the user's `weightUnit` |
| GET | `/api/workouts` | Signed-in user's saved workouts |
| GET | `/api/workouts/:id` | Own workout with muscle metadata, recorded sets (each with any `records` it set), `completedAt` and `effort` |
| POST | `/api/workouts` | Save `{ name, exercises: [{ exerciseId, sets }] }`; optional `templateId` and `plannedFor` |
| PUT | `/api/workouts/:id` | Edit own workout: same body, replacing its exercises and sets; optional `effort` (1–10 or null) |
| GET | `/api/feed` | Latest 50 posts from self and accepted friends |
| GET | `/api/posts/me` | Latest 50 posts authored by the signed-in user |
| POST | `/api/posts` | Save `{ content, bodyPart }`; optional `workoutId` also supported |
| PUT | `/api/posts/:id/like` | Like a visible post (idempotent) |
| DELETE | `/api/posts/:id/like` | Remove own like |
| GET | `/api/settings` | Username, privacy setting, weight unit and join date for the settings page |
| PATCH | `/api/settings/username` | Change username (`{ username }`, 409 if taken) |
| PATCH | `/api/settings/password` | Change password (`{ currentPassword, newPassword, confirmPassword }`), logs out other sessions |
| PATCH | `/api/settings/privacy` | Set profile visibility (`{ isPrivate }`, friends-only by default) |
| PATCH | `/api/settings/weight-unit` | Set display unit for weights (`{ weightUnit: 'lb' \| 'kg' }`, lb by default). Weights in the API are always kg |
| POST | `/api/settings/logout-others` | End every session except the current one |
| DELETE | `/api/settings/account` | Delete the account (`{ password }`) and everything that belongs to it |
| GET | `/api/achievements` | Totals and personal records worked out from logged sets (heaviest, estimated 1RM, best set volume, most reps, longest, longest distance, best pace), newest first; `?workout=ID` returns only the records that workout beat |
| GET | `/api/goals` | Own goals with `current` result, `progress` (0 to 1), `title` and `detail`; `?workout=ID` returns only the goals that workout completed |
| POST | `/api/goals` | Exercise goal `{ type: 'exercise', exerciseId or exercise (name), metric, target, qualifier?, unit?, deadline? }` or count goal `{ type: 'workouts' \| 'sets', more, deadline? }`. Values in kg, metres, seconds. 409 if already reached |
| POST | `/api/goals/:id/results` | Log a result done outside the app (`{ value }`, same units as the goal); completes the goal if it reaches the target |
| DELETE | `/api/goals/:id` | Delete own goal |
| GET | `/api/exercises?q=&muscle=&equipment=&limit=&offset=` | Search the exercise library (limit default 25, max 100) |
| GET | `/api/exercises/:id/alternatives?level=&equipment=&exclude=&limit=` | Exercises to swap in for this one (same muscle) |
| POST | `/api/recommendations/plan` | Preview a weekly plan (login required, nothing saved) |
| POST | `/api/recommendations/save` | Save a previewed plan as one workout template per day (login required) |
| GET | `/api/templates` | Signed-in user's workout templates with their exercises and targets |
| GET | `/api/templates/:id` | One of the user's templates (404 for anyone else's) |
| GET | `/api/templates/completions?from=&to=` | Workouts saved from plan days in a date range (up to 62 days), for the planner's done marks |
| DELETE | `/api/templates/:id` | Delete one of the user's templates |
| GET | `/api/schedules` | Signed-in user's repeating plan schedules |
| POST | `/api/schedules` | Repeat plan days: `{ name, templateIds, weekdays: [1-7], startDate, weeks: 1-52 or null }` |
| PATCH | `/api/schedules/:id` | Stop a schedule after `{ endDate }` |
| DELETE | `/api/schedules/:id` | Remove a schedule from the calendar |
| GET | `/api/schedules/occurrences?from=&to=` | Dated plan days from all schedules in a range (up to 62 days) |
| GET | `/api/effort/pending` | The latest workout from the last 48 hours still waiting for an effort rating, or null |
| PUT | `/api/effort/:workoutId` | Rate a workout `{ "effort": 1-10 }`, or `{ "skip": true }` to stop being asked |
| GET | `/api/insights?weeks=4&tz=America/New_York` | Insights from the user's recent workouts (`weeks`: 4, 8 or 12) |

Exercise data comes from [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (public domain).

### Recommendations

The plan page at `/plan/` uses these endpoints: generate a preview, swap or remove exercises, then save.

`POST /api/recommendations/plan` takes optional preferences:

```json
{ "goal": "hypertrophy", "daysPerWeek": 4, "minutesPerSession": 60, "level": "beginner", "equipment": ["dumbbell"] }
```

- `goal`: `strength`, `hypertrophy` (default) or `endurance`
- `daysPerWeek`: 1–6 (default 3); `minutesPerSession`: 20–180 (default 60)
- `level`: `beginner` (default), `intermediate` or `expert`
- `equipment`: leave out for a full gym; bodyweight is always allowed

It returns `{ plan: { ...preferences, split, days: [{ day, name, focus, exercises: [...] }] } }`. Each exercise has
`exercise_id`, `name`, `primary_muscle`, `equipment`, `mechanic`, `tracking_type`, `sets`, `rep_min`, `rep_max`
and `duration_secs` (timed exercises have no reps). Exercises from the user's last 5 workouts are avoided when possible.

To swap one, call `/api/exercises/:id/alternatives` with the same `level` and `equipment` (comma-separated), and
`exclude` set to the ids already in that day.

To save, `POST /api/recommendations/save` with `{ name, days }`, where `days` is the (edited) `plan.days`. Only `name`,
`exercises[].exercise_id`, `sets`, `rep_min`, `rep_max` and `duration_secs` are read, so other fields can be
dropped to stay under the 10 KB request limit. Each day becomes a workout template named `<plan name> - <day name>`,
with the top of the rep range as its target reps.

Saved days are listed at `/my-plans/`. Start opens `/workouts/create/?template=ID`, which fills in the
workout name, exercises, one row per target set and the target reps or seconds; the user adds weights and saves.

Plan days can also go on the Planner calendar. A calendar day stores saved workout ids (`"12"`) and plan day
ids prefixed with `t` (`"t12"`); `POST/PUT /api/plans` checks both belong to the user. A plan day shows a
Start link to `/workouts/create/?template=ID&date=YYYY-MM-DD`; saving sends `templateId` and `plannedFor`
with the workout (stored as `workouts.template_id` and `planned_for`), and the calendar then shows that day
as Done, linking to the workout. Workouts started from My plans have no `plannedFor` and count on the day they
were completed. The planner opens the most recently saved plan that includes today.

To repeat a plan, use **Put on calendar** on My plans (also linked after saving a plan in the builder). Pick a start
date, the weekdays to train and how many weeks, or every week until stopped. The plan's days rotate in order across
those weekdays and carry over week to week, so two days on Mon/Wed/Fri give A B A, then B A B. Schedules are stored
as a rule in `plan_schedules` and expanded by `lib/schedule.js`, so ongoing ones need no end date. They show on the
Planner with a dashed border and the same Start and Done links; the ‹ › buttons step between weeks or months.
Schedules can be edited from My plans (**Edit** changes the start date, weekdays and length with `PUT /api/schedules/:id`),
and a single day can be skipped from the Planner (`PUT` or `DELETE /api/schedules/:id/skips/:date`). A skipped day is
stored in `schedule_skips`, shows crossed out with **Undo skip**, and doesn't shift the rotation of the days after it.

Saved workouts can be edited from their page (**Edit workout** opens `/workouts/create/?edit=ID`). Saving replaces the
name, exercises and sets, and can change or clear the effort rating; when it was logged and the plan day and calendar
date it came from stay the same, so calendar Done marks and insights keep their dates.

The create page keeps unsaved work as a draft in the browser's localStorage, separately for each user and each page
(a new workout, a plan day on a date, or an edit). Reopening the page restores it with a **Start over** (or **Discard
changes**) button. A draft is removed once the workout saves, and ignored after 7 days.

### Personal records

Records are worked out from logged sets by `lib/records.js`, never entered by hand. A workout sets a record when its
best set for an exercise beats the best of every workout saved before it; the first time an exercise is logged is a
baseline. Weight and reps exercises track heaviest weight, estimated 1RM (weight × (1 + reps / 30), for 1–12 reps)
and best single-set volume; reps-only exercises track most reps. Timed and distance exercises have none yet.

Saving or editing a workout rebuilds that user's records for the exercises involved, so an edit that lowers a weight
removes the record it had set. On startup, a database with logged sets but no records is filled in once. The
dashboard shows the count and the latest three; the workout page puts a PR badge on each record-setting set.

### Effort and insights

After a workout is saved, its page asks "How hard was this workout?" (1–10, or Skip). If that's ignored, the
dashboard asks again for the latest unrated workout from the last 48 hours. Workouts logged before
`completed_at` was added have no date, so they are never asked about and don't appear in insights.

The insights page at `/insights/` uses `GET /api/insights`. The analysis lives in `lib/insights.js` (unit tested in
`test/insights.test.js`) and returns, for the last 4, 8 or 12 whole weeks (Monday start, in the browser's time zone):

- `totals`: workouts, sets, active days and leg days
- `groups`: sets per muscle group (chest, back, shoulders, arms, legs, core) and days since each was last trained
- `neglected`: groups untrained for 10+ days (only once there are at least 2 workouts)
- `weeks`: workouts, leg days (legs are at least a third of the sets), sets and average effort per week
- `effort`: rated sessions, average, last-3 average, trend, and `fatigued` when the last 3 average 8 or more
- `days`: workouts and sets for every day, used by the activity heat map
- `notes`: short plain-language takeaways shown at the top of the page

Profiles show the same activity to friends. Clicking a post's author opens their profile, which loads
`GET /api/profiles/:username?tz=...`: totals, the 12-week heat map, sets per muscle group, and their posts. Only the
user and accepted friends can load it; anyone else gets the same 404 as an unknown username. Effort ratings, fatigue
warnings and takeaways stay on the owner's Insights page. The heat map and its tooltip live in `public/heatmap.js`,
shared by both pages.

All workout/post endpoints require a session. Workouts are scoped to their owner;
workout tags are checked on the server before saving. Feed queries include only
the user and accepted friends (either friendship direction). Profile lookups
apply the same friendship check before returning stats or posts.

For now, all accounts are automatically friends. Startup accepts existing
requests and connects any missing user pairs. A PostgreSQL trigger connects each
new account to all existing accounts, including accounts created by seed scripts.
Everyone's posts therefore appear in the shared feed and can be liked, and every
profile can be opened; workout ownership checks remain.
The temporary behavior is isolated in `db.js` under `auto_friend_new_user` and
the accompanying startup backfill for later replacement with friend requests.

## PostgreSQL storage

After login, Dashboard is the default view. Community contains the social feed,
posting, tags, and likes; Profile contains the user's posts. Posts display calendar
dates only, while their full timestamps remain in PostgreSQL for sorting.

The dashboard follows the supplied wireframe: left navigation rail, underlined
date header, notification strip, today's workout beside three goal circles,
stacked recent activities beside achievements, and a progress button underneath.
View all opens saved workout history; Check your progress opens the user's real
totals. Unconnected Planner, Track workout, Settings, and Start workout controls
are disabled placeholders. On screens up to 512px, the navigation uses a hamburger.

The dashboard uses real counts from the signed-in user's records and suggests a
lift from their saved workouts. Its three recent entries are ordered by save ID,
clearly labeled as save order until workout dates are added. Goals and scheduled
plans show an empty/connection state; no progress percentages or dates are invented.

Posts, tags, likes, users, sessions, workouts, and friendships live in PostgreSQL.
There is no in-memory fallback. Empty databases show empty states. Posts and likes
survive reloads, logout, and server restarts. Deleting a tagged workout preserves
the post and clears its tag; deleting a user cascades their records.

Startup creates missing tables and indexes and renames the legacy `excercise`
tables/columns without dropping their rows. Repeated startup is safe. Workout
summaries use the first exercise for muscle metadata; details include saved sets.
The daily lift rotates through the user's workouts by local calendar date.

The composer offers four directly clickable body-part tags: Arms (purple, 💪),
Legs (teal, 🦵), Back (amber, 🏋️), and Chest (blue, 🏋️), plus No tag.
These are available to every account, even with no saved workouts. The selected
value is stored in `posts.body_part`, with a database constraint and server-side
validation. Existing tagged demo workouts are mapped to their body-part tag on
startup. Workout recommendations keep the same color cues and their lift names.
The optional `workoutId` API field still supports linking an owned saved workout.

## Optional development demo

Create your account in the app, then run:

```sh
npm run seed:demo -- YOUR_USERNAME
```

This explicitly seeds four empty workouts, two clearly named demo friends,
accepted friendships, and demo posts into the configured database. It creates no
completed sets and is repeatable without adding duplicate examples. It refuses
to run with `NODE_ENV=production`. It is never run automatically on startup.
Real friend-request management and workout creation can plug into the existing
tables through their own feature branches.

This checkout's local preview stores PostgreSQL data under `.local/postgres` on
port 55432, with its connection in the ignored `.env`. Both are excluded from git.
If that local instance is stopped, start it with PostgreSQL's binaries on PATH:

```sh
pg_ctl -D "$PWD/.local/postgres" -l "$PWD/.local/postgres.log" -o "-h 127.0.0.1 -p 55432" start
npm start
```

For a different PostgreSQL instance, use `.env.example` and the setup steps above.

## Integration tests

```sh
TEST_DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/DEVELOPMENT_DB npm test
```

The tests use a randomly named schema and remove only that schema afterward.
They cover legacy migration, persisted posts/tags, ownership checks, friend-feed
visibility, profile filtering, idempotent likes, and foreign-key deletion behavior.
They require schema-creation permission and are skipped without `TEST_DATABASE_URL`.

## Contributing

- Add API changes to the API table above
- Use parameterized queries (`$1`, `$2`) for all SQL. Never build SQL strings
  from user input.
- Schema changes go in `db.js` using `CREATE TABLE IF NOT EXISTS`
- Don't commit secrets, `.env`, or `node_modules`.
- Keep Project Structure in this doc updated, hopefully makes changes easier going forward

### Workout planner

Planner now supports a Monday–Sunday seven-day plan and a full-month calendar,
following the supplied wireframe. Add up to ten of your saved workouts to each
day, remove entries, name and save a plan, and reopen it with **Load plan**.
Empty days are rest days. Workout dots use the Arms/Legs/Back/Chest colors, with
gray for other muscle groups. On narrow screens, the calendar scrolls horizontally.
Changing the plan type or start date creates a new empty plan and asks before
replacing unsaved edits. While viewing a monthly plan, **Load plan** also lets you
repeat a saved weekly pattern across that month; monthly plans cannot overwrite
a weekly pattern through this copy action.

Authenticated `GET /api/plans`, `GET /api/plans/:id`, `POST /api/plans`, and
`PUT /api/plans/:id` use the PostgreSQL `workout_plans` table. Each plan stores its
owner, name, type, start date, and ordered day arrays of workout IDs in JSONB.
Saves validate dates, day counts and workout ownership in a transaction. A workout
removed after saving is shown as unavailable and must be removed from the plan
before saving again. Plans schedule workouts; they do not create completed workout
logs or yet replace the dashboard's suggested lift.
