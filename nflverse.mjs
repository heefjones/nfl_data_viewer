import { mkdir, readFile, writeFile, rename, stat, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

export const dataDirectory = fileURLToPath(new URL("./data/", import.meta.url));
const releaseUrl = "https://api.github.com/repos/nflverse/nflverse-data/releases/tags/stats_player";
const pending = new Map();

async function request(url) {
  const response = await fetch(url, {
    headers: { "User-Agent": "NFL-Data-Viewer", Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    throw new Error(`NFLverse request failed (HTTP ${response.status}): ${url}`);
  }
  return response;
}

export async function getSeasons({ refresh = false } = {}) {
  const manifestPath = join(dataDirectory, "seasons.json");
  if (!refresh) {
    try {
      return JSON.parse(await readFile(manifestPath, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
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
  if (!seasons.length) throw new Error("NFLverse published no weekly player-stat files.");
  seasons.sort((a, b) => b.season - a.season);
  await mkdir(dataDirectory, { recursive: true });
  await writeFile(manifestPath, JSON.stringify(seasons, null, 2));
  return seasons;
}

export async function getSeasonFile(entry, { refresh = false } = {}) {
  if (pending.has(entry.season)) return pending.get(entry.season);
  const download = (async () => {
    const path = join(dataDirectory, `stats_player_week_${entry.season}.csv.gz`);
    if (!refresh) {
      try {
        await stat(path);
        return path;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    await mkdir(dataDirectory, { recursive: true });
    const response = await request(entry.url);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
      throw new Error(`NFLverse returned an invalid gzip file for ${entry.season}.`);
    }
    const temporaryPath = `${path}.tmp`;
    try {
      await writeFile(temporaryPath, bytes);
      await rename(temporaryPath, path);
    } catch (error) {
      await unlink(temporaryPath).catch((cleanupError) => {
        if (cleanupError.code !== "ENOENT") console.error("Could not clean download:", cleanupError);
      });
      throw error;
    }
    return path;
  })();
  pending.set(entry.season, download);
  try {
    return await download;
  } finally {
    pending.delete(entry.season);
  }
}
