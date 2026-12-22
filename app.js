import { parsePlayerStats, filterRows, sortRows, decodeCsvResponse } from "./data.js";

const byId = (id) => document.getElementById(id);
const state = { seasons: [], rows: [], filtered: [], page: 0, sort: "points", direction: "desc", loading: false };
const pageSize = 100;
const statColumns = [
  "passing_yards", "passing_tds", "passing_interceptions", "rushing_yards", "rushing_tds",
  "receptions", "targets", "receiving_yards", "receiving_tds", "def_tackles_solo", "def_sacks", "fg_made",
];
const count = new Intl.NumberFormat();
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

async function fetchChecked(url) {
  const response = await fetch(url);
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Unable to load data (HTTP ${response.status}). ${detail}`);
  }
  return response;
}

async function fetchSeasons() {
  const response = await fetch("/api/seasons");
  if (response.ok) return response.json();
  if (response.status !== 404) {
    const detail = await response.text();
    throw new Error(`Unable to load data (HTTP ${response.status}). ${detail}`);
  }
  const cached = await fetchChecked("./data/seasons.json");
  return cached.json();
}

async function fetchSeasonCsv(season) {
  const response = await fetch(`/api/player-stats?season=${season}`);
  if (response.ok) return response.text();
  if (response.status !== 404) {
    const detail = await response.text();
    throw new Error(`Unable to load data (HTTP ${response.status}). ${detail}`);
  }
  return decodeCsvResponse(await fetchChecked(`./data/stats_player_week_${season}.csv.gz`));
}

function setStatus(message, error = false) {
  byId("status").textContent = message;
  byId("status").parentElement.classList.toggle("error", error);
  byId("retry").hidden = !error;
}

function populateSelect(id, values, label) {
  const select = byId(id);
  const previous = select.value;
  select.replaceChildren(new Option(label, ""), ...values.map((value) => new Option(String(value), String(value))));
  if (values.some((value) => String(value) === previous)) select.value = previous;
}

function renderPage() {
  const start = state.page * pageSize;
  const fragment = document.createDocumentFragment();
  for (const row of state.filtered.slice(start, start + pageSize)) {
    const tr = document.createElement("tr");
    const values = [
      row.player_display_name, row.position, row.team, row.season, row.week,
      row.season_type, row.opponent_team, ...statColumns.map((column) => row[column]),
      row[byId("scoring").value],
    ];
    values.forEach((value, index) => {
      const td = document.createElement("td");
      td.textContent = value === null ? "\u2014"
        : typeof value === "number" && index !== 3 ? number.format(value) : String(value);
      if (index === 0) td.title = `Player ID: ${row.player_id} | Game ID: ${row.game_id}`;
      tr.append(td);
    });
    fragment.append(tr);
  }
  if (!state.filtered.length) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 20;
    td.className = "empty";
    td.textContent = state.loading ? "Loading player game logs..." : "No game logs match these filters.";
    tr.append(td);
    fragment.append(tr);
  }
  byId("rows").replaceChildren(fragment);
  byId("page-info").textContent = state.filtered.length
    ? `${count.format(start + 1)}-${count.format(Math.min(start + pageSize, state.filtered.length))} of ${count.format(state.filtered.length)} game logs`
    : "0 game logs";
  byId("previous").disabled = state.loading || state.page === 0;
  byId("next").disabled = state.loading || start + pageSize >= state.filtered.length;
}

function applyFilters() {
  const filters = {
    search: byId("search").value, position: byId("position").value,
    team: byId("team").value, week: byId("week").value, seasonType: byId("season-type").value,
  };
  const sortKey = state.sort === "points" ? byId("scoring").value : state.sort;
  state.filtered = sortRows(filterRows(state.rows, filters), sortKey, state.direction);
  state.page = 0;
  document.querySelectorAll("[data-sort]").forEach((button) => {
    button.parentElement.setAttribute("aria-sort", button.dataset.sort === state.sort
      ? state.direction === "asc" ? "ascending" : "descending" : "none");
  });
  document.querySelector('[data-sort="points"]').textContent = byId("scoring").value === "fantasy_points_ppr" ? "PPR Pts" : "Standard Pts";
  if (!state.loading) setStatus(`${count.format(state.filtered.length)} matching game logs`);
  renderPage();
}

async function loadData() {
  state.loading = true;
  state.rows = [];
  state.filtered = [];
  state.page = 0;
  byId("summary").textContent = "Loading all players, not individual player requests...";
  byId("download-source").hidden = true;
  byId("season").disabled = true;
  for (const control of byId("filters").elements) control.disabled = true;
  document.querySelector(".table-scroll").setAttribute("aria-busy", "true");
  document.querySelectorAll("[data-sort]").forEach((button) => { button.disabled = true; });
  renderPage();
  try {
    const entries = byId("season").value === "all"
      ? state.seasons
      : state.seasons.filter((entry) => String(entry.season) === byId("season").value);
    if (!entries.length) throw new Error("No published seasons were selected.");
    const rows = [];
    for (const [index, entry] of entries.entries()) {
      setStatus(`Loading ${entry.season} - season ${index + 1} of ${entries.length}...`);
      const text = await fetchSeasonCsv(entry.season);
      const parsed = parsePlayerStats(text);
      for (const row of parsed) rows.push(row);
    }
    state.rows = rows;
    const unique = (key) => [...new Set(rows.map((row) => row[key]).filter((value) => value !== null && value !== ""))];
    populateSelect("position", unique("position").sort(), "All positions");
    populateSelect("team", unique("team").sort(), "All teams");
    populateSelect("week", unique("week").sort((a, b) => a - b), "All weeks");
    byId("summary").textContent = `${count.format(new Set(rows.map((row) => row.player_id)).size)} players / ${count.format(rows.length)} game logs / ${entries.length} season${entries.length === 1 ? "" : "s"}`;
    if (entries.length === 1) {
      byId("download-source").href = entries[0].url;
      byId("download-source").hidden = false;
    }
    state.loading = false;
    applyFilters();
  } catch (error) {
    console.error(error);
    setStatus(error.message, true);
    byId("summary").textContent = "Data could not be loaded. No partial results are displayed.";
    const cell = byId("rows").querySelector("td");
    if (cell) cell.textContent = "Unable to load game logs. Use Retry to try again.";
  } finally {
    state.loading = false;
    byId("season").disabled = false;
    for (const control of byId("filters").elements) control.disabled = !state.rows.length;
    document.querySelectorAll("[data-sort]").forEach((button) => { button.disabled = !state.rows.length; });
    document.querySelector(".table-scroll").setAttribute("aria-busy", "false");
  }
}

async function initialize() {
  setStatus("Loading published NFLverse seasons...");
  try {
    state.seasons = await fetchSeasons();
    if (!state.seasons.length) throw new Error("No NFLverse seasons are available.");
    byId("season").replaceChildren(
      ...state.seasons.map((entry) => new Option(String(entry.season), String(entry.season))),
      new Option(`All seasons (${state.seasons.at(-1).season}-${state.seasons[0].season})`, "all"),
    );
    await loadData();
  } catch (error) {
    console.error(error);
    setStatus(error.message, true);
    byId("summary").textContent = "Cannot connect to NFLverse. Start the local server and retry.";
  }
}

byId("season").addEventListener("change", loadData);
byId("filters").addEventListener("submit", (event) => event.preventDefault());
let searchTimer;
byId("search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(applyFilters, 150);
});
byId("filters").addEventListener("change", applyFilters);
byId("retry").addEventListener("click", () => state.seasons.length ? loadData() : initialize());
byId("previous").addEventListener("click", () => { state.page -= 1; renderPage(); });
byId("next").addEventListener("click", () => { state.page += 1; renderPage(); });
document.querySelectorAll("[data-sort]").forEach((button) => {
  button.addEventListener("click", () => {
    const key = button.dataset.sort;
    state.direction = state.sort === key && state.direction === "desc" ? "asc" : "desc";
    state.sort = key;
    applyFilters();
  });
});
initialize();
