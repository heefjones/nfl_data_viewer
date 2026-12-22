#!/usr/bin/env node

import { gunzipSync } from "node:zlib";

const releaseUrl = "https://api.github.com/repos/nflverse/nflverse-data/releases/tags/stats_player";
const numericDimensions = new Set(["season", "week"]);
const sumFields = [
  "completions",
  "attempts",
  "passing_yards",
  "passing_tds",
  "passing_interceptions",
  "sacks_suffered",
  "sack_fumbles",
  "sack_fumbles_lost",
  "passing_2pt_conversions",
  "carries",
  "rushing_yards",
  "rushing_tds",
  "rushing_fumbles",
  "rushing_fumbles_lost",
  "rushing_2pt_conversions",
  "receptions",
  "targets",
  "receiving_yards",
  "receiving_tds",
  "receiving_fumbles",
  "receiving_fumbles_lost",
  "receiving_2pt_conversions",
  "special_teams_tds",
  "def_tackles_solo",
  "def_tackles_with_assist",
  "def_tackle_assists",
  "def_tackles_for_loss",
  "def_sacks",
  "def_fumbles_forced",
  "def_interceptions",
  "def_pass_defended",
  "def_tds",
  "def_safeties",
  "def_punt_blocks",
  "def_pat_blocks",
  "def_fg_blocks",
  "def_2pt_atts",
  "def_2pt_made",
  "fumble_recovery_tds",
  "fumbles_forced_by_opp",
  "fumbles_lost_total",
  "fg_made",
  "fg_att",
  "fg_missed",
  "pat_made",
  "pat_att",
  "pat_missed",
  "gwfg_made",
  "gwfg_att",
  "fantasy_points",
  "fantasy_points_ppr",
];

async function request(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "NFL-Fantasy-Importer",
      Accept: "application/vnd.github+json, application/octet-stream",
    },
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    throw new Error(`NFLverse request failed (HTTP ${response.status}): ${url}`);
  }
  return response;
}

function normalizeValue(header, value) {
  if (value === "" || value === "NA" || value === "NaN") return null;
  if (numericDimensions.has(header) || /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(value)) {
    const number = Number(value);
    if (Number.isFinite(number)) return number;
  }
  return value;
}

export function parseCsv(text) {
  const rows = [];
  let headers;
  let record = [];
  let field = "";
  let quoted = false;
  let atFieldStart = true;

  const finishRecord = () => {
    record.push(field);
    field = "";
    atFieldStart = true;
    if (record.length === 1 && record[0] === "") {
      record = [];
      return;
    }
    if (!headers) {
      headers = record.map((name) => name.replace(/^\uFEFF/, ""));
    } else {
      if (record.length !== headers.length) {
        throw new Error(`CSV row ${rows.length + 2} has ${record.length} fields; expected ${headers.length}.`);
      }
      rows.push(Object.fromEntries(
        headers.map((header, index) => [header, normalizeValue(header, record[index])]),
      ));
    }
    record = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (quoted || atFieldStart) {
        quoted = !quoted;
        atFieldStart = false;
      } else {
        throw new Error("CSV contains an invalid quote.");
      }
    } else if (!quoted && character === ",") {
      record.push(field);
      field = "";
      atFieldStart = true;
    } else if (!quoted && (character === "\n" || character === "\r")) {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      finishRecord();
    } else {
      field += character;
      atFieldStart = false;
    }
  }
  if (quoted) throw new Error("CSV contains an unterminated quoted field.");
  if (field || record.length) finishRecord();
  if (!headers) throw new Error("CSV contains no header row.");
  return rows;
}

export async function getAvailableSeasons() {
  const release = await (await request(releaseUrl)).json();
  const seasons = [];
  for (let page = 1; ; page += 1) {
    const assets = await (await request(`${release.assets_url}?per_page=100&page=${page}`)).json();
    for (const asset of assets) {
      const match = /^stats_player_week_(\d{4})\.csv\.gz$/.exec(asset.name);
      if (match) {
        seasons.push({
          season: Number(match[1]),
          url: asset.browser_download_url,
          updatedAt: asset.updated_at,
        });
      }
    }
    if (assets.length < 100) break;
  }
  seasons.sort((a, b) => a.season - b.season);
  if (!seasons.length) throw new Error("NFLverse published no weekly player-stat files.");
  return seasons;
}

export async function loadSeason(seasonOrEntry) {
  const entry = typeof seasonOrEntry === "object"
    ? seasonOrEntry
    : (await getAvailableSeasons()).find((candidate) => candidate.season === Number(seasonOrEntry));
  if (!entry) throw new Error(`No NFLverse season is available for ${seasonOrEntry}.`);

  const bytes = Buffer.from(await (await request(entry.url)).arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    throw new Error(`NFLverse returned an invalid gzip file for ${entry.season}.`);
  }
  const rows = parseCsv(gunzipSync(bytes).toString("utf8"));
  for (const row of rows) {
    if (row.season !== entry.season) {
      throw new Error(`NFLverse ${entry.season} file contains a row for season ${row.season}.`);
    }
  }
  return rows;
}

export async function* iterateRecords({
  seasons = "all",
  seasonTypes = ["REG", "POST"],
  catalog,
} = {}) {
  const available = catalog ?? await getAvailableSeasons();
  const selected = seasons === "all"
    ? new Set(available.map((entry) => entry.season))
    : new Set((Array.isArray(seasons) ? seasons : String(seasons).split(",")).map(Number));
  const types = new Set(seasonTypes);
  const entries = available.filter((entry) => selected.has(entry.season));
  if (!entries.length) throw new Error("No requested seasons are available from NFLverse.");
  if (entries.length !== selected.size) {
    const missing = [...selected].filter((season) => !entries.some((entry) => entry.season === season));
    throw new Error(`NFLverse seasons not available: ${missing.join(", ")}.`);
  }

  for (const entry of entries) {
    for (const row of await loadSeason(entry)) {
      if (types.has(row.season_type)) yield row;
    }
  }
}

function addNumber(target, key, value) {
  if (value !== null && typeof value === "number") target[key] = (target[key] ?? 0) + value;
}

function addAggregateRecord(groups, row, scoring) {
  const key = `${row.player_id}|${row.season}|${row.season_type}`;
  let aggregate = groups.get(key);
  if (!aggregate) {
    aggregate = {
      player_id: row.player_id,
      player_name: row.player_name ?? null,
      player_display_name: row.player_display_name ?? null,
      season: row.season,
      season_type: row.season_type,
      position: row.position ?? null,
      teams: [],
      games_played: 0,
    };
    for (const field of sumFields) aggregate[field] = 0;
    groups.set(key, aggregate);
  }
  if (row.team && !aggregate.teams.includes(row.team)) aggregate.teams.push(row.team);
  aggregate.games_played += 1;
  for (const field of sumFields) addNumber(aggregate, field, row[field]);
  if (scoring) {
    aggregate.custom_fantasy_points = (aggregate.custom_fantasy_points ?? 0)
      + Object.entries(scoring).reduce(
        (total, [field, points]) => total + ((typeof row[field] === "number" ? row[field] : 0) * points),
        0,
      );
  }
}

function finishAggregates(groups) {
  return [...groups.values()].map((row) => ({
    ...row,
    teams: row.teams.sort(),
    custom_fantasy_points: row.custom_fantasy_points === undefined
      ? undefined
      : Number(row.custom_fantasy_points.toFixed(4)),
  }));
}

export function aggregateSeasonRecords(records, { scoring } = {}) {
  const groups = new Map();
  for (const row of records) addAggregateRecord(groups, row, scoring);
  return finishAggregates(groups);
}

export async function aggregateSeasonStream(records, { scoring } = {}) {
  const groups = new Map();
  for await (const row of records) addAggregateRecord(groups, row, scoring);
  return finishAggregates(groups);
}

function csvCell(value) {
  if (value === null || value === undefined) return "";
  const text = Array.isArray(value) ? value.join("|") : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function recordsToCsv(records) {
  if (!records.length) return "";
  const headers = [...new Set(records.flatMap((record) => Object.keys(record)))];
  return `${headers.join(",")}\r\n${records
    .map((record) => headers.map((header) => csvCell(record[header])).join(","))
    .join("\r\n")}\r\n`;
}

function parseArguments(arguments_) {
  const options = { seasons: "all", seasonTypes: ["REG", "POST"], format: "ndjson", aggregate: false };
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    const next = () => {
      if (arguments_[index + 1] === undefined) throw new Error(`Missing value for ${argument}.`);
      index += 1;
      return arguments_[index];
    };
    if (argument === "--season" || argument === "--seasons") options.seasons = next();
    else if (argument === "--season-type") options.seasonTypes = next().split(",");
    else if (argument === "--format") options.format = next();
    else if (argument === "--scoring") options.scoring = JSON.parse(next());
    else if (argument === "--aggregate") options.aggregate = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else throw new Error(`Unknown argument: ${argument}`);
  }
  if (!["json", "ndjson", "csv"].includes(options.format)) {
    throw new Error("--format must be json, ndjson, or csv.");
  }
  if (options.scoring && (typeof options.scoring !== "object" || Array.isArray(options.scoring))) {
    throw new Error("--scoring must be a JSON object of stat fields and point multipliers.");
  }
  if (options.scoring && Object.values(options.scoring).some(
    (points) => typeof points !== "number" || !Number.isFinite(points),
  )) {
    throw new Error("Every scoring multiplier must be a finite number.");
  }
  return options;
}

const help = `Usage:
  node nfl-fantasy-importer.mjs --season 2025 --format ndjson
  node nfl-fantasy-importer.mjs --seasons 2024,2025 --aggregate --format json
  node nfl-fantasy-importer.mjs --season all --aggregate --season-type REG --format csv

Options:
  --season, --seasons   One season, comma-separated seasons, or "all"
  --season-type         REG, POST, or comma-separated values (default: REG,POST)
  --aggregate           Emit one row per player/season/season type
  --scoring             JSON stat multipliers, usable with --aggregate
  --format              ndjson (default), json, or csv
  -h, --help            Show this help

Library exports:
  getAvailableSeasons, loadSeason, iterateRecords, aggregateSeasonRecords,
  aggregateSeasonStream, parseCsv, recordsToCsv
`;

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(help);
    return;
  }
  const records = iterateRecords(options);
  if (options.aggregate) {
    const output = await aggregateSeasonStream(records, options);
    process.stdout.write(options.format === "json"
      ? `${JSON.stringify(output)}\n`
      : options.format === "csv"
        ? recordsToCsv(output)
        : output.map((record) => JSON.stringify(record)).join("\n") + (output.length ? "\n" : ""));
    return;
  }
  if (options.format === "ndjson") {
    for await (const record of records) process.stdout.write(`${JSON.stringify(record)}\n`);
    return;
  }

  let headers;
  let first = true;
  if (options.format === "json") process.stdout.write("[");
  for await (const record of records) {
    if (options.format === "json") {
      process.stdout.write(`${first ? "" : ","}${JSON.stringify(record)}`);
    } else {
      if (!headers) {
        headers = Object.keys(record);
        process.stdout.write(`${headers.join(",")}\r\n`);
      }
      process.stdout.write(`${headers.map((header) => csvCell(record[header])).join(",")}\r\n`);
    }
    first = false;
  }
  if (options.format === "json") process.stdout.write("]\n");
}

const isMain = process.argv[1]
  && import.meta.url === new URL(`file:///${process.argv[1].replaceAll("\\", "/")}`).href;
if (isMain) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
