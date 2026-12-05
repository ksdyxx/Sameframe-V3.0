// Node 22.13+, no external packages. Start from any directory.
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile, rename, rm, stat, open, readdir } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {createBiliLogin} from "../shared/bili-login.mjs";
import {createRelay} from "../shared/range-relay.mjs";
import {createVoice} from "../shared/voice.mjs";
import {createCast} from "../shared/cast.mjs";
import { api } from "../shared/room.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4"
};
function database(file) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY,version INTEGER NOT NULL,expires INTEGER NOT NULL,data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS rooms_expiry ON rooms(expires)");
  return {
    close: () => db.close(),
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        bind(...args) {
          return {
            first: async () => stmt.get(...args),
            all: async () => ({
              results: stmt.all(...args)
            }),
            run: async () => ({
              meta: stmt.run(...args)
            })
          };
        }
      };
    }
  };
}
function files(dir) {
  const location = key => path.join(dir, "objects", key);
  function multipart(key, uploadId) {
    const tmp = path.join(dir, "parts", uploadId);
    return {
      uploadId,
      async uploadPart(partNumber, bytes) {
        const etag = createHash("sha256").update(bytes).digest("hex"),
          name = path.join(tmp, partNumber + "-" + etag),
          temp = name + "-" + randomUUID();
        await writeFile(temp, bytes);
        await rename(temp, name);
        return {
          partNumber,
          etag
        };
      },
      async complete(parts) {
        const dest = location(key);
        await mkdir(path.dirname(dest), {
          recursive: true
        });
        const pending = path.join(tmp, "complete-" + randomUUID()),
          file = await open(pending, "wx");
        try {
          for (const part of parts) {
            if (!/^[0-9a-f]{64}$/.test(part.etag)) throw new Error("Invalid part checksum");
            await file.writeFile(await readFile(path.join(tmp, part.partNumber + "-" + part.etag)));
          }
        } finally {
          await file.close();
        }
        await rename(pending, dest);
        await rm(tmp, {
          recursive: true,
          force: true
        });
      },
      abort: () => rm(tmp, {
        recursive: true,
        force: true
      })
    };
  }
  return {
    async createMultipartUpload(key) {
      const n = randomUUID();
      await mkdir(path.join(dir, "parts", n), {
        recursive: true
      });
      return multipart(key, n);
    },
    resumeMultipartUpload: multipart,
    delete: async key => {
      await rm(location(key), {
        force: true
      });
    },
    async get(key, {
      range
    }) {
      const file = location(key);
      try {
        await stat(file);
      } catch {
        return null;
      }
      return {
        body: Readable.toWeb(createReadStream(file, {
          start: range.offset,
          end: range.offset + range.length - 1
        }))
      };
    }
  };
}
const assets = new Map(["/dash-player.mjs", "/playback-health.mjs", "/sync-policy.mjs", "/screen.js", "/screen.css", "/mark.svg", "/film/afterglow.jpg", "/film/afterglow.mp4"].map(url => [url, path.join(root, "public", url)]));
assets.set("/cast", path.join(root, "shared/cast.html"));
assets.set("/cast.js", path.join(root, "public/cast.js"));
assets.set("/cast-profile.mjs", path.join(root, "public/cast-profile.mjs"));
assets.set("/cast.css", path.join(root, "public/cast.css"));
assets.set("/", path.join(root, "shared/home.html"));
assets.set("/watch", path.join(root, "shared/screen.html"));
for(const f of ["cute.css","home.js","social.mjs","library.mjs","voice-client.mjs"]) assets.set("/"+f,path.join(root,"public",f));
for (const name of await readdir(path.join(root,"public/icons"))) if(/^[a-z-]+\.svg$/.test(name)) assets.set("/icons/"+name,path.join(root,"public/icons",name));
async function staticFile(req, pathname) {
  const file = assets.get(pathname);
  if (!file) return new Response("Not found", {
    status: 404
  });
  const size = (await stat(file)).size;
  let start = 0,
    end = size - 1,
    status = 200;
  const headers = {
    "Content-Type": types[path.extname(file)],
    "Referrer-Policy": "no-referrer",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": /\.(html|mjs|js|css)$/.test(file) ? "no-store" : "public, max-age=3600",
    "X-Sameframe-Version": "3.0"
  };
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || !m[1] && !m[2]) return new Response(null, {
      status: 416,
      headers: {
        "Content-Range": "bytes */" + size
      }
    });
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
    if (start > end) return new Response(null, {
      status: 416,
      headers: {
        "Content-Range": "bytes */" + size
      }
    });
    headers["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
    status = 206;
  }
  headers["Content-Length"] = String(end - start + 1);
  return new Response(req.method === "HEAD" ? null : Readable.toWeb(createReadStream(file, {
    start,
    end
  })), {
    status,
    headers
  });
}
export async function createServer(dir = process.env.DATA_DIR || path.join(root, "data"), options = {}) {
  await mkdir(dir, {
    recursive: true
  });
  const iceServers=process.env.CAST_ICE_SERVERS?JSON.parse(process.env.CAST_ICE_SERVERS):undefined;
  const voice=createVoice({iceServers});
  const env = {
    VOICE:voice,
    DB: database(path.join(dir, "rooms.sqlite")),
    BUCKET: files(dir),
    BILI_FETCH: options.biliFetch,
    BILI_LOGIN: createBiliLogin(options.loginFetch),
    BILI_TRUST_HTTPS: process.env.TRUST_HTTPS_PROXY === "1",
    RELAY: createRelay(options.relayFetch)
  };
  const cast = createCast({iceServers,voice});
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://" + req.headers.host);
      let response;
      if (url.pathname.startsWith("/api/")) {
        const controller = new AbortController();
        res.once("close", () => controller.abort());
        const options = {
          signal: controller.signal,
          method: req.method,
          headers: req.headers
        };
        if (!["GET", "HEAD"].includes(req.method)) {
          options.body = Readable.toWeb(req);
          options.duplex = "half";
        }
        response = url.pathname.startsWith("/api/cast/") ? await cast(new Request(url, options)) : await api(new Request(url, options), env);
      } else if (req.method === "GET" || req.method === "HEAD") {
        response = await staticFile(req, url.pathname);
      } else response = new Response(null, {
        status: 405
      });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) await pipeline(Readable.fromWeb(response.body), res);else res.end();
    } catch (e) {
      if (res.destroyed) return;
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.on("close", () => env.DB.close());
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 8800),
    host = process.env.HOST || "0.0.0.0";
  const server = await createServer();
  server.on("error", e => { console.error(e.code === "EADDRINUSE" ? "Port " + port + " is already in use. Stop the other server or choose another PORT." : e); process.exitCode = 1; server.close(); });
  server.listen(port, host, () => console.log("Sameframe V3.0 Cozy Cinema - http://localhost:" + server.address().port));
}
