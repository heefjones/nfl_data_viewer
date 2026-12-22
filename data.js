const numberFields = [
  "season", "week", "passing_yards", "passing_tds", "passing_interceptions",
  "rushing_yards", "rushing_tds", "receptions", "targets", "receiving_yards",
  "receiving_tds", "def_tackles_solo", "def_sacks", "fg_made",
  "fantasy_points", "fantasy_points_ppr",
];
const textFields = [
  "player_id", "player_display_name", "position", "team", "opponent_team",
  "season_type", "game_id",
];
const requiredFields = [...textFields, ...numberFields];

export function parsePlayerStats(text) {
  const rows = [];
  let headers;
  let columns;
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
      const missing = requiredFields.filter((name) => !headers.includes(name));
      if (missing.length) throw new Error(`NFLverse CSV is missing columns: ${missing.join(", ")}`);
      columns = requiredFields.map((name) => ({
        name, index: headers.indexOf(name), numeric: numberFields.includes(name),
      }));
    } else {
      if (record.length !== headers.length) throw new Error("NFLverse CSV has an invalid row length.");
      const row = {};
      for (const { name, index, numeric } of columns) {
        const value = record[index];
        if (numeric) {
          row[name] = value === "" || value === "NA" ? null : Number(value);
          if (row[name] !== null && !Number.isFinite(row[name])) {
            throw new Error(`NFLverse CSV has an invalid ${name} value.`);
          }
        } else {
          row[name] = value;
        }
      }
      rows.push(row);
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
        throw new Error("NFLverse CSV has an invalid quote.");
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
  if (quoted) throw new Error("NFLverse CSV has an unterminated quoted field.");
  if (field || record.length) finishRecord();
  if (!headers || !rows.length) throw new Error("NFLverse CSV contains no player game logs.");
  return rows;
}

export function filterRows(rows, filters) {
  const query = filters.search.trim().toLowerCase();
  return rows.filter((row) =>
    (!query || row.player_display_name.toLowerCase().includes(query) || row.player_id.includes(query)) &&
    (!filters.position || row.position === filters.position) &&
    (!filters.team || row.team === filters.team) &&
    (!filters.week || row.week === Number(filters.week)) &&
    (!filters.seasonType || row.season_type === filters.seasonType)
  );
}

export function sortRows(rows, key, direction) {
  return [...rows].sort((a, b) => {
    if (a[key] === null && b[key] === null) return 0;
    if (a[key] === null) return 1;
    if (b[key] === null) return -1;
    const result = typeof a[key] === "number"
      ? a[key] - b[key]
      : String(a[key]).localeCompare(String(b[key]));
    return direction === "asc" ? result : -result;
  });
}

export async function decodeCsvResponse(response) {
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot decompress cached NFLverse data. Run npm start instead.");
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}
