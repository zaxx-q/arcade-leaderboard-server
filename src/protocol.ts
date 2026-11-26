// Server side of the wire format that the arCade game (github.com/zaxx-q/arCade) speaks: see core/include/arcade/lbnet.h there.
// Pure functions, no I/O.
//
// The game is public source and its files are plain text, so nothing that arrives here can be trusted:
// everything is checked, and the checks are the only real protection the leaderboard has.

export const MAX_NAME = 15; // LB_NAME_LEN - 1 in the C client
export const MAX_TABLE = 63; // LB_GAME_LEN - 1
export const TOP_MAX = 50; // LBN_TOP_MAX
export const MAX_BODY = 512; // bytes a request body may have

/**
 * New installs the whole server accepts per hour. An exact ceiling (counted in D1), unlike the Workers rate
 * limiter, which is best effort. Every fake player needs an install, so this bounds how fast a table can
 * be flooded: 300 an hour is far above a class of students starting the game, and the cost of too low a
 * number is only that new players register a little later (the client retries by itself). Raise it if
 * the game gets popular.
 */
export const MAX_REGISTRATIONS_PER_HOUR = 300;

/**
 * A game whose scores the hub uploads (all of them: the hub has no unranked games). `maxScore` is the highest score
 * it can really give: a bigger one is a forged request.
 * A game with `boards` keeps one table per board, named "<game id>:<board>" (the C client's lb_board_key), and
 * has NO plain table; a board name that is not in the map is refused, because board names are free text in
 * the client and accepting any of them would let one client create unlimited tables. The value is the highest
 * score of that board.
 */
export interface Game {
  maxScore: number;
  boards?: ReadonlyMap<string, number>;
}

// Beat Dodge & Catch: "<mode> / <song title> / <difficulty>" (bd_board_name in beat_dodge_logic.c). A perfect
// run scores 1000 x the difficulty multiplier (bd_chart_multiplier: easy 1.0, normal 1.5, hard 2.0).
// A new song in assets/beatmaps/songs.txt needs its title here, and a deploy BEFORE the client that has it.
const BEAT_DODGE_SONGS = ["Bopeebo", "Satin Panties", "Roses", "High", "Eggnog", "South", "Dad Battle", "M.I.L.F", "Thorns"];
const BEAT_DODGE_DIFFICULTIES: ReadonlyArray<[string, number]> = [
  ["easy", 1000],
  ["normal", 1500],
  ["hard", 2000],
];

function beatDodgeBoards(): ReadonlyMap<string, number> {
  const boards = new Map<string, number>();
  for (const mode of ["Dodge", "Catch"])
    for (const song of BEAT_DODGE_SONGS)
      for (const [difficulty, max] of BEAT_DODGE_DIFFICULTIES) boards.set(`${mode} / ${song} / ${difficulty}`, max);
  return boards;
}

/**
 * The games the server takes scores for: every game of the hub, in games/ and in deferred/ (the archive). The key is
 * the game's `id` in its GameDef. To take a new game, add it here and deploy BEFORE releasing a client that sends it
 * (the client throws away a score the server refuses).
 *
 * A cap that comes from the rules is exact. The games that have no limit in their rules (absorb_grow, bw_reflex,
 * loop_lap, synthwave_city, time_shooter) get a ceiling with a wide margin instead: the cost of a cap that is too
 * low is a real score thrown away for good, the cost of one that is too high is only a forged score that looks a
 * little more believable (and anyone can forge one under the cap anyway).
 */
export const GAMES: ReadonlyMap<string, Game> = new Map<string, Game>([
  // 10 x radius + 5 per blob + (a win: 500 + 10 per second left of 90). A win ends the game at radius 150, but a last
  // gulp can overshoot it. The best of 12 000 games played by scripted players on the real rules scored 3120 (radius
  // 236 at most), so 10 000 is a ceiling with a wide margin.
  ["absorb_grow", { maxScore: 10000 }],
  ["beat_dodge", { maxScore: 2000, boards: beatDodgeBoards() }],
  // Blocks matched. No rule limit, but the fall speed levels off at 25 (one block every 0.3 s): a perfect player
  // needs 9 hours without a single slip for 100 000.
  ["bw_reflex", { maxScore: 100000 }],
  ["different_color", { maxScore: 399 }], // the 20 x 20 board ends the game at 399
  ["echo_maze", { maxScore: 3000 }], // 3000 - 8 per second - 60 per ping, at least 100; scored only after a win
  ["ghost_loop", { maxScore: 9000 }], // 6 levels, at most 1500 each (the points only go down from there)
  ["gritty_golf", { maxScore: 25000 }], // 1000 per level, 25 levels; strokes only subtract
  ["laser_mirrors", { maxScore: 12000 }], // 12 levels, at most 1000 each (60 less per click over par, at least 100)
  ["loop_lap", { maxScore: 5000 }], // laps: no rule limit, this is far beyond what anyone plays
  ["master_juggler", { maxScore: 32 }], // the highest level completed; completing level 32 ends the game
  ["new_star", { maxScore: 512 }], // stars found; confirming the 512th (the last one there is) ends the game
  ["post_it", { maxScore: 256 }], // blocks in the cluster; a full cluster of 256 ends the game
  ["sandbox", { maxScore: 49600 }], // cells filled; the world is 320 x 155 cells (SBX_W x SBX_H in sandbox_logic.h)
  ["sort_it", { maxScore: 900 }], // 3 rounds, at most 300 each (40 less per swap over par, at least 100)
  ["spike_dart", { maxScore: 64 }], // spikes stuck; the 64th ends the game
  // Whole kilometres flown. The flight never ends, so there is no rule limit; this is a ceiling far beyond what anyone
  // flies: the top speed is 45 m/s x (1 + 1500 m / 300 m) x 3.5 (boost) x 4 (mouse wheel) = 3780 m/s, and
  // 1 000 000 km at that speed, held without a pause, would take about 73 hours.
  ["synthwave_city", { maxScore: 1_000_000 }],
  // 100 per kill + 1 per second of world time. An enemy comes at most every 0.5 s of world time, so a world second
  // is worth at most 201 points and 1 000 000 takes 83 minutes of that; nobody gets near it, because every kill
  // makes the enemies 1.5 px/s faster and they pass the player's speed (260 px/s) after about 100 kills.
  ["time_shooter", { maxScore: 1_000_000 }],
  ["tower_stacker", { maxScore: 1023 }], // floors above the base; floor 1023 is the last the arrays hold and ends the game
]);

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };

export interface Submit {
  table: string;
  player: string;
  score: number;
}

/** The highest score the table can hold, or null when there is no such table. */
export function tableMaxScore(key: string | null): number | null {
  if (key === null || key.length === 0 || key.length > MAX_TABLE) return null;
  const colon = key.indexOf(":");
  const game = GAMES.get(colon < 0 ? key : key.slice(0, colon)); // a Map: "constructor" or "__proto__" are no games
  if (game === undefined) return null;
  if (colon < 0) return game.boards === undefined ? game.maxScore : null; // a game with boards has no plain table
  return game.boards?.get(key.slice(colon + 1)) ?? null; // and a game without boards has no "game:board"
}

/** The table key if there is such a table, else null. */
export function parseTable(key: string | null): string | null {
  return tableMaxScore(key) === null ? null : key;
}

/** 1..15 printable ASCII characters (what the game's name box allows) except '|', not only spaces. */
export function validPlayer(name: string): boolean {
  if (name.length < 1 || name.length > MAX_NAME) return false;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c < 32 || c > 126 || c === 124) return false; // 124 = '|'
  }
  return name.trim().length > 0;
}

/** Body of POST /v1/scores: "table|player|score" with one optional line end. */
export function parseSubmit(body: string): Parsed<Submit> {
  const line = body.endsWith("\r\n") ? body.slice(0, -2) : body.endsWith("\n") ? body.slice(0, -1) : body;
  if (line.includes("\n") || line.includes("\r")) return fail("bad_format");
  const fields = line.split("|");
  if (fields.length !== 3) return fail("bad_format");
  const [table, player, scoreRaw] = fields as [string, string, string];
  const max = tableMaxScore(table);
  if (max === null) return fail("bad_table");
  if (!validPlayer(player)) return fail("bad_player");
  if (!/^[0-9]{1,9}$/.test(scoreRaw)) return fail("bad_score"); // whole and not negative
  const score = Number(scoreRaw);
  if (score > max) return fail("bad_score"); // more than this table can give
  return { ok: true, value: { table, player, score } };
}

function fail(reason: string): { ok: false; reason: string } {
  return { ok: false, reason };
}

/** The `limit` query value: missing or garbage = TOP_MAX, otherwise clamped to 1..TOP_MAX. */
export function parseLimit(raw: string | null): number {
  if (raw === null || !/^[0-9]{1,6}$/.test(raw)) return TOP_MAX;
  return Math.min(TOP_MAX, Math.max(1, Number(raw)));
}

// ---------------------------------------------------------------- tokens
/** The token of an "Authorization: Bearer <token>" header, or null. Same character set as the C client's. */
export function bearerToken(header: string | null): string | null {
  if (header === null) return null;
  const match = /^bearer ([A-Za-z0-9_-]{1,63})$/i.exec(header);
  return match?.[1] ?? null;
}

/** 24 random bytes as 32 URL-safe characters. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  let raw = "";
  for (const b of bytes) raw += String.fromCharCode(b);
  return btoa(raw).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** What is stored instead of the token. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------- answers
export interface TopRow {
  player: string;
  score: number;
  updated_at: number;
}

export const registerOk = (token: string): string => `ok|${token}\n`;
export const submitOk = (rank: number, players: number): string => `ok|${rank}|${players}\n`;
export const errBody = (reason: string): string => `err|${reason}\n`;

/** "ok|<players>" then one "rank|player|score|stamp" per row; ranks follow the order of the rows. */
export function topOk(players: number, rows: readonly TopRow[]): string {
  return `ok|${players}\n` + rows.map((r, i) => `${i + 1}|${r.player}|${r.score}|${r.updated_at}\n`).join("");
}
