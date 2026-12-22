# NFL Data Viewer

A minimal, framework-free HTML/CSS/JavaScript viewer for NFLverse's precomputed
player game logs. Requires Node.js 22 or newer; no npm dependencies or build step.

## Run

```sh
npm run data
npm start
```

Open http://127.0.0.1:3000. Do not open the HTML file directly: the browser needs
the local server for module loading and same-origin data requests.

The viewer can also use a generic local static/preview server after `npm run data`.
If that server does not provide the Node API endpoints, the browser loads the
cached manifest and decompresses the cached gzip CSV files from `data/`.

If Windows PowerShell blocks `npm.ps1`, use `npm.cmd` instead of `npm`, or run
`node server.mjs --download-all` and `node server.mjs` directly.

`npm run data` discovers and downloads **every published season** of weekly player
stats, starting in 1999. Each compressed CSV contains **all players with recorded
stats in that season**, across all positions, regular season and postseason.
There are no per-player downloads. Files are cached in `data/` (excluded from git);
run the command again to refresh both the published season list and the data.
An interrupted download does not replace an existing cached season file.

You can also run `npm start` without the download step: missing files are fetched
on demand. The viewer initially loads the latest published season. Select
**All seasons** to query game logs across the entire available history.
All-seasons loading uses more browser memory and takes longer.

Filter by name/player ID, position, team, week, and season type. Sort by player,
season, week, or fantasy points. Results are paginated in groups of 100.
The original compressed files retain every source column; the basic table shows
a useful subset. No season totals or custom scoring are calculated.

## NFLverse library functions

The libraries load the same precomputed data; we do not need R or Python to
fetch it for this JavaScript app.

R ([nflreadr documentation](https://nflreadr.nflverse.com/reference/load_player_stats.html)):

```r
nflreadr::load_player_stats(seasons = TRUE, summary_level = "week")
nflreadr::load_player_stats(seasons = 2025, summary_level = "week")
```

Python ([nflreadpy source](https://github.com/nflverse/nflreadpy/blob/main/src/nflreadpy/load_stats.py)):

```python
import nflreadpy as nfl

games = nfl.load_player_stats(seasons=True, summary_level="week")
```

`week` gives game-by-game player rows, including a `game_id`. `reg`, `post`,
and `reg+post` are season summaries, not game logs. Available history starts
in 1999. A missing player/game row is not proof of zero fantasy production:
this is a statistics dataset, not a complete player participation ledger.
For roster coverage use `load_rosters()` / `load_players()`; for play-level
analysis use `load_pbp()`.

Source files:
https://github.com/nflverse/nflverse-data/releases/tag/stats_player

Filename pattern: `stats_player_week_<season>.csv.gz`.
The older `player_stats` release is not the current combined-stat loader source.
PPR and standard points use NFLverse's supplied columns. These values do not
constitute kicker or IDP scoring. Null numeric fields display as a dash, not zero.
Current-season files can be incomplete and NFLverse can revise past data.

## Integration

- `index.html`, `styles.css`, and `app.js`: presentation in a `.viewer` wrapper.
- `data.js`: CSV parsing, filtering, sorting, independent of the DOM.
- `nflverse.mjs`: source discovery and compressed disk cache.
- `server.mjs`: local-only static server and two read-only endpoints:
  - `GET /api/seasons`: published seasons and source URLs/update timestamps.
  - `GET /api/player-stats?season=2025`: full CSV (gzip transport).

GitHub release downloads do **not** allow direct browser cross-origin fetching.
When integrating, replace the two API URLs with your app's same-origin backend
or host the cached CSVs alongside your app. Do not use a public CORS proxy.
The local helper is for development, not a production deployment.

## Tests

```sh
npm test
```
