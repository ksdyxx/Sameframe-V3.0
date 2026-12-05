import {resolveVideo, resolveStream} from "./bilibili.mjs";
// Shared by the hosted Worker and the standalone Node server.
const DAY = 86_400_000;
const LEASE = 45_000;
export const PART = 8 * 1024 * 1024;
export const MAX_FILE = 2 * 1024 ** 3;
const id = () => crypto.randomUUID().replaceAll("-", "");
const validId = value => typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
const now = () => Date.now();
const demo = () => ({
  kind: "demo",
  title: "暮色回声",
  url: "/film/afterglow.mp4",
  id: id()
});
const fail = (code, message) => {
  throw Object.assign(new Error(message), {
    code
  });
};
const json = (body, status = 200) => Response.json(body, {
  status,
  headers: {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer"
  }
});
function clock() {
  return {
    playing: false,
    position: 0,
    at: now(),
    revision: 0
  };
}
function active(room) {
  return room.peers.filter(p => now() - p.seen < LEASE);
}
function member(room, peer) {
  if (!active(room).some(p => p.id === peer)) fail(403, "座位已释放，请重新连接。");
}
function snapshot(room, peer) {
  return {
    media: room.media,
    clock: room.clock,
    people: active(room).map(p => ({
      self: p.id === peer
    })),
    chat: (room.chat || []).map(({sender,...m})=>({...m,self:sender===peer})),
    serverTime: now()
  };
}
async function row(db, roomId) {
  const r = await db.prepare("SELECT version, data FROM rooms WHERE id=? AND expires>?").bind(roomId, now()).first();
  if (!r) fail(404, "房间已过期或邀请链接有误。");
  return {
    room: JSON.parse(r.data),
    version: r.version
  };
}
async function change(db, roomId, fn) {
  for (let i = 0; i < 8; i++) {
    const {
      room,
      version
    } = await row(db, roomId);
    fn(room);
    const r = await db.prepare("UPDATE rooms SET data=?, version=version+1, expires=? WHERE id=? AND version=?").bind(JSON.stringify(room), now() + DAY, roomId, version).run();
    if (r.meta.changes) return room;
  }
  fail(409, "房间正在更新，请重试。");
}
async function tidy(env) {
  const results = await env.DB.prepare("SELECT id,data,version FROM rooms WHERE expires<? LIMIT 3").bind(now()).all();
  for (const old of results.results) {
    const state = JSON.parse(old.data);
    if (state.upload) {
      const u = state.upload;
      await env.BUCKET.resumeMultipartUpload(u.key, u.uploadId).abort().catch(() => {});
      await env.BUCKET.delete(u.key);
    }
    if (state.media.key) await env.BUCKET.delete(state.media.key);
    await env.DB.prepare("DELETE FROM rooms WHERE id=? AND version=? AND expires<?").bind(old.id, old.version, now()).run();
  }
}
function title(value) {
  return String(value || "未命名影片").trim().slice(0, 120) || "未命名影片";
}
function external(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    fail(400, "请粘贴完整的 HTTPS 视频直链。");
  }
  if (u.protocol !== "https:" || u.username || u.password || u.href.length > 4500) fail(400, "请使用 HTTPS 视频直链。");
  if (/(^|\.)(youtu\.be|youtube\.com|b23\.tv|bilibili\.com|netflix\.com|iqiyi\.com|youku\.com|v\.qq\.com)$/.test(u.hostname)) fail(400, "这是平台观看页。B 站请使用 B 站片源入口；其他平台请使用可直接播放的 MP4 或本地视频。");
  return u.href;
}
function replace(room, media) {
  room.media = media;
  room.clock = {
    ...clock(),
    revision: room.clock.revision + 1
  };
}
function mediaType(name) {
  const ext = name.split(".").pop().toLowerCase();
  return {
    mp4: "video/mp4",
    m4v: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm"
  }[ext] || fail(400, "支持 MP4、M4V、MOV 和 WebM 文件。");
}
async function body(req, limit = 32768) {
  if (!req.headers.get("content-type")?.startsWith("application/json")) fail(415, "需要 JSON 请求。");
  const s = await limited(req, limit);
  try {
    return JSON.parse(new TextDecoder().decode(s));
  } catch {
    fail(400, "请求内容无效。");
  }
}
async function limited(req, limit) {
  if (Number(req.headers.get("content-length")) > limit) fail(413, "数据超过限制。");
  const reader = req.body?.getReader();
  if (!reader) fail(400, "缺少数据。");
  const chunks = [];
  let size = 0;
  for (;;) {
    const {
      done,
      value
    } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      fail(413, "数据超过限制。");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let start = 0;
  for (const chunk of chunks) {
    out.set(chunk, start);
    start += chunk.length;
  }
  return out;
}
async function mediaResponse(req, bucket, media) {
  const total = media.size;
  const headers = {
    "Content-Type": media.type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  };
  const range = req.headers.get("Range");
  let start = 0,
    end = total - 1;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || !m[1] && !m[2]) return new Response(null, {
      status: 416,
      headers: {
        "Content-Range": "bytes */" + total
      }
    });
    start = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2]));
    end = m[1] && m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
    if (!Number.isSafeInteger(start) || start > end || start < 0) return new Response(null, {
      status: 416,
      headers: {
        "Content-Range": "bytes */" + total
      }
    });
    headers["Content-Range"] = "bytes " + start + "-" + end + "/" + total;
  }
  const length = end - start + 1;
  headers["Content-Length"] = String(length);
  if (req.method === "HEAD") return new Response(null, {
    status: range ? 206 : 200,
    headers
  });
  const obj = await bucket.get(media.key, {
    range: {
      offset: start,
      length
    }
  });
  if (!obj) fail(404, "文件已失效，请重新选择。");
  return new Response(obj.body, {
    status: range ? 206 : 200,
    headers
  });
}
export async function api(req, env) {
  try {
    const path = new URL(req.url).pathname.split("/").filter(Boolean);
    const [, base, roomId, operation, extra] = path;
    if (base !== "rooms") fail(404, "地址无效。");
    if (req.method !== "GET" && req.method !== "HEAD") {
      const origin = req.headers.get("origin");
      if (origin && new URL(origin).host !== new URL(req.url).host) fail(403, "请从放映室内操作。");
    }
    const peer = req.headers.get("X-Viewer");
    if (!roomId && req.method === "POST") {
      if (!validId(peer)) fail(400, "请刷新页面。");
      await tidy(env);
      const room = {
        media: demo(),
        clock: clock(),
        peers: [{
          id: peer,
          seen: now()
        }],
        upload: null
      };
      const roomKey = id();
      await env.DB.prepare("INSERT INTO rooms (id,version,expires,data) VALUES (?,0,?,?)").bind(roomKey, now() + DAY, JSON.stringify(room)).run();
      return json({
        id: roomKey,
        ...snapshot(room, peer)
      }, 201);
    }
    if (!validId(roomId)) fail(404, "邀请链接无效。");
    if (operation === "file" && (req.method === "GET" || req.method === "HEAD")) {
      const {
        room
      } = await row(env.DB, roomId);
      if (room.media.kind !== "upload" || room.media.id !== extra) fail(404, "该片源已更换。");
      return await mediaResponse(req, env.BUCKET, room.media);
    }
    if (operation === "bili-relay" && env.RELAY && (req.method === "GET" || req.method === "HEAD")) {
      const grant = env.RELAY.get(extra, roomId);
      const {room} = await row(env.DB, roomId);
      member(room, grant.peer);
      if (room.media.kind !== "bilibili" || room.media.id !== grant.media) fail(404, "片源已更换。");
      return await env.RELAY.serve(req, grant);
    }
    if (!validId(peer)) fail(403, "请先加入房间。");
    if (operation === "join" && req.method === "POST") {
      const room = await change(env.DB, roomId, r => {
        r.peers = active(r);
        const p = r.peers.find(v => v.id === peer);
        if (p) p.seen = now();else {
          if (r.peers.length >= 2) fail(409, "两个座位都有人了。请等对方离开后再加入。");
          r.peers.push({
            id: peer,
            seen: now()
          });
        }
      });
      return json(snapshot(room, peer));
    }
    const {
      room
    } = await row(env.DB, roomId);
    member(room, peer);
    if (!operation && req.method === "GET") {
      if (now() - room.peers.find(p => p.id === peer).seen < 10_000) return json(snapshot(room, peer));
      const refreshed = await change(env.DB, roomId, r => {
        member(r, peer);
        r.peers.find(p => p.id === peer).seen = now();
      });
      return json(snapshot(refreshed, peer));
    }
    if (operation === "leave" && req.method === "POST") {
      env.BILI_LOGIN?.logout(roomId,peer); env.RELAY?.revoke(roomId,peer);
      await change(env.DB, roomId, r => {
        r.peers = r.peers.filter(p => p.id !== peer);
      });
      return json({
        ok: true
      });
    }
    if (operation === "voice" && req.method === "POST" && env.VOICE) {
      const c=await body(req,40000);
      return json(env.VOICE('watch:'+roomId,peer,active(room).map(p=>p.id),c));
    }
    if (operation === "chat" && req.method === "POST") {
      const c=await body(req,2048);
      const type=c?.type, text=typeof c?.text==='string'?c.text.trim():'';
      if(!['chat','reaction'].includes(type)||!text||text.length>300||(type==='reaction'&&!['heart','star','popcorn'].includes(text))) fail(400,'消息无效。');
      const changed=await change(env.DB,roomId,r=>{member(r,peer);r.chat ||= [];const last=r.chat.filter(m=>m.sender===peer).at(-1);if(last&&now()-last.at<350)fail(429,'发送太快啦。');r.chat.push({id:id(),sender:peer,type,text,at:now()});r.chat=r.chat.slice(-60);});
      return json(snapshot(changed,peer));
    }
    if (operation === "invite-qr" && req.method === "GET") {
      // Return a locally generated QR for the current room, using a validated URL origin.
      const {default:make}=await import('./invite-qr.mjs');
      const link=new URL(req.url).searchParams.get('link');
      if(!link||link.length>400)fail(400,'链接无效。');
      let u;try{u=new URL(link)}catch{fail(400,'链接无效。')}
      if(u.host!==new URL(req.url).host||!['http:','https:'].includes(u.protocol)||u.hash!=='#room='+roomId||u.pathname!=='/watch')fail(400,'链接无效。');
      return json({matrix:make(link)});
    }
    if (operation === "command" && req.method === "POST") {
      const c = await body(req);
      const changed = await change(env.DB, roomId, r => {
        member(r, peer);
        if (c.mediaId !== r.media.id || c.revision !== r.clock.revision) fail(409, "另一位观众刚刚操作了播放器，请再试一次。");
        if (!Number.isFinite(c.position) || c.position < 0 || c.position > 604800 || typeof c.playing !== "boolean") fail(400, "播放位置无效。");
        r.clock = {
          position: c.position,
          playing: c.playing,
          at: now(),
          revision: r.clock.revision + 1
        };
      });
      return json(snapshot(changed, peer));
    }
    if (operation === "bili-login" && env.BILI_LOGIN) {
      const u=new URL(req.url);const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
      if (!local && !env.BILI_TRUST_HTTPS) fail(403,'扫码登录仅允许本机或已配置可信 HTTPS 反向代理的服务器。');
      if(req.method==='GET')return json({loggedIn:!!env.BILI_LOGIN.cookie(roomId,peer)});
      if(req.method!=='POST')fail(405,'请求无效。');
      const action=(await body(req)).action;
      if(action==='generate')return json(await env.BILI_LOGIN.generate(roomId,peer));
      if(action==='poll')return json(await env.BILI_LOGIN.poll(roomId,peer));
      if(action==='logout'){env.BILI_LOGIN.logout(roomId,peer);env.RELAY?.revoke(roomId,peer);return json({loggedIn:false});}
      fail(400,'登录操作无效。');
    }
    if (operation === "bili-stream" && req.method === "GET") {
      if (room.media.kind !== "bilibili" || room.media.id !== extra) fail(409, "B 站片源已更换。");
      const requested = Number(new URL(req.url).searchParams.get("quality") ?? 80);
      const stream = await resolveStream(room.media, env.BILI_FETCH, requested, env.BILI_LOGIN?.cookie(roomId,peer));
      if(stream.kind==='dash'){
        if(!env.RELAY)fail(503,'高清 DASH 需要服务器中转。');
        const tracks=[...stream.videos,stream.audio];
        const urls=tracks.flatMap(t=>t.urls);
        const relay=env.RELAY.issue(roomId,peer,room.media.id,urls);
        let i=0;const mapped=tracks.map(({urls,...t})=>({...t,urls:relay.slice(i,i+=urls.length)}));
        return json({mediaId:room.media.id,kind:'dash',quality:stream.quality,requestedQuality:requested,duration:stream.duration,videos:mapped.slice(0,-1),audio:mapped.at(-1)});
      }
      return json({mediaId: room.media.id, ...stream, relayUrls: env.RELAY?.issue(roomId, peer, room.media.id, stream.urls) || []});
    }
    if (operation === "source" && req.method === "POST") {
      const s = await body(req);
      let next;
      if (s.kind === "bilibili") {
        if (room.media.id !== s.mediaId) fail(409, "片源刚刚发生变化。");
        const info = await resolveVideo(s.url, env.BILI_FETCH);
        // Reject unavailable streams before changing the room's current video.
        const requested = Number(s.quality ?? 80);
        await resolveStream(info, env.BILI_FETCH, requested, env.BILI_LOGIN?.cookie(roomId,peer));
        next = {...info, kind: "bilibili", title: title(info.title), id: id()};
      } else if (s.kind === "url") next = {
        kind: "url",
        url: external(s.url),
        title: title(s.title),
        id: id()
      };else if (s.kind === "twin" && /^[a-f0-9]{64}$/.test(s.fingerprint) && Number.isSafeInteger(s.size) && s.size > 0) next = {
        kind: "twin",
        title: title(s.title),
        fingerprint: s.fingerprint,
        size: s.size,
        id: id()
      };else if (s.kind === "demo") next = demo();else fail(400, "片源无效。");
      let prior;
      const changed = await change(env.DB, roomId, r => {
        member(r, peer);
        if (r.media.id !== s.mediaId) fail(409, "片源刚刚发生变化。");
        prior = r.media;
        replace(r, next);
      });
      if (prior.key) await env.BUCKET.delete(prior.key);
      return json(snapshot(changed, peer));
    }
    if (operation === "upload" && req.method === "POST" && !extra) {
      const s = await body(req);
      const type = mediaType(title(s.title));
      if (!Number.isSafeInteger(s.size) || s.size < 1 || s.size > MAX_FILE) fail(400, "单个共享文件上限为 2 GiB，更大的影片可用“双端选片”。");
      const mediaId = id(),
        key = roomId + "/" + mediaId;
      if (room.upload && room.upload.owner !== peer && now() - room.upload.at < 3600000) fail(409, "房间正在上传影片，请稍后再试。");
      const mp = await env.BUCKET.createMultipartUpload(key, {
        httpMetadata: {
          contentType: type
        }
      });
      let prior;
      try {
        await change(env.DB, roomId, r => {
          member(r, peer);
          if (r.media.id !== s.mediaId || r.upload && r.upload.owner !== peer && now() - r.upload.at < 3600000) fail(409, "房间片源或上传任务已改变。");
          prior = r.upload;
          r.upload = {
            owner: peer,
            at: now(),
            id: mediaId,
            key,
            uploadId: mp.uploadId,
            type,
            title: title(s.title),
            size: s.size,
            previous: s.mediaId
          };
        });
      } catch (e) {
        await mp.abort();
        throw e;
      }
      if (prior) {
        await env.BUCKET.resumeMultipartUpload(prior.key, prior.uploadId).abort().catch(() => {});
        await env.BUCKET.delete(prior.key);
      }
      return json({
        id: mediaId,
        partSize: PART
      });
    }
    if (operation === "upload" && extra) {
      const u = room.upload;
      if (!u || u.id !== extra || u.owner !== peer) fail(404, "上传任务已结束。");
      const mp = env.BUCKET.resumeMultipartUpload(u.key, u.uploadId);
      const index = Number(path[5]),
        count = Math.ceil(u.size / PART);
      if (req.method === "PUT" && Number.isInteger(index) && index >= 1 && index <= count) {
        const size = Math.min(PART, u.size - (index - 1) * PART);
        const data = await limited(req, size);
        if (data.byteLength !== size) fail(400, "分片不完整，请重试。");
        const part = await mp.uploadPart(index, data);
        return json({
          partNumber: part.partNumber,
          etag: part.etag
        });
      }
      if (req.method === "DELETE") {
        await change(env.DB, roomId, r => {
          if (r.upload?.id !== u.id) fail(409, "任务已更新。");
          r.upload = null;
        });
        await mp.abort().catch(() => {});
        await env.BUCKET.delete(u.key);
        return json({
          ok: true
        });
      }
      if (req.method === "POST" && path[5] === "finish") {
        const s = await body(req, count * 1200 + 1024);
        if (!Array.isArray(s.parts) || s.parts.length !== count || !s.parts.every((p, i) => p.partNumber === i + 1 && typeof p.etag === "string" && p.etag.length > 0 && p.etag.length <= 1024)) fail(400, "上传尚未完成。");
        if (room.media.id !== u.previous) fail(409, "房间已经切换到其他影片。");
        await mp.complete(s.parts);
        let prior;
        const changed = await change(env.DB, roomId, r => {
          member(r, peer);
          if (r.upload?.id !== u.id || r.media.id !== u.previous) fail(409, "房间片源已更换。");
          prior = r.media;
          replace(r, {
            kind: "upload",
            url: "/api/rooms/" + roomId + "/file/" + u.id,
            id: u.id,
            key: u.key,
            title: u.title,
            size: u.size,
            type: u.type
          });
          r.upload = null;
        });
        if (prior.key) await env.BUCKET.delete(prior.key);
        return json(snapshot(changed, peer));
      }
    }
    fail(404, "地址无效。");
  } catch (e) {
    if (!Number.isInteger(e.code)) console.error("Room request failed", e.name, e.message);
    return json({
      error: Number.isInteger(e.code) ? e.message : "服务暂时无法响应，请稍后重试。"
    }, Number.isInteger(e.code) ? e.code : 500);
  }
}
