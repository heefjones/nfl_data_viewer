import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { getSeasons, getSeasonFile } from "./nflverse.mjs";

const staticFiles = new Map([
  ["/", ["index.html", "text/html"]],
  ["/index.html", ["index.html", "text/html"]],
  ["/styles.css", ["styles.css", "text/css"]],
  ["/app.js", ["app.js", "text/javascript"]],
  ["/data.js", ["data.js", "text/javascript"]],
]);

if (process.argv.includes("--download-all")) {
  const seasons = await getSeasons({ refresh: true });
  for (const entry of seasons) {
    await getSeasonFile(entry, { refresh: true });
    console.log(`Downloaded ${entry.season}: all players, all available games.`);
  }
  console.log(`Ready: ${seasons.length} seasons (${seasons.at(-1).season}-${seasons[0].season}).`);
} else {
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== "GET") {
        res.writeHead(405, { Allow: "GET" }).end("Method not allowed");
        return;
      }
      const url = new URL(req.url, "http://localhost");
      if (url.pathname === "/api/seasons") {
        const seasons = await getSeasons();
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(seasons));
      } else if (url.pathname === "/api/player-stats") {
        const seasons = await getSeasons();
        const entry = seasons.find((item) => String(item.season) === url.searchParams.get("season"));
        if (!entry) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Choose a published NFLverse season." }));
          return;
        }
        const path = await getSeasonFile(entry);
        const info = await stat(path);
        res.writeHead(200, {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Encoding": "gzip",
          "Content-Length": info.size,
          "Cache-Control": "no-cache",
        });
        await pipeline(createReadStream(path), res);
      } else if (staticFiles.has(url.pathname)) {
        const [filename, type] = staticFiles.get(url.pathname);
        const content = await readFile(new URL(filename, import.meta.url));
        res.writeHead(200, { "Content-Type": `${type}; charset=utf-8` });
        res.end(content);
      } else {
        res.writeHead(404).end("Not found");
      }
    } catch (error) {
      console.error(error);
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: error.message }));
      } else {
        res.destroy(error);
      }
    }
  });
  server.on("error", (error) => {
    console.error("Cannot start NFL Data Viewer:", error.message);
    process.exitCode = 1;
  });
  server.listen(Number(process.env.PORT || 3000), "127.0.0.1", () => {
    console.log(`NFL Data Viewer: http://127.0.0.1:${server.address().port}`);
  });
}
