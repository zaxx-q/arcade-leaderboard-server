# arCade leaderboard server

Online leaderboard server for the [arCade](https://github.com/zaxx-q/arCade) game: a Cloudflare Worker plus a D1 database. It lives in its own repository so the game repository stays C-only. The C client is in the game repository (the `lbnet` module in `core/` and the libcurl transport in `app/`); its data format is the one described here.

Running at: `https://arcade-leaderboard.zaxx-q.workers.dev` (public; the `workers.dev` subdomain comes from the Cloudflare account).

## Protocol

Plain text with `|`, no JSON. Every response is `text/plain`.

| Endpoint | Request body | 200 response |
|---|---|---|
| `POST /v1/register` | empty | `ok\|<token>` (once per install; 32 characters from `A-Za-z0-9_-`) |
| `POST /v1/scores` | `table\|player\|score` + an `Authorization: Bearer <token>` header | `ok\|<rank>\|<player count>` (the rank of that player's best score) |
| `GET /v1/top?board=<table>&limit=<n>` | - (public, no token; `table` is percent-encoded) | `ok\|<player count>`, then one `rank\|player\|score\|time` line per player, at most 50 |

A table is a game id (`loop_lap`) or, for games with per-mode boards, `id:board` (`beat_dodge:Dodge / Bopeebo / hard`). A failed request gets `err|<reason>` with an HTTP status that means what the client takes it to mean:

| Status | What it means to the client |
|---|---|
| no response, 408, 429, 5xx, 3xx | server unreachable or busy: keep the score, try again later |
| 401 `unknown_token` | token not recognized: register again |
| any other 4xx (`bad_table`, `bad_score`, `bad_player`, `bad_format`, 413) | refused for good: the client discards that score |

This is why a bug in the server must **never** answer a valid request with a 4xx. The server keeps only each install's **best** score per table, so sending the same score twice does no harm (the client does resend when the network drops). A table is ordered highest score first; on a tie, whoever got there first ranks higher.

**Who is a player?** The server knows installs, not names. The token from `/v1/register` identifies an install, and a table has exactly one row per install: its best score and the name that was sent with it. Sending a different name from the same install does not make a second entry; the row's name only changes when that run beats the install's best score. Two installs that use the same name are two rows. Deleting `identity.txt` on the player's side makes a new install, and the old row stays where it is.

## Running it

Requirements: `bun`, `wrangler` >= 4.36 (for the `ratelimits` binding), and a completed `wrangler login`.

```sh
bun install
bun test              # 83 tests: the protocol, the real SQL through bun:sqlite, every refusal path
bun run typecheck
```

First deploy (already done; the `database_id` is in `wrangler.jsonc`):

```sh
wrangler d1 create arcade-leaderboard        # copy the database_id into wrangler.jsonc
bun run db:remote                            # apply migrations/ to the database on Cloudflare
bun run deploy
BASE_URL=https://<worker>.workers.dev bun run e2e
```

After that: edit the code, run `bun test`, then `bun run deploy`. A schema change is always a **new migration file** (`migrations/0003_...sql`); never edit one that has already been applied.

**`wrangler dev` does not work under Bun.** Wrangler answers 503 ("can't forward requests to your Worker under Bun"). To run a local server, `wrangler dev` needs Node (not tried here). The alternatives: `bun test` already runs the real handler and the real SQL, and `bun run e2e` tests a server that is already deployed.

`bun run e2e` adds a few rows named `e2e-...` to the `different_color` table and one Beat Dodge board. Delete them after testing the production server (see Viewing and moderating the data).

## Adding a game or a song

- **A new game**: add one entry to `GAMES` (`src/protocol.ts`) with the game's `id` and the highest score it can really give. The hub records and uploads the score of every game (there are no unranked games), so a game with no entry here has its scores refused. Use the highest score the rules allow; for a game whose rules have no limit (Absorb and Grow, Synthwave City, Time Shooter), pick a ceiling far beyond anything anyone plays and say in the comment how you got it; if the score can grow without bound, the ceiling is the largest number the wire format carries, 999 999 999 (`parseSubmit` takes 1 to 9 digits). A cap that is too low throws real scores away for good. **When a game's scoring changes, re-derive its cap too** (and deploy first): an old cap refuses every score above it, and the client never sends that score again.
- **Games with per-mode boards** (currently only Beat Dodge & Catch): the boards are `"<mode> / <song title> / <difficulty>"`, exactly like `bd_board_name` in the game. Only 54 boards are valid: 9 songs x Dodge/Catch x easy/normal/hard, with highest scores of 1000, 1500 and 2000 following the difficulty multiplier. A game that has boards has **no** plain table. A new song in `assets/beatmaps/songs.txt` must be added to `BEAT_DODGE_SONGS`. Board names are free text in the client, so accepting any name would let a single client create unlimited tables.
- Always **deploy the server first**, then release the client that sends that game or song: the client discards scores the server refuses.

## Viewing and moderating the data

Everything goes through `wrangler`; there is no admin endpoint (less to attack). Two things to know first:

- `wrangler d1 execute` and `wrangler d1 export` work on a **local** copy unless you add `--remote`. Every command below has it.
- The SQL is in double quotes with single quotes inside, which works in bash, PowerShell and cmd alike.

The data is two tables. `scores` has one row per install and table: `board` (the table: a game id such as `loop_lap`, or `id:board` for Beat Dodge & Catch), `install` (the token hash), `player` (the name shown), `score` and `updated_at` (unix seconds, server clock). `installs` has `token_hash` and `created_at`. In the commands, `<install>` stands for the first characters of an `install` value (10 are plenty), which the "see" queries print.

### See

```sh
# every table: players, best score, last activity
wrangler d1 execute arcade-leaderboard --remote --command "SELECT board, COUNT(*) AS players, MAX(score) AS best, datetime(MAX(updated_at),'unixepoch') AS last_activity FROM scores GROUP BY board ORDER BY board"

# top 20 of one table, in the order the game shows (score, then earliest, then install)
wrangler d1 execute arcade-leaderboard --remote --command "SELECT player, score, datetime(updated_at,'unixepoch') AS at, substr(install,1,10) AS install FROM scores WHERE board='loop_lap' ORDER BY score DESC, updated_at ASC, install ASC LIMIT 20"

# one player across all tables (LIKE ignores case for ASCII)
wrangler d1 execute arcade-leaderboard --remote --command "SELECT board, player, score, substr(install,1,10) AS install FROM scores WHERE player LIKE '%ana%' ORDER BY board"

# the latest 30 scores set
wrangler d1 execute arcade-leaderboard --remote --command "SELECT datetime(updated_at,'unixepoch') AS at, board, player, score FROM scores ORDER BY updated_at DESC LIMIT 30"

# totals, and how many installs registered in the last 24 hours
wrangler d1 execute arcade-leaderboard --remote --command "SELECT (SELECT COUNT(*) FROM installs) AS installs, (SELECT COUNT(*) FROM scores) AS scores, (SELECT COUNT(*) FROM installs WHERE created_at > strftime('%s','now')-86400) AS new_24h"

# installs with scores on many tables (a quick way to spot odd ones)
wrangler d1 execute arcade-leaderboard --remote --command "SELECT substr(install,1,10) AS install, COUNT(*) AS tables_, GROUP_CONCAT(DISTINCT player) AS names FROM scores GROUP BY install ORDER BY tables_ DESC LIMIT 20"
```

What players see, no login needed (a table name with spaces or slashes has to be percent-encoded, which `--data-urlencode` does for you):

```sh
curl "https://arcade-leaderboard.zaxx-q.workers.dev/v1/top?board=loop_lap&limit=10"
curl -G "https://arcade-leaderboard.zaxx-q.workers.dev/v1/top" --data-urlencode "board=beat_dodge:Dodge / Bopeebo / hard" --data-urlencode "limit=5"
```

The database and the Worker:

```sh
wrangler d1 info arcade-leaderboard      # size and state of the database
wrangler tail                            # live log of the deployed Worker (Ctrl+C to stop)
wrangler deployments list                # the 10 latest deployments
wrangler rollback                        # go back to the previous deployment
```

### Change

Look the `install` up first and match on it: matching on `player` also hits everyone else who picked the same name.

```sh
# remove one score
wrangler d1 execute arcade-leaderboard --remote --command "DELETE FROM scores WHERE board='loop_lap' AND install LIKE '<install>%'"

# remove everything one install has
wrangler d1 execute arcade-leaderboard --remote --command "DELETE FROM scores WHERE install LIKE '<install>%'"

# reset a whole table
wrangler d1 execute arcade-leaderboard --remote --command "DELETE FROM scores WHERE board='sandbox'"

# test leftovers (what `bun run e2e` leaves behind)
wrangler d1 execute arcade-leaderboard --remote --command "DELETE FROM scores WHERE player LIKE 'e2e-%'"

# change a name (an offensive one, say) or fix a score
wrangler d1 execute arcade-leaderboard --remote --command "UPDATE scores SET player='Anon' WHERE install LIKE '<install>%'"
wrangler d1 execute arcade-leaderboard --remote --command "UPDATE scores SET score=500 WHERE board='loop_lap' AND install LIKE '<install>%'"

# forget an install: its scores and its token (the full hash, not a prefix)
wrangler d1 execute arcade-leaderboard --remote --command "DELETE FROM scores WHERE install='<full hash>'; DELETE FROM installs WHERE token_hash='<full hash>'"
```

What these do not do:

- **They do not ban anyone.** A deleted score comes back with the player's next upload to that table, even a worse run. A lowered score is replaced by any score above it. A new name lasts only until that player beats their best again. And the client registers again when the server answers 401, so forgetting an install gives the player a fresh one on their next upload. The only hard brake on new installs is `MAX_REGISTRATIONS_PER_HOUR`.
- **They do not change a cap.** The caps are in `GAMES` (`src/protocol.ts`) and take a deploy.

### Back up and restore

Take a backup before any `DELETE` or `UPDATE`:

```sh
wrangler d1 export arcade-leaderboard --remote --output backup.sql
wrangler d1 export arcade-leaderboard --remote --table scores --no-schema --output scores.sql   # only the score rows
```

D1 also keeps the database's history for 30 days (Time Travel), so a mistake can be undone without a backup file. `info` shows the bookmark for a moment; `restore` rolls the whole database back to it, so everything written after that moment is lost too:

```sh
wrangler d1 time-travel info arcade-leaderboard --timestamp 2026-11-27T06:00:00Z
wrangler d1 time-travel restore arcade-leaderboard --timestamp 2026-11-27T06:00:00Z
```

For a query you run often, put the SQL in a file and use `--file query.sql` instead of `--command "..."`; add `--json` for output a script can read.

## What is protected, and what is not

Protected (enforced exactly, in code):
- the table is known; the score is a whole, non-negative number no higher than that table allows; the name is 1 to 15 typable ASCII characters; the request is a single line; the request body is at most 512 bytes;
- one row per install per table, and a worse score writes nothing;
- tokens are not stored, only their SHA-256 hash;
- at most `MAX_REGISTRATIONS_PER_HOUR` (300) new installs per hour for the whole server, counted from the `installs` table. This is the hard limit: every fake player needs an install.

**Not** protected:
- Cloudflare's rate-limit binding is only *best effort*: its counters are kept per machine and synced slowly. Measured on this server: exact on a single reused connection (59 of 200 requests got through at a limit of 60), but it has almost no effect across 20 parallel connections (398 of 400 got through). Treat it as a speed bump for simple scripts, not as protection.
- Believable fake scores. The game's code is public and the files on a player's computer can be edited, so anyone can send their own requests with a score below the table's cap. Real prevention (the server replaying a recording of the player's inputs) does not exist yet and would need changes in every game. For now: the score caps, the registration limit, and manual deletion.
- Request floods. The free plan has a daily quota; once it is used up, Cloudflare refuses requests for everyone until it recovers.
