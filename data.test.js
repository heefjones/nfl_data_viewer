import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { parsePlayerStats, filterRows, sortRows, decodeCsvResponse } from "./data.js";

const headers = [
  "player_id", "player_display_name", "position", "team", "opponent_team", "season_type", "game_id",
  "season", "week", "passing_yards", "passing_tds", "passing_interceptions", "rushing_yards",
  "rushing_tds", "receptions", "targets", "receiving_yards", "receiving_tds", "def_tackles_solo",
  "def_sacks", "fg_made", "fantasy_points", "fantasy_points_ppr",
];
function csvRow(overrides = {}) {
  const row = {
    player_id: "00-123", player_display_name: "Test Player", position: "WR", team: "KC",
    opponent_team: "BUF", season_type: "REG", game_id: "2025_01_BUF_KC", season: 2025,
    week: 1, ...Object.fromEntries(headers.slice(9).map((key) => [key, 0])), ...overrides,
  };
  return headers.map((key) => `"${String(row[key]).replaceAll('"', '""')}"`).join(",");
}
function fixture(...rows) {
  return `\uFEFF${headers.join(",")}\r\n${rows.join("\r\n")}\r\n`;
}

test("parses BOM, CRLF, commas, escaped quotes, and multiline fields", () => {
  const [row] = parsePlayerStats(fixture(csvRow({ player_display_name: 'Test, "Player"\nJr.', receptions: 3 })));
  assert.equal(row.player_display_name, 'Test, "Player"\nJr.');
  assert.equal(row.receptions, 3);
  assert.equal(row.player_id, "00-123");
});
test("preserves missing stats and rejects invalid data rather than showing zeros", () => {
  const [row] = parsePlayerStats(fixture(csvRow({ fantasy_points: "", fantasy_points_ppr: "NA" })));
  assert.equal(row.fantasy_points, null);
  assert.equal(row.fantasy_points_ppr, null);
  assert.throws(() => parsePlayerStats(fixture(csvRow({ week: "bad" }))), /invalid week/);
  assert.throws(() => parsePlayerStats("player_id\n123"), /missing columns/);
  assert.throws(() => parsePlayerStats(`${headers.join(",")}\n"unterminated`), /unterminated/);
  assert.throws(() => parsePlayerStats(`${headers.join(",")}\n1,2`), /row length/);
  assert.throws(() => parsePlayerStats(headers.join(",")), /no player game logs/);
});
test("filters across seasons by name or ID, position, team, week and game type", () => {
  const rows = parsePlayerStats(fixture(
    csvRow({ player_display_name: "Alpha", fantasy_points_ppr: 18 }),
    csvRow({ player_id: "00-456", player_display_name: "Beta", position: "DE", team: "BUF", week: 20, season_type: "POST" }),
    csvRow({ player_display_name: "Alpha", season: 2024 }),
  ));
  const base = { search: "", position: "", team: "", week: "", seasonType: "" };
  assert.equal(filterRows(rows, { ...base, search: " ALPHA " }).length, 2);
  assert.equal(filterRows(rows, { ...base, search: "00-456" }).length, 1);
  assert.equal(filterRows(rows, { ...base, position: "DE", team: "BUF", week: "20", seasonType: "POST" }).length, 1);
  assert.equal(filterRows(rows, { ...base, position: "WR", seasonType: "POST" }).length, 0);
});
test("sorts numerically with missing values last, without mutating source", () => {
  const rows = [{ fantasy_points_ppr: 2 }, { fantasy_points_ppr: null }, { fantasy_points_ppr: 15 }];
  assert.deepEqual(sortRows(rows, "fantasy_points_ppr", "desc").map((row) => row.fantasy_points_ppr), [15, 2, null]);
  assert.deepEqual(sortRows(rows, "fantasy_points_ppr", "asc").map((row) => row.fantasy_points_ppr), [2, 15, null]);
  assert.equal(rows[0].fantasy_points_ppr, 2);
});

test("decodes both plain and gzip CSV responses", async () => {
  const csv = "player_id,player_display_name\n00-123,Test Player\n";
  assert.equal(await decodeCsvResponse(new Response(csv)), csv);
  assert.equal(await decodeCsvResponse(new Response(gzipSync(csv))), csv);
});
