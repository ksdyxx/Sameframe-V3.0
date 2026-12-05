import {createVoiceClient} from "/voice-client.mjs";
import {social} from "/social.mjs";
import {record,readLibrary,mediaKey} from "/library.mjs";
import {createDashPlayer} from "/dash-player.mjs?v=2.5";
import {decideSync} from "/sync-policy.mjs?v=2.5";
import {classifyHealth, shouldRecover} from "/playback-health.mjs?v=2.5";
const $ = id => document.getElementById(id);
const video = $("video"),
  seek = $("seek"),
  player = $("player");
const shapes = {
  screen: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8"/>',
  book: '<path d="M3 4.5c3-1 6-.5 9 1.5 3-2 6-2.5 9-1.5V19c-3-1-6-.5-9 1.5-3-2-6-2.5-9-1.5zM12 6v14"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M7 4v16m10-16v16M3 9h4m10 0h4M3 15h4m10 0h4"/>',
  play: '<path d="m7 4 13 8-13 8z" fill="currentColor" stroke-linejoin="round"/>',
  pause: '<path d="M7 4v16m10-16v16" stroke-width="4"/>',
  volume: '<path d="M3 9h4l5-5v16l-5-5H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  silent: '<path d="M3 9h4l5-5v16l-5-5H3zM16 9l6 6m0-6-6 6"/>',
  full: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
  link: '<path d="m10 13 4-4m-5 7-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 0 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 -1)"/>',
  folder: '<path d="M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v2H6l-2 9a1 1 0 0 1-1-1V7zM5 10h17l-3 9H4"/>',
  clapper: '<path d="m3 8 17-4 1 4-17 4zM8 7l3 3m3-5 3 3M4 12h17v9H4z"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  armchair: '<path d="M5 11V7c0-5 14-5 14 0v4M5 10c-3-2-4 2-2 5v3h18v-3c2-3 1-7-2-5l-1 4H6zM5 18v3m14-3v3"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  door: '<path d="M13 4h7v16h-7M2 12h13m-5-5 5 5-5 5"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  sync: '<path d="M3 10a9 9 0 0 1 15-5l3 3m-6 0h6V2M21 14a9 9 0 0 1-15 5l-3-3m6 0H3v6"/>',
  close: '<path d="m5 5 14 14m0-14L5 19"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  invite: '<circle cx="9" cy="8" r="3"/><path d="M2 20v-2c0-6 14-6 14 0v2m3-15v8m-4-4h8"/>'
};
function icon(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + shapes[name] + '</svg>';
}
function setIcon(node, name) {
  node.innerHTML = icon(name);
}
document.querySelectorAll("[data-i]").forEach(i => setIcon(i, i.dataset.i));
function chair(warm) {
  const c = warm ? ["#e4956b", "#c47754", "#9d5f46", "#f4b188", "#6a4638"] : ["#68676a", "#57575a", "#454548", "#88868a", "#363638"];
  return '<svg viewBox="0 0 110 80" aria-hidden="true"><ellipse cx="55" cy="73" rx="42" ry="4" fill="#181819"/><path d="M22 58h8v13l-4 2h-5zm57 0h8v13l-4 2h-5z" fill="' + c[4] + '"/><path d="M24 37 26 17q1-10 11-11l36-1q11 0 12 10l1 22-9 15-44 1z" fill="' + c[2] + '"/><path d="M29 37V19q0-8 9-9l33-1q9 0 10 8l1 18-7 13H36z" fill="' + c[0] + '"/><path d="m34 17 1 16m39-17 1 14" stroke="' + c[3] + '" stroke-width="1.5" opacity=".65"/><path d="m31 44 7-6h33l10 7-3 9-42 1z" fill="' + c[3] + '"/><path d="M21 45 30 42l8 6 35-1 8-6 8 4-3 18-12 4H34l-12-5z" fill="' + c[1] + '"/><path d="M20 39q-1-5 5-6 10 0 11 7l2 16-10 3-7-7zm57 0q0-5 6-6 9-1 10 5l-2 14-7 6-10-3z" fill="' + c[2] + '"/><path d="M19 38q0-6 8-6 9 0 9 6l-1 5-14 1zM77 38q0-6 8-6 9 0 9 6l-1 5-15 1z" fill="' + c[0] + '"/><path d="m26 62 10 3h39l9-3" fill="none" stroke="' + c[4] + '" stroke-width="2"/></svg>';
}
let id = "",
  peer = "",
  state = null,
  media = null,
  offset = 0,
  bestRTT = Infinity,
  clockWindow = 0,
  online = true;
let polling = false,
  busy = false,
  applying = 0,
  blocked = false,
  playingRequest = false,
  scrubbing = false;
let biliUrls = [], biliAttempt = 0, biliLoading = false;
const qualityLabels = {16:'360P',32:'480P',64:'720P',80:'1080P',112:'1080P+',116:'1080P 60帧',120:'4K'};
let requestedQuality = 80, actualQuality = null;
try {const saved=Number(localStorage.getItem('sameframe-quality')); if([16,32,64,80,112,116,120].includes(saved)) requestedQuality=saved;} catch {}
function setQuality(q) {requestedQuality=q; try{localStorage.setItem('sameframe-quality',String(q));}catch{} $('biliQuality').value=String(q); $('biliInputQuality').value=String(q);}
setQuality(requestedQuality);
let appliedRevision = null, lastSeek = -Infinity, lastRebase = -Infinity;
let stalledSince = 0, lastProgress = 0, progressTime = -1;
let lastFrame = Date.now(), frameTime = null, frameCount = 0, lastGood = 0, recoveryAttempts = 0;
let recovering = false, resumeAfter = null, healthKind = 'idle', healthSince = Date.now();
let relayUrls = [], directUrls = [], delivery = 'relay';
let dashPlayer=null, dashMode=false;
function stopDash(){dashPlayer?.destroy();dashPlayer=null;dashMode=false;}

const frameSupported = typeof video.requestVideoFrameCallback === 'function';
if (frameSupported) {
  const onFrame = (_, meta) => {
    lastFrame = Date.now(); frameTime = meta.mediaTime; frameCount = meta.presentedFrames;
    video.requestVideoFrameCallback(onFrame);
  };
  video.requestVideoFrameCallback(onFrame);
}
function resetCorrections() {
  appliedRevision = null; lastSeek = -Infinity; lastRebase = -Infinity;
  stalledSince = 0; lastProgress = Date.now(); progressTime = -1;
  lastFrame = Date.now(); frameTime = null; lastGood = 0; healthKind = 'idle'; healthSince = Date.now();
}
function playbackStatus() {
  const visible = media?.kind === "bilibili";
  $("biliHealth").hidden = !visible;
  if (!visible) return;
  const now = Date.now();
  const active = !!state?.clock.playing && !blocked && !biliLoading && !recovering && !video.error && !video.ended;
  if (Math.abs(video.currentTime - progressTime) > .05) {
    progressTime = video.currentTime; lastProgress = now;
  }
  if (!active || document.hidden) {lastFrame=now; lastProgress=now;}
  const health = classifyHealth({active, hidden:document.hidden, seeking:video.seeking, readyState:video.readyState, clockAge:now-lastProgress, frameAge:now-lastFrame, frameSupported});
  if (health !== healthKind) {healthKind=health; healthSince=now;}
  const stalled = ['buffering','frozen','seek-stuck','seeking'].includes(health);
  if (stalled) stalledSince ||= now; else stalledSince = 0;
  if (health==='playing' && !video.paused) {lastGood ||= now; if(now-lastGood>30000) recoveryAttempts=0;} else lastGood=0;
  const label = recovering ? '正在恢复，房间暂停' : biliLoading ? '正在解析片源' : video.error ? '播放失败，可重新加载' : health==='frozen' ? '画面冻结 · 正在检测' : health==='seek-stuck' ? '跳转超时' : stalled ? '视频缓冲中' : video.paused ? '已暂停' : '播放中';
  let buffered = 0;
  for (let i=0;i<video.buffered.length;i++) if(video.buffered.start(i)<=video.currentTime && video.buffered.end(i)>=video.currentTime) buffered=video.buffered.end(i)-video.currentTime;
  $("biliHealthText").textContent = `${label} · ${dashMode?'DASH 高清双轨':delivery==='relay'?'分块中转':'CDN 直连'} · 已缓冲 ${buffered.toFixed(1)} 秒`;
  $("biliQualityInfo").textContent = `请求 ${qualityLabels[requestedQuality]} · 接口返回 ${actualQuality===null?'待确认':qualityLabels[actualQuality] || ('画质代码 '+actualQuality)}${video.videoWidth && video.videoHeight ? ` · 实际视频 ${video.videoWidth}×${video.videoHeight}` : ''}${actualQuality!==null && actualQuality<requestedQuality?' · 实际未达到所选画质':''}`;
  $("biliQuality").disabled = biliLoading || busy || recovering || !id || !online;
  $("biliDetails").textContent = `播放 ${time(video.currentTime)} | 画面 ${frameSupported && frameTime!==null ? time(frameTime) : '未检测'} | 帧 ${frameSupported?frameCount:'不支持'} | 就绪 ${video.readyState}/4 | 恢复 ${recoveryAttempts}/2`;
  $("biliRecover").disabled = biliLoading || busy || recovering;
  $("biliRoute").disabled = biliLoading || busy || recovering || dashMode || !relayUrls.length;
  $("biliRoute").textContent = delivery==='relay'?'切换 CDN 直连':'切换分块中转';
  if (shouldRecover({health,age:now-healthSince,attempts:recoveryAttempts,busy:busy||recovering||biliLoading,hidden:document.hidden})) void recoverBili(true);
}

let twinUrl = "",
  twinFingerprint = "",
  mode = "upload",
  uploadController = null,
  creation = null,
  toastTimer,
  needsJoin = false;
const demo = {
  kind: "demo",
  url: "/film/afterglow.mp4",
  title: "暮色回声",
  id: "preview"
};
const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
const time = s => {
  s = Math.max(0, Math.floor(s || 0));
  return (s >= 3600 ? Math.floor(s / 3600) + ":" : "") + String(Math.floor(s / 60) % 60).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
};
function notify(s) {
  const dlg = document.querySelector("dialog[open]");
  if (dlg) {
    let el = dlg.querySelector(".inline-error");
    if (!el) {
      el = document.createElement("p");
      el.className = "inline-error";
      el.setAttribute("role", "status");
      dlg.append(el);
    }
    el.textContent = s;
    return;
  }
  const el = $("toast");
  el.textContent = s;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.hidden = true, 4200);
}
function openDlg(id) {
  const d = $(id);
  d.querySelector(".inline-error")?.remove();
  if (!d.open) d.showModal();
}
function closeDlg(d) {
  if (d?.open) d.close();
}
document.querySelectorAll("[data-modal]").forEach(b => b.onclick = () => openDlg(b.dataset.modal));
document.querySelectorAll("[data-close]").forEach(b => b.onclick = () => closeDlg(b.closest("dialog")));
document.querySelectorAll("dialog").forEach(d => d.addEventListener("click", e => {
  if (e.target === d) {
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
  }
}));
const handle = fn => async e => {
  try {
    await fn(e);
  } catch (err) {
    if (err.name !== "AbortError") notify(err.message || "操作失败，请重试。");
  }
};
function storePeer(room, token) {
  try {
    sessionStorage.setItem("sameframe:" + room, token);
  } catch {}
}
function savedPeer(room) {
  try {
    return sessionStorage.getItem("sameframe:" + room) || uid();
  } catch {
    return uid();
  }
}
async function apiPath(path, method = "GET", payload, opts = {}) {
  const start = Date.now(),
    hdr = {
      "X-Viewer": peer
    };
  let requestBody;
  if (payload !== undefined) {
    hdr["Content-Type"] = "application/json";
    requestBody = JSON.stringify(payload);
  }
  const res = await fetch("/api/rooms" + path, {
    method,
    headers: hdr,
    body: requestBody,
    cache: "no-store",
    ...opts
  });
  const result = await res.json().catch(() => ({
    error: "服务暂时无法响应。"
  }));
  if (!res.ok) throw Object.assign(new Error(result.error || "操作失败。"), {
    status: res.status
  });
  const elapsed = Date.now() - start;
  if (result.serverTime && (elapsed <= bestRTT * 1.2 || Date.now() - clockWindow > 15000)) {
    bestRTT = elapsed;
    clockWindow = Date.now();
    offset = result.serverTime - start - elapsed / 2;
  }
  return result;
}
const endpoint = (s = "") => "/" + id + s;
function displayPeople() {
  const count = id && state ? state.people.length : 0;
  $("count").textContent = count;
  [1, 2].forEach(n => {
    const seat = $("seat" + n),
      occupied = count >= n;
    seat.classList.toggle("occupied", occupied);
    seat.querySelector(".seat-drawing").innerHTML = `<img src="/icons/${n===1?"seat":"friend"}.svg" alt="">`;
    seat.querySelector("small").textContent = occupied ? n === 1 ? "已入座" : "已加入" : n === 1 ? "尚未入座" : "等待好友";
  });
  $("status").className = "status " + (id ? online ? "live" : "off" : "");
  $("status").querySelector("span").textContent = id ? online ? count === 2 ? "双人已连接" : "等待好友" : "正在重连" : "单人预览";
  $("create").querySelector("span").textContent = id ? "邀请好友" : "创建双人房间";
  setIcon($("create").querySelector("i"), id ? "invite" : "plus");
  $("join").querySelector("span").textContent = id ? "离开放映室" : "加入已有房间";
  $("roomNote").querySelector("span").textContent = id ? "持有此房间链接的人可入座" : "专属邀请链接，仅限两人入座";
}
function promptVideo(message, label, action) {
  const el = $("videoMessage");
  el.hidden = false;
  el.querySelector("p").textContent = message;
  const b = $("videoAction");
  b.textContent = label;
  b.disabled = false;
  b.onclick = handle(action);
}
function pickMode(next) {
  mode = next;
  $("uploadTab").classList.toggle("active", mode === "upload");
  $("twinTab").classList.toggle("active", mode === "twin");
  $("fileHint").textContent = mode === "upload" ? "只需一方上传，完成后两人即可播放。单个文件最大 2 GiB。" : "双方各选同一份原始文件。程序核对文件特征后同步播放，无需上传。";
}
$("uploadTab").onclick = () => pickMode("upload");
$("twinTab").onclick = () => pickMode("twin");
function renderMedia(m) {
  stopDash();
  media = m;
  actualQuality=null;
  recoveryAttempts=0; recovering=false; resumeAfter=null; relayUrls=[]; directUrls=[]; delivery="relay";
  applying++;
  resetCorrections();
  blocked = false;
  playingRequest = false;
  video.pause();
  video.playbackRate = 1;
  $("videoMessage").hidden = true;
  $("nowTitle").textContent = m.title;
  const original = $("biliOriginal");
  original.hidden = m.kind !== "bilibili";
  if (m.kind === "bilibili") original.href = m.originalUrl;
  else original.removeAttribute("href");
  biliUrls = [];
  biliAttempt = 0;
  biliLoading = false;
  $("filmTitle").hidden = m.kind !== "demo";
  $("filmBadge").hidden = m.kind !== "demo";
  document.querySelectorAll(".source-card").forEach((b, i) => {
    const selected = i === {
      url: 0,
      bilibili: 1,
      twin: 2,
      upload: 2,
      demo: 3
    }[m.kind];
    b.classList.toggle("chosen", selected);
    b.setAttribute("aria-pressed", selected);
  });
  video.poster = m.kind === "demo" ? "/film/afterglow.jpg" : "";
  if (twinUrl && m.kind !== "twin") {
    URL.revokeObjectURL(twinUrl);
    twinUrl = "";
    twinFingerprint = "";
  }
  if (m.kind === "bilibili") {
    video.removeAttribute("src");
    video.load();
    paint();
    void loadBili(m);
    return;
  }
  const src = m.kind === "twin" ? m.fingerprint === twinFingerprint ? twinUrl : "" : m.url;
  if (src) {
    video.src = src;
  } else {
    video.removeAttribute("src");
    promptVideo("对方选择了双端选片。请在这台设备选择同一个文件。", "选择同一文件", () => $("matchInput").click());
  }
  video.load();
  paint();
}
async function loadBili(m) {
  if (biliLoading || media?.id !== m.id) return;
  const epoch = applying;
  stopDash();
  biliLoading = true;
  actualQuality=null; relayUrls=[]; directUrls=[];
  resetCorrections();
  biliUrls = [];
  biliAttempt = 0;
  video.pause();
  video.removeAttribute("src");
  video.load();
  promptVideo("正在获取 B 站播放流…", "正在解析", () => {});
  $("videoAction").disabled = true;
  try {
    const stream = await apiPath(endpoint("/bili-stream/" + m.id + "?quality=" + requestedQuality));
    if (epoch !== applying || stream.mediaId !== m.id) return;
    actualQuality = stream.quality;
    if(stream.kind==='dash'){
      dashMode=true;delivery='relay';
      const instance=createDashPlayer(video,stream,e=>{if(epoch===applying){promptVideo('高清分段加载失败：'+e.message,'重新加载',()=>recoverBili(false));if(state?.clock.playing)void command(false,video.currentTime||0);}});
      dashPlayer=instance;
      await instance.ready;
      if(epoch!==applying){instance.destroy();return;}
      $('videoMessage').hidden=true;sync(true);return;
    }
    directUrls = stream.urls; relayUrls=stream.relayUrls || [];
    if(!relayUrls.length) delivery="direct";
    biliUrls = delivery==="relay"?relayUrls:directUrls;
    video.preload = "auto";
    video.src = biliUrls[0];
    video.load();
    $("videoMessage").hidden = true;
  } catch (e) {
    if (epoch === applying) {stopDash();video.removeAttribute("src");video.load();promptVideo(e.message, "重新解析", () => loadBili(m));}
  } finally {
    if (epoch === applying) {
      biliLoading = false;
      $("videoAction").disabled = false;
    }
  }
}
function paint() {
  const playing = !video.paused && !video.ended,
    t = video.currentTime || 0;
  const dur = Number.isFinite(video.duration) ? video.duration : media?.kind === "demo" ? 24 : 0;
  const label = playing ? "暂停" : "播放";
  const name = playing ? "pause" : "play";
  player.classList.toggle("playing", playing);
  for (const id of ["bigplay", "toggle"]) {
    const b = $(id);
    if (b.dataset.icon !== name) {
      setIcon(b, name);
      b.dataset.icon = name;
    }
    b.setAttribute("aria-label", label);
  }
  if (!scrubbing) {
    seek.max = String(dur || 1);
    seek.value = String(t);
    seek.style.setProperty("--played", (dur ? 100 * t / dur : 0) + "%");
    $("elapsed").textContent = time(t);
  }
  seek.disabled = !dur;
  $("duration").textContent = time(dur);
  playbackStatus();
}
function aim() {
  const c = state.clock;
  const p = c.position + (c.playing ? Math.max(0, Date.now() + offset - c.at) / 1000 : 0);
  return Number.isFinite(video.duration) ? Math.min(video.duration, p) : p;
}
async function startMedia() {
  if (playingRequest || !video.paused) return;
  const epoch = applying;
  playingRequest = true;
  try {
    await video.play();
    if (epoch === applying) {
      blocked = false;
      $("videoMessage").hidden = true;
    }
  } catch (e) {
    if (epoch === applying && e.name === "NotAllowedError") {
      blocked = true;
      promptVideo("这台设备需要轻点一次，才能跟随房间播放。", "点按开启播放", async () => {
        blocked = false;
        await startMedia();
        sync(true);
      });
    }
  } finally {
    if (epoch === applying) playingRequest = false;
  }
}
function sync(force = false) {
  if (!id || !online || !state || busy || recovering || scrubbing || video.error || !video.getAttribute("src")) return;
  const c = state.clock, target = aim(), delta = target - video.currentTime;
  // Pause immediately, even while a seek or download is pending.
  if (!c.playing) {
    video.pause();
    if (blocked) { blocked = false; $("videoMessage").hidden = true; }
  } else if (blocked) return;
  const now = performance.now();
  const fresh = appliedRevision !== c.revision;
  const solo = state.people.length === 1;
  const decision = decideSync({playing:c.playing, delta, fresh, seeking:video.seeking, readyState:video.readyState, solo, now, lastSeek, stalled:!!stalledSince});
  if (decision === "defer") return;
  // Never repeatedly reset currentTime while the browser is buffering.
  if (decision === "seek") {
    try { video.currentTime = target; lastSeek = now; } catch { return; }
  }
  appliedRevision = c.revision;
  video.playbackRate = decision === "rate" ? Math.max(.96, Math.min(1.04, 1 + delta * .035)) : 1;
  if (c.playing && !video.ended && (!Number.isFinite(video.duration) || target < video.duration - .04 || solo)) void startMedia();
  // A single viewer's actual playback is the clock; do not skip buffered content.
  if (decision === "rebase" && !video.paused && !stalledSince && healthKind !== "frozen" && now - lastRebase > 10000) {
    lastRebase = now;
    void command(true, video.currentTime);
  }
  paint();
}
function accept(s) {
  if (state && s.clock.revision < state.clock.revision) return;
  const diff = state?.clock.revision !== s.clock.revision;
  state = s;
  roomSocial.render(s.chat||[],id);
  online = true;
  if (media?.id !== s.media.id) renderMedia(s.media);
  displayPeople();
  sync(diff);
}
async function ensureRoom() {
  if (id && state) return;
  if (creation) return creation;
  creation = (async () => {
    peer = uid();
    const s = await apiPath("", "POST");
    id = s.id;
    storePeer(id, peer);
    history.replaceState(null, "", "#room=" + id);
    accept(s);
  })();
  try {
    await creation;
  } finally {
    creation = null;
  }
}
async function enter(room) {
  peer = savedPeer(room);
  const s = await apiPath("/" + room + "/join", "POST");
  id = room;
  storePeer(room, peer);
  history.replaceState(null, "", "#room=" + id);
  state = null;
  needsJoin = false;
  accept(s);
}
function reset() {
  id = "";
  roomSocial.reset();
  void voiceClient.stop(false);
  state = null;
  peer = "";
  needsJoin = false;
  online = true;
  history.replaceState(null, "", location.pathname + location.search);
  renderMedia(demo);
  displayPeople();
}
$("create").onclick = handle(async () => {
  const b = $("create");
  b.disabled = true;
  try {
    await ensureRoom();
    $("shareUrl").value = location.origin + "/watch#room=" + id;
    $("inviteCanvas").hidden=true;
    openDlg("inviteDlg");
  } finally {
    b.disabled = false;
  }
});
$("join").onclick = handle(async () => {
  if (!id) {
    openDlg("joinDlg");
    return;
  }
  if (uploadController) {
    notify("请先完成或取消当前上传。");
    return;
  }
  await voiceClient.stop();
  await apiPath(endpoint("/leave"), "POST");
  reset();
  notify("已离开放映室。");
});
$("copy").onclick = handle(async () => {
  const input = $("shareUrl");
  try {
    await navigator.clipboard.writeText(input.value);
    closeDlg($("inviteDlg"));
    notify("邀请链接已复制，可发给朋友。");
  } catch {
    input.select();
    notify("请长按或按 Ctrl+C 复制选中的链接。");
  }
});
function parseRoom(input) {
  const m = /(?:^|#room=)([0-9a-f]{32})$/.exec(input.trim());
  if (!m) throw new Error("请粘贴完整的房间邀请链接。");
  return m[1];
}
$("joinForm").onsubmit = handle(async e => {
  e.preventDefault();
  await enter(parseRoom($("inviteInput").value));
  closeDlg($("joinDlg"));
});
function pollTimeout() {
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(), 6500);
  return {
    signal: c.signal,
    clear: () => clearTimeout(timer)
  };
}
async function refresh() {
  if (!id || polling || busy) return;
  polling = true;
  const room = id;
  const timeout = pollTimeout();
  try {
    const s = await apiPath(needsJoin ? endpoint("/join") : endpoint(), needsJoin ? "POST" : "GET", undefined, {
      signal: timeout.signal
    });
    if (id === room) {
      needsJoin = false;
      accept(s);
    }
  } catch (e) {
    if (id !== room) return;
    if (e.status === 404 || needsJoin && e.status === 409) {
      reset();
      notify(e.message);
      return;
    }
    if (e.status === 403) needsJoin = true;
    if (online) {
      online = false;
      video.pause();
      displayPeople();
    }
  } finally {
    timeout.clear();
    polling = false;
  }
}
async function poll() {
  await refresh();
  setTimeout(poll, document.hidden ? 2200 : 560);
}
async function command(playing, position) {
  if (busy || !video.getAttribute("src")) return;
  if (!id) {
    video.currentTime = position;
    if (playing) {
      blocked = false;
      await startMedia();
    } else video.pause();
    paint();
    return;
  }
  if (!online) throw new Error("网络正在恢复，稍后再试。");
  const c = state.clock,
    room = id;
  busy = true;
  try {
    // Initiating play directly in the tap handler also unlocks tablet autoplay.
    if (playing && video.paused) {
      blocked = false;
      void startMedia();
    }
    if (!playing) video.pause();
    if (Math.abs(video.currentTime - position) > .12 && video.readyState) {
      try { video.currentTime = position; lastSeek = performance.now(); } catch {}
    }
    const s = await apiPath(endpoint("/command"), "POST", {
      playing,
      position,
      revision: c.revision,
      mediaId: media.id
    });
    if (id === room) accept(s);
  } catch (e) {
    notify(e.message);
  } finally {
    busy = false;
    if (id === room) {
      await refresh();
      sync(true);
    }
  }
}
async function toggle() {
  resumeAfter=null;
  if(recovering) return;
  if ($("videoMessage").hidden === false) {
    $("videoAction").click();
    return;
  }
  const currentlyPlaying = id ? state.clock.playing && !video.ended : !video.paused && !video.ended;
  await command(!currentlyPlaying, video.ended ? 0 : video.currentTime || 0);
}
$("toggle").onclick = $("bigplay").onclick = handle(toggle);
video.onclick = handle(toggle);
function seekPreview() {
  scrubbing = true;
  $("elapsed").textContent = time(+seek.value);
  seek.style.setProperty("--played", 100 * seek.value / seek.max + "%");
}
seek.oninput = seekPreview;
seek.onchange = handle(async () => {
  const t = +seek.value;
  resumeAfter=null;
  scrubbing = false;
  await command(id ? state.clock.playing : !video.paused, t);
});
seek.onpointercancel = () => {
  scrubbing = false;
  paint();
};
$("mute").onclick = () => {
  video.muted = !video.muted;
  setIcon($("mute"), video.muted ? "silent" : "volume");
  $("mute").setAttribute("aria-label", video.muted ? "取消静音" : "静音");
};
$("full").onclick = handle(async () => {
  if (document.fullscreenElement) {
    await document.exitFullscreen();
  } else if (player.classList.contains("theater")) player.classList.remove("theater");else if (player.requestFullscreen) {
    try {
      await player.requestFullscreen();
    } catch {
      player.classList.add("theater");
    }
  } else player.classList.add("theater");
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    player.classList.remove("theater");
    return;
  }
  if (document.querySelector("dialog[open]") || /^(INPUT|BUTTON|TEXTAREA|SELECT|A)$/.test(e.target.tagName)) return;
  if (e.code === "Space") {
    e.preventDefault();
    handle(toggle)();
  }
});
video.addEventListener("loadedmetadata", () => {
  paint();
  sync(true);
});
video.addEventListener("canplay", () => { playbackStatus(); sync(); });
video.addEventListener("seeked", () => { playbackStatus(); sync(); });
for (const evt of ["waiting", "stalled", "playing", "seeking"]) video.addEventListener(evt, playbackStatus);
setInterval(playbackStatus, 1000);
async function recoverBili(automatic=false, switchRoute=false) {
  if (media?.kind !== 'bilibili' || biliLoading || busy || recovering || !id || !online || !state) return;
  const current=media, wasPlaying=state.clock.playing, solo=state.people.length===1;
  const position=healthKind==='frozen' && frameTime!==null ? frameTime : video.currentTime || state.clock.position || 0;
  if(automatic) recoveryAttempts++; else recoveryAttempts=0;
  recovering=true; resumeAfter=null;
  try {
    // Pause the shared clock first; don't let the healthy peer continue during recovery.
    if (video.getAttribute('src')) await command(false, position);
    if(media?.id!==current.id || state.clock.playing) return;
    if (switchRoute) delivery=delivery==='relay'?'direct':'relay';
    const revision=state.clock.revision;
    const next= switchRoute ? 0 : biliAttempt+1;
    const routes=delivery==='relay'?relayUrls:directUrls;
    applying++; playingRequest=false; blocked=false;
    resetCorrections();
    if(!dashMode && next<routes.length) {
      biliUrls=routes; biliAttempt=next;
      $('videoMessage').hidden=true;
      video.src=biliUrls[biliAttempt];video.load();
    } else {
      // Re-resolve signed URLs rather than repeatedly seeking a dead connection.
      await loadBili(current);
    }
    if(media?.id===current.id && state.clock.revision===revision && wasPlaying && solo && automatic && video.getAttribute('src')) resumeAfter={revision,mediaId:current.id,position:state.clock.position,until:Date.now()+60000};
  } finally {recovering=false;sync(true);playbackStatus();}
}
function maybeResume() {
  if(!resumeAfter || recovering || busy || !state) return;
  const r=resumeAfter;
  if(r.mediaId!==media?.id || r.revision!==state.clock.revision || state.people.length!==1 || Date.now()>r.until) {resumeAfter=null;return;}
  if(video.readyState>=3 && !video.seeking && Math.abs(video.currentTime-r.position)<.4) {resumeAfter=null;void command(true,video.currentTime);}
}
$("biliQuality").onchange=handle(async e=>{
  const q=Number(e.target.value), old=requestedQuality;
  if(![16,32,64,80,112,116,120].includes(q)||q===old||media?.kind!=='bilibili'||biliLoading||busy||recovering||!id||!online){e.target.value=String(old);return;}
  const current=media, position=video.getAttribute('src')?(video.currentTime||0):state.clock.position;
  recovering=true; resumeAfter=null;
  try {
    if(video.getAttribute('src')) await command(false,position);
    if(media?.id!==current.id||state.clock.playing){e.target.value=String(old);return;}
    setQuality(q); recoveryAttempts=0; applying++; playingRequest=false; blocked=false;
    await loadBili(current);
    if(media?.id===current.id && video.getAttribute('src')) notify('画质已重新加载，房间保持暂停，请点击播放继续。');
  } finally {recovering=false;sync(true);playbackStatus();}
});
$("biliRecover").onclick=handle(()=>recoverBili(false));
$("biliRoute").onclick=handle(()=>recoverBili(false,true));
setInterval(maybeResume,500);
for (const evt of ["play", "pause", "timeupdate", "durationchange", "seeked"]) video.addEventListener(evt, paint);
video.addEventListener("ended", () => {
  if (id && online && !busy && state?.clock.playing && (state.people.length === 1 || aim() >= video.duration - .6)) void command(false, video.duration);
});
video.addEventListener("error", () => {
  if (!video.getAttribute("src")) return;
  if (media?.kind === "bilibili") {
    if (!recovering && !biliLoading && recoveryAttempts<2 && state?.clock.playing) {void recoverBili(true);return;}
    promptVideo("此设备无法播放当前 B 站线路。可切换画质或重新解析。", "重新解析", () => recoverBili(false));
    return;
  }
  promptVideo("这台设备无法播放此片源。请检查直链权限或选择兼容的 MP4。", "更换片源", () => openDlg(media?.kind === "url" ? "online" : "local"));
});
async function source(s) {
  await ensureRoom();
  const r = await apiPath(endpoint("/source"), "POST", {
    ...s,
    mediaId: media.id
  });
  accept(r);
}
$("urlForm").onsubmit = handle(async e => {
  e.preventDefault();
  const input = $("urlInput").value.trim();
  const u = new URL(input);
  if (/(^|\.)(bilibili\.com|b23\.tv)$/.test(u.hostname)) {
    await submitBili(input, "online");
    return;
  }
  if (u.protocol !== "https:") throw new Error("请使用 HTTPS 视频直链。");
  let name = u.pathname.split("/").pop() || "在线视频";
  try {
    name = decodeURIComponent(name);
  } catch {}
  await source({
    kind: "url",
    url: input,
    title: $("nameInput").value.trim() || name
  });
  closeDlg($("online"));
  notify("已切换在线视频。");
});
async function submitBili(input, dialog) {
  const b = $(dialog).querySelector('form button.primary');
  if (b.disabled) return;
  const old = b.textContent;
  b.disabled = true;
  b.textContent = "正在解析 B 站视频…";
  try {
    await source({kind:"bilibili", url:input, quality:requestedQuality});
    closeDlg($(dialog));
    notify("已同步 B 站片源，正在加载视频。");
  } finally {
    b.textContent = old;
    b.disabled = false;
  }
}
$("biliForm").onsubmit = handle(async e => {
  e.preventDefault();
  setQuality(Number($("biliInputQuality").value));
  await submitBili($("biliInput").value.trim(), "bili");
});
$("demo").onclick = handle(async () => {
  if (media?.kind !== "demo") await source({
    kind: "demo"
  });else notify("当前正在使用试映短片。");
});
async function fingerprint(f) {
  if (!crypto.subtle) throw new Error("双端选片需要 HTTPS 或 localhost。");
  const slice = 65536,
    mid = Math.floor(f.size / 2);
  const sample = new Blob([String(f.size), f.slice(0, slice), f.slice(mid, mid + slice), f.slice(Math.max(0, f.size - slice))]);
  const digest = await crypto.subtle.digest("SHA-256", await sample.arrayBuffer());
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}
function setLocal(file, fp) {
  if (twinUrl) URL.revokeObjectURL(twinUrl);
  twinUrl = URL.createObjectURL(file);
  twinFingerprint = fp;
}
const match = document.createElement("input");
match.type = "file";
match.id = "matchInput";
match.accept = "video/*,.mp4,.m4v,.mov,.webm";
match.hidden = true;
document.body.append(match);
match.onchange = handle(async () => {
  const f = match.files[0];
  match.value = "";
  if (!f) return;
  const fp = await fingerprint(f);
  if (media.kind !== "twin" || fp !== media.fingerprint || f.size !== media.size) throw new Error("文件特征不同，请选择对方使用的同一份原始文件。");
  setLocal(f, fp);
  renderMedia(media);
});
async function upload(file) {
  if (uploadController) throw new Error("已有上传任务。");
  if (file.size > 2147483648) throw new Error("单个共享文件上限为 2 GiB。两端已有影片时可选择“双端选片”。");
  await ensureRoom();
  const path = endpoint("/upload"),
    ctl = new AbortController();
  uploadController = ctl;
  const area = $("uploadProgress");
  area.hidden = false;
  const bar = area.querySelector("progress"),
    p = area.querySelector("p");
  bar.value = 0;
  p.textContent = "正在准备上传…";
  let uploadId = "";
  try {
    const u = await apiPath(path, "POST", {
      title: file.name,
      size: file.size,
      mediaId: media.id
    });
    uploadId = u.id;
    const parts = [],
      count = Math.ceil(file.size / u.partSize);
    for (let i = 0; i < count; i++) {
      const chunk = file.slice(i * u.partSize, (i + 1) * u.partSize);
      let part;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          part = await apiPath(path + "/" + u.id + "/" + (i + 1), "PUT", undefined, {
            body: chunk,
            signal: ctl.signal
          });
          break;
        } catch (e) {
          if (ctl.signal.aborted || attempt === 2 || e.status && e.status < 500) throw e;
        }
      }
      parts.push({
        partNumber: part.partNumber,
        etag: part.etag
      });
      bar.value = Math.round(100 * Math.min(file.size, (i + 1) * u.partSize) / file.size);
      p.textContent = "已上传 " + bar.value + "% · " + file.name;
    }
    if (ctl.signal.aborted) throw new DOMException("已取消上传", "AbortError");
    const r = await apiPath(path + "/" + u.id + "/finish", "POST", {
      parts
    });
    uploadId = "";
    accept(r);
    closeDlg($("local"));
    notify("影片已就绪，两人现在都可以播放。");
  } finally {
    if (uploadId) await apiPath(path + "/" + uploadId, "DELETE").catch(() => {});
    area.hidden = true;
    uploadController = null;
  }
}
$("abortUpload").onclick = () => uploadController?.abort();
$("fileInput").onchange = handle(async () => {
  const el = $("fileInput"),
    f = el.files[0];
  el.value = "";
  if (!f) return;
  if (mode === "upload") {
    await upload(f);
    return;
  }
  await ensureRoom();
  const fp = await fingerprint(f);
  if (media.kind === "twin" && media.fingerprint === fp) {
    setLocal(f, fp);
    renderMedia(media);
  } else {
    const r = await apiPath(endpoint("/source"), "POST", {
      kind: "twin",
      title: f.name,
      size: f.size,
      fingerprint: fp,
      mediaId: media.id
    });
    setLocal(f, fp);
    accept(r);
  }
  closeDlg($("local"));
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {lastFrame=Date.now();lastProgress=Date.now();healthSince=Date.now();void refresh();}
});
window.addEventListener("online", () => void refresh());
document.querySelector("nav .current").onclick = e => {
  e.preventDefault();
  $("main").scrollIntoView({
    block: "start"
  });
};
const voiceClient=createVoiceClient(payload=>apiPath(endpoint("/voice"),"POST",payload),()=>id);
const roomSocial=social(payload=>apiPath(endpoint("/chat"),"POST",payload),()=>id);
$("chatStatus").textContent="创建或加入房间后，就能一起聊天啦～";
displayPeople();
renderMedia(demo);
void poll();
if (location.hash.startsWith("#room=")) {
  handle(async () => {
    await enter(parseRoom(location.hash));
    notify("已加入双人放映室。");
  })();
}

// QR login uses the official passport endpoint; credentials stay in server memory, per seat.
let qrGeneration=0;
const authStatus=msg=>$('biliAuthStatus').textContent=msg;
async function authAction(action){return apiPath(endpoint('/bili-login'),action?'POST':'GET',action?{action}:undefined);}
async function showAuth(){if(!isSecureContext)throw Error('扫码登录需要 localhost 或 HTTPS。');await ensureRoom();if($('bili').open)closeDlg($('bili'));openDlg('biliAuth');const s=await authAction();authStatus(s.loggedIn?'已登录本座位，可请求账号有权观看的高清片源。':'未登录，请生成二维码。');}
$('biliLogin').onclick=handle(showAuth);$('biliInputLogin').onclick=handle(showAuth);
$('biliAuth').addEventListener('close',()=>{qrGeneration++;$('biliQR').hidden=true;});
$('biliGenerate').onclick=handle(async()=>{const gen=++qrGeneration,room=id;const r=await authAction('generate');if(gen!==qrGeneration||room!==id)return;const c=$('biliQR'),n=r.matrix.length,cell= Math.floor(300/(n+8));c.width=c.height=(n+8)*cell;const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='#000';r.matrix.forEach((row,y)=>row.forEach((v,x)=>{if(v)ctx.fillRect((x+4)*cell,(y+4)*cell,cell,cell);}));c.hidden=false;authStatus('请打开 B 站 App 扫码，并确认登录。');for(let k=0;k<75;k++){await new Promise(r=>setTimeout(r,2500));if(gen!==qrGeneration||room!==id)return;let p;try{p=await authAction('poll');}catch(e){authStatus(e.message);return;}if(gen!==qrGeneration||room!==id)return;if(p.status==='success'){c.hidden=true;authStatus('登录成功。关闭此窗口，重新选片或重新加载视频。');return;}if(p.status==='expired'){c.hidden=true;authStatus('二维码已过期，请重新生成。');return;}authStatus(p.status==='scanned'?'已扫码，请在手机确认。':'等待扫码…');}});
$('biliLogout').onclick=handle(async()=>{qrGeneration++;await authAction('logout');$('biliQR').hidden=true;authStatus('已清除本座位的登录会话。');if(media?.kind==='bilibili'){video.pause();stopDash();video.removeAttribute('src');video.load();promptVideo('已退出登录，请重新解析片源。','重新解析',()=>loadBili(media));}});

for(const [button,delta] of [['back10',-10],['forward10',10]]) $(button).onclick=handle(async()=>{const target=Math.max(0,Math.min(Number.isFinite(video.duration)?video.duration:604800,video.currentTime+delta));await command(id&&state?state.clock.playing:!video.paused,target);});
$('saveFilm').onclick=()=>notify(record(media,video.currentTime,{favorite:true,room:id})?'已收藏到我的片单 ♡':'收藏失败，请检查浏览器存储。');
$('resumeFilm').onclick=handle(async()=>{const saved=readLibrary().find(x=>x.key===mediaKey(media));if(!saved)throw Error('这部片还没有历史进度。');await command(false,Math.min(Number.isFinite(video.duration)?video.duration:saved.position,saved.position));notify('已恢复记录位置，点击播放继续。');});
let lastRecorded=0;video.addEventListener('timeupdate',()=>{if(video.currentTime>0&&Date.now()-lastRecorded>10000){lastRecorded=Date.now();record(media,video.currentTime,{room:id});}});window.addEventListener('pagehide',()=>{if(video.currentTime>0)record(media,video.currentTime,{room:id});});
$('inviteQR').onclick=handle(async()=>{const link=$('shareUrl').value;const {matrix}=await apiPath(endpoint('/invite-qr')+'?link='+encodeURIComponent(link));const c=$('inviteCanvas'),n=matrix.length,z=Math.max(1,Math.floor(280/(n+8)));c.width=c.height=(n+8)*z;const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='#251b35';matrix.forEach((row,y)=>row.forEach((v,x)=>{if(v)ctx.fillRect((x+4)*z,(y+4)*z,z,z)}));c.hidden=false;});
if(!location.hash){const mode=new URLSearchParams(location.search).get('start');if(mode){history.replaceState(null,'','/watch');if(mode==='create')$('create').click();else if(['online','local','bili'].includes(mode))openDlg(mode);else if(mode==='demo')$('demo').click();}}

$('movieVolume').oninput=()=>{video.volume=Number($('movieVolume').value);};
