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

## Running it

Requirements: `bun`, `wrangler` >= 4.36 (for the `ratelimits` binding), and a completed `wrangler login`.

```sh
bun install
bun test              # 79 tests: the protocol, the real SQL through bun:sqlite, every refusal path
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

`bun run e2e` adds a few rows named `e2e-...` to the `different_color` table and one Beat Dodge board. Delete them after testing the production server (see Moderation).

## Adding a game or a song

- **A new game**: add one entry to `GAMES` (`src/protocol.ts`) with the game's `id` and the highest score it can really give. The hub records and uploads the score of every game (there are no unranked games), so a game with no entry here has its scores refused. Use the highest score the rules allow; for a game whose rules have no limit (Synthwave City, Time Shooter), pick a ceiling far beyond anything anyone plays and say in the comment how you got it. A cap that is too low throws real scores away for good.
- **Games with per-mode boards** (currently only Beat Dodge & Catch): the boards are `"<mode> / <song title> / <difficulty>"`, exactly like `bd_board_name` in the game. Only 54 boards are valid: 9 songs x Dodge/Catch x easy/normal/hard, with highest scores of 1000, 1500 and 2000 following the difficulty multiplier. A game that has boards has **no** plain table. A new song in `assets/beatmaps/songs.txt` must be added to `BEAT_DODGE_SONGS`. Board names are free text in the client, so accepting any name would let a single client create unlimited tables.
- Always **deploy the server first**, then release the client that sends that game or song: the client discards scores the server refuses.

## Moderation

There is no admin endpoint (less to attack). Everything goes through `wrangler`:

```sh
wrangler d1 execute arcade-leaderboard --remote --command "SELECT board, player, score, install FROM scores ORDER BY board, score DESC LIMIT 50"
wrangler d1 execute arcade-leaderboard --remote --command "DELETE FROM scores WHERE board='loop_lap' AND player='name'"
wrangler d1 execute arcade-leaderboard --remote --command "DELETE FROM scores WHERE player LIKE 'e2e-%'"
# block one install: delete its scores and its token (the install column is the token hash)
wrangler d1 execute arcade-leaderboard --remote --command "DELETE FROM scores WHERE install='<hash>'; DELETE FROM installs WHERE token_hash='<hash>'"
wrangler d1 export arcade-leaderboard --remote --output backup.sql      # backup
```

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
