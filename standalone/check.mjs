import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "./server.mjs";
import { PART } from "../shared/room.mjs";
test("两个独立会话的观影、文件共享和离开重连", async t => {
  if (process.env.SAMEFRAME_TEST_WORKER === "1") {
    const {
      Miniflare
    } = await import("miniflare");
    const source = await readFile(new URL("../shared/room.mjs", import.meta.url), "utf8");
    const mf = new Miniflare({
      modules: [{
        type: "ESModule",
        path: "test-worker.mjs",
        contents: "import {api} from './room.mjs'; export default {fetch:api}"
      }, {
        type: "ESModule",
        path: "room.mjs",
        contents: source
      }, {
        type: "ESModule",
        path: "bilibili.mjs",
        contents: await readFile(new URL("../shared/bilibili.mjs", import.meta.url), "utf8")
      }],
      compatibilityDate: "2025-12-01",
      d1Databases: ["DB"],
      r2Buckets: ["BUCKET"]
    });
    t.after(() => mf.dispose());
    const db = await mf.getD1Database("DB");
    await db.exec("CREATE TABLE rooms(id TEXT PRIMARY KEY,version INTEGER NOT NULL,expires INTEGER NOT NULL,data TEXT NOT NULL)");
    await runSuite(t, "http://room.test", (url, options) => mf.dispatchFetch(url, options));
    return;
  }
  const dir = await mkdtemp(path.join(tmpdir(), "sameframe-qa-"));
  const server = await createServer(dir);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await rm(dir, {
      recursive: true,
      force: true
    });
  });
  const base = "http://127.0.0.1:" + server.address().port;
  await runSuite(t, base);
});
async function runSuite(t, base, fetch = globalThis.fetch) {
  const A = "a".repeat(32),
    B = "b".repeat(32),
    C = "c".repeat(32);
  async function call(peer, route, method = "GET", data, status = 200) {
    const headers = {
      "X-Viewer": peer
    };
    let body;
    if (data instanceof Uint8Array) body = data;else if (data !== undefined) {
      body = JSON.stringify(data);
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(base + route, {
      method,
      headers,
      body
    });
    const s = await res.json();
    assert.equal(res.status, status, JSON.stringify(s));
    return s;
  }
  const created = await call(A, "/api/rooms", "POST", undefined, 201);
  const key = "/api/rooms/" + created.id;
  let s = created;
  await t.test("座位上限与同会话重新加入", async () => {
    const joined = await call(B, key + "/join", "POST");
    assert.equal(joined.people.length, 2);
    assert.equal((await call(B, key + "/join", "POST")).people.length, 2);
    await call(C, key + "/join", "POST", undefined, 409);
  });
  await t.test("双方轮流播放、暂停和跳播，同时操作按修订号处理", async () => {
    const control = (peer, r, playing, position, status = 200) => call(peer, key + "/command", "POST", {
      mediaId: r.media.id,
      revision: r.clock.revision,
      position,
      playing
    }, status);
    s = await control(A, s, true, 0);
    assert.equal((await call(B, key)).clock.playing, true);
    s = await control(B, s, false, 7.25);
    assert.deepEqual((await call(A, key)).clock, s.clock);
    const prior = s;
    s = await control(A, s, false, 19.5);
    assert.equal((await call(B, key)).clock.position, 19.5);
    await control(B, prior, true, 0, 409);
    const input = {
      mediaId: s.media.id,
      revision: s.clock.revision,
      position: 9,
      playing: false
    };
    const attempts = await Promise.all([A, B].map(peer => fetch(base + key + "/command", {
      method: "POST",
      headers: {
        "X-Viewer": peer,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(input)
    })));
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
    s = await call(A, key);
  });
  await t.test("在线视频地址与双端选片状态", async () => {
    await call(A, key + "/source", "POST", {
      kind: "url",
      url: "https://www.bilibili.com/video/demo",
      mediaId: s.media.id
    }, 400);
    s = await call(A, key + "/source", "POST", {
      kind: "url",
      url: "https://example.com/movie.mp4",
      title: "测试影片",
      mediaId: s.media.id
    });
    assert.equal((await call(B, key)).media.url, "https://example.com/movie.mp4");
    s = await call(B, key + "/source", "POST", {
      kind: "twin",
      fingerprint: "d".repeat(64),
      size: 1234,
      title: "同一文件.mp4",
      mediaId: s.media.id
    });
    assert.deepEqual((await call(A, key)).media, s.media);
    assert.equal(s.clock.playing, false);
  });
  await t.test("共享文件跨分片上传、字节校验、范围跳播与换片清理", async () => {
    const mp4 = await readFile(new URL("../public/film/afterglow.mp4", import.meta.url));
    const bytes = new Uint8Array(PART + mp4.length);
    bytes.set(mp4);
    bytes.set(mp4, PART);
    const u = await call(A, key + "/upload", "POST", {
      title: "sample.mp4",
      size: bytes.length,
      mediaId: s.media.id
    });
    const path = key + "/upload/" + u.id;
    await call(B, path + "/1", "PUT", new Uint8Array(1), 404);
    await call(A, path + "/1", "PUT", new Uint8Array(1), 400);
    const parts = [];
    for (let i = 0; i < 2; i++) parts.push(await call(A, path + "/" + (i + 1), "PUT", bytes.subarray(i * PART, (i + 1) * PART)));
    s = await call(A, path + "/finish", "POST", {
      parts
    });
    const remote = (await call(B, key)).media;
    assert.equal(remote.kind, "upload");
    const res = await fetch(base + remote.url, {
      headers: {
        Range: "bytes=" + (PART - 1) + "-" + (PART + 6)
      }
    });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("content-range"), "bytes " + (PART - 1) + "-" + (PART + 6) + "/" + bytes.length);
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), bytes.subarray(PART - 1, PART + 7));
    const tail = await fetch(base + remote.url, {
      headers: {
        Range: "bytes=-16"
      }
    });
    assert.deepEqual(new Uint8Array(await tail.arrayBuffer()), bytes.slice(-16));
    assert.equal((await fetch(base + remote.url, {
      method: "HEAD"
    })).headers.get("content-length"), String(bytes.length));
    assert.equal((await fetch(base + remote.url, {
      headers: {
        Range: "bytes=" + bytes.length + "-"
      }
    })).status, 416);
    s = await call(B, key + "/source", "POST", {
      kind: "demo",
      mediaId: remote.id
    });
    assert.equal((await fetch(base + remote.url)).status, 404);
  });
  await t.test("取消未完成上传与离开后再入座", async () => {
    const u = await call(A, key + "/upload", "POST", {
      title: "new.mp4",
      size: 1024,
      mediaId: s.media.id
    });
    await call(A, key + "/upload/" + u.id, "DELETE");
    await call(B, key + "/leave", "POST");
    await call(B, key, "GET", undefined, 403);
    assert.equal((await call(A, key)).people.length, 1);
    assert.equal((await call(B, key + "/join", "POST")).people.length, 2);
    await call(B, key + "/leave", "POST");
    await call(A, key + "/leave", "POST");
  });
}
