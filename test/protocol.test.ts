import { describe, expect, test } from "bun:test";
import {
  GAMES,
  MAX_NAME,
  TOP_MAX,
  bearerToken,
  errBody,
  hashToken,
  newToken,
  parseLimit,
  parseSubmit,
  parseTable,
  submitOk,
  tableMaxScore,
  topOk,
  validPlayer,
} from "../src/protocol";

describe("parseTable", () => {
  const dodge = (board: string): string => `beat_dodge:${board}`;

  test("a game without boards has a plain table", () => {
    for (const [id, game] of GAMES) if (game.boards === undefined) expect(parseTable(id)).toBe(id);
  });

  test("Beat Dodge & Catch has exactly its 54 boards (9 songs x dodge/catch x 3 difficulties) and no plain table", () => {
    const boards = GAMES.get("beat_dodge")!.boards!;
    expect(boards.size).toBe(54);
    for (const board of boards.keys()) expect(parseTable(dodge(board))).toBe(dodge(board));
    expect(parseTable("beat_dodge")).toBeNull();
  });

  test("every board key fits the C client's table key (63 characters)", () => {
    for (const board of GAMES.get("beat_dodge")!.boards!.keys()) expect(dodge(board).length).toBeLessThanOrEqual(63);
  });

  test("a board's highest score follows its difficulty: 1000, 1500, 2000", () => {
    expect(tableMaxScore(dodge("Dodge / Bopeebo / easy"))).toBe(1000);
    expect(tableMaxScore(dodge("Catch / M.I.L.F / normal"))).toBe(1500);
    expect(tableMaxScore(dodge("Dodge / Thorns / hard"))).toBe(2000);
    expect(tableMaxScore("loop_lap")).toBe(5000);
    expect(tableMaxScore("nope")).toBeNull();
  });

  test("every game of the hub has a plain table: the endless ones too (sandbox, synthwave_city)", () => {
    expect(parseTable("sandbox")).toBe("sandbox");
    expect(parseTable("synthwave_city")).toBe("synthwave_city");
    expect(tableMaxScore("sandbox")).toBe(320 * 155); // every cell of the world filled
    expect(tableMaxScore("synthwave_city")).toBe(1_000_000);
    expect(parseTable("sandbox:Easy")).toBeNull(); // neither has boards
    expect(parseTable("synthwave_city:Easy")).toBeNull();
  });

  test("refuses everything else", () => {
    for (const bad of [
      null,
      "",
      "nope",
      "LOOP_LAP",
      " loop_lap",
      "loop_lap ",
      "loop_lap:Easy", // a game without boards has no "game:board"
      "different_color:Dodge / Bopeebo / hard",
      dodge("Dodge / Bopeebo / extreme"), // a difficulty that does not exist
      dodge("Dodge / Bopeebo / Hard"), // case matters
      dodge("dodge / Bopeebo / hard"),
      dodge("Dodge / Bopeebo / hard "),
      dodge(" Dodge / Bopeebo / hard"),
      dodge("Dodge / Unknown Song / hard"),
      dodge("Dodge / Bopeebo"),
      dodge("Dodge / Bopeebo / hard / x"),
      dodge("Race / Bopeebo / hard"),
      dodge(""),
      "beat_dodge:",
      "constructor", // a plain object would answer to these
      "__proto__",
      "toString",
      "constructor:x",
      "__proto__:x",
      "x".repeat(64),
      "loop_lap\n",
    ])
      expect(parseTable(bad)).toBeNull();
  });
});

describe("the games of the hub", () => {
  // Every game of the hub, games/ and deferred/, with the highest score its rules (or, for the games whose rules
  // have no limit, a wide ceiling) allow. Written out here on purpose: a cap changed by accident fails.
  const CAPS: ReadonlyArray<[string, number]> = [
    ["absorb_grow", 999_999_999],
    ["bw_reflex", 100000],
    ["different_color", 399],
    ["echo_maze", 14_280],
    ["ghost_loop", 9000],
    ["gritty_golf", 25000],
    ["laser_mirrors", 12000],
    ["loop_lap", 5000],
    ["master_juggler", 32],
    ["new_star", 512],
    ["post_it", 256],
    ["sandbox", 49600],
    ["sort_it", 900],
    ["spike_dart", 64],
    ["synthwave_city", 1_000_000],
    ["time_shooter", 10_000_000],
    ["tower_stacker", 1023],
  ];

  test("exactly these games exist: these 17 plus Beat Dodge & Catch, which has boards", () => {
    expect([...GAMES.keys()].sort()).toEqual([...CAPS.map(([id]) => id), "beat_dodge"].sort());
  });

  test("scores that the overhauled games really give are taken (the old caps threw them away for good)", () => {
    expect(parseSubmit("absorb_grow|Ana|1835036").ok).toBe(true); // a real run: the old cap was 10 000
    expect(parseSubmit("echo_maze|Ana|4473").ok).toBe(true); // a clean-ish run is worth over 3000 now, and a lost run counts
    expect(parseSubmit("echo_maze|Ana|14281")).toEqual({ ok: false, reason: "bad_score" }); // more than six perfect levels and the win
    expect(parseSubmit("absorb_grow|Ana|1000000000")).toEqual({ ok: false, reason: "bad_score" }); // 10 digits: not on the wire
  });

  test("each takes its highest score and refuses one more", () => {
    for (const [id, max] of CAPS) {
      expect(tableMaxScore(id)).toBe(max);
      expect(parseSubmit(`${id}|a|${max}`).ok).toBe(true);
      expect(parseSubmit(`${id}|a|${max + 1}`)).toEqual({ ok: false, reason: "bad_score" });
      expect(parseSubmit(`${id}|a|0`).ok).toBe(true);
      expect(parseTable(`${id}:Easy`)).toBeNull(); // none of them has boards
    }
  });
});

describe("validPlayer", () => {
  test("accepts printable ASCII up to 15 characters", () => {
    for (const ok of ["a", "Ana", "Budi Santoso", "x".repeat(MAX_NAME), "~!@#$%^&*()", "a b"])
      expect(validPlayer(ok)).toBe(true);
  });

  test("refuses the rest", () => {
    for (const bad of [
      "",
      "   ",
      "x".repeat(MAX_NAME + 1),
      "a|b", // the field separator
      "a\nb",
      "a\rb",
      "a\tb",
      "a\u0000b",
      "a\u007fb", // DEL
      "caf\u00e9", // not ASCII: the game's name box cannot type it
      "\u{1F600}",
    ])
      expect(validPlayer(bad)).toBe(false);
  });
});

describe("parseSubmit", () => {
  test("a good line, with or without a line end", () => {
    for (const body of ["loop_lap|Ana|42", "loop_lap|Ana|42\n", "loop_lap|Ana|42\r\n"])
      expect(parseSubmit(body)).toEqual({ ok: true, value: { table: "loop_lap", player: "Ana", score: 42 } });
  });

  test("the score must not pass what the game can give", () => {
    expect(parseSubmit("loop_lap|a|5000").ok).toBe(true);
    expect(parseSubmit("loop_lap|a|5001")).toEqual({ ok: false, reason: "bad_score" });
    expect(parseSubmit("different_color|a|399").ok).toBe(true);
    expect(parseSubmit("different_color|a|400").ok).toBe(false);
    for (const [difficulty, max] of [["easy", 1000], ["normal", 1500], ["hard", 2000]] as const) {
      expect(parseSubmit(`beat_dodge:Dodge / Bopeebo / ${difficulty}|a|${max}`).ok).toBe(true);
      expect(parseSubmit(`beat_dodge:Dodge / Bopeebo / ${difficulty}|a|${max + 1}`)).toEqual({ ok: false, reason: "bad_score" });
    }
    expect(parseSubmit("beat_dodge|a|5")).toEqual({ ok: false, reason: "bad_table" }); // no plain table any more
    expect(parseSubmit("gritty_golf|a|25000").ok).toBe(true);
    expect(parseSubmit("gritty_golf|a|25001").ok).toBe(false);
    expect(parseSubmit("loop_lap|a|0").ok).toBe(true);
    expect(parseSubmit("sandbox|a|49600").ok).toBe(true);
    expect(parseSubmit("sandbox|a|49601")).toEqual({ ok: false, reason: "bad_score" });
    expect(parseSubmit("synthwave_city|a|1000000").ok).toBe(true);
    expect(parseSubmit("synthwave_city|a|1000001")).toEqual({ ok: false, reason: "bad_score" });
    expect(parseSubmit("synthwave_city|a|0").ok).toBe(true);
  });

  test("the score must be a plain whole number", () => {
    for (const bad of ["-1", "1.5", "1e3", "0x10", "abc", "", " 5", "5 ", "+5", "1234567890", "٣"])
      expect(parseSubmit(`loop_lap|a|${bad}`)).toEqual({ ok: false, reason: "bad_score" });
  });

  test("says what is wrong", () => {
    expect(parseSubmit("nope|a|1")).toEqual({ ok: false, reason: "bad_table" });
    expect(parseSubmit("loop_lap|a\u0001|1")).toEqual({ ok: false, reason: "bad_player" });
    expect(parseSubmit("loop_lap||1")).toEqual({ ok: false, reason: "bad_player" });
    expect(parseSubmit("loop_lap|a")).toEqual({ ok: false, reason: "bad_format" });
    expect(parseSubmit("loop_lap|a|1|2")).toEqual({ ok: false, reason: "bad_format" });
    expect(parseSubmit("")).toEqual({ ok: false, reason: "bad_format" });
  });

  test("one line only: a second line is not smuggled in", () => {
    expect(parseSubmit("loop_lap|a|1\nloop_lap|b|2")).toEqual({ ok: false, reason: "bad_format" });
    expect(parseSubmit("loop_lap|a|1\n\n").ok).toBe(false);
    expect(parseSubmit("loop_lap|a|1\rx").ok).toBe(false);
  });
});

describe("parseLimit", () => {
  test("defaults and clamps to 1..TOP_MAX", () => {
    expect(parseLimit(null)).toBe(TOP_MAX);
    expect(parseLimit("abc")).toBe(TOP_MAX);
    expect(parseLimit("-3")).toBe(TOP_MAX);
    expect(parseLimit("")).toBe(TOP_MAX);
    expect(parseLimit("0")).toBe(1);
    expect(parseLimit("1")).toBe(1);
    expect(parseLimit("20")).toBe(20);
    expect(parseLimit("999999")).toBe(TOP_MAX);
    expect(parseLimit("99999999999")).toBe(TOP_MAX);
  });
});

describe("tokens", () => {
  test("a new token is URL-safe, valid for the C client (1..63 of A-Za-z0-9_-) and different every time", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const t = newToken();
      expect(t).toMatch(/^[A-Za-z0-9_-]{32}$/);
      seen.add(t);
    }
    expect(seen.size).toBe(200);
  });

  test("hashToken is SHA-256 in hex", async () => {
    expect(await hashToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  test("bearerToken reads the header and nothing else", () => {
    expect(bearerToken("Bearer abc_DEF-123")).toBe("abc_DEF-123");
    expect(bearerToken("bearer abc")).toBe("abc"); // the scheme name is case-insensitive
    for (const bad of [null, "", "Bearer", "Bearer ", "Basic abc", "Bearer a b", "Bearer a\r\nX: 1", "abc", "Bearer " + "a".repeat(64)])
      expect(bearerToken(bad)).toBeNull();
  });
});

describe("answers", () => {
  test("have the format the C client parses", () => {
    expect(submitOk(3, 17)).toBe("ok|3|17\n");
    expect(errBody("bad_score")).toBe("err|bad_score\n");
    expect(topOk(0, [])).toBe("ok|0\n");
    expect(
      topOk(42, [
        { player: "ana", score: 900, updated_at: 1700000001 },
        { player: "budi", score: 800, updated_at: 1700000002 },
      ]),
    ).toBe("ok|42\n1|ana|900|1700000001\n2|budi|800|1700000002\n");
  });
});
