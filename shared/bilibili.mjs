// Public video playback; use only the individual viewer’s authorized session. No DRM handling.
const error = (code, message) => { throw Object.assign(new Error(message), {code}); };
const BV = /^BV[0-9A-Za-z]{10}$/;
const AV = /^av([1-9]\d{0,14})$/i;
const allowedPage = new Set(['www.bilibili.com','bilibili.com','m.bilibili.com','player.bilibili.com']);
const number = x => Number.isSafeInteger(Number(x)) && Number(x) > 0;
function inputURL(text) {
  const raw = String(text || '').trim();
  if (BV.test(raw) || AV.test(raw)) return new URL('https://www.bilibili.com/video/' + raw);
  const link = raw.match(/https?:\/\/[^\s<>"，。；！？]+/i)?.[0];
  let url;
  try { url = new URL(link || raw); } catch { error(400, '请粘贴 B 站视频链接、BV 号或 b23.tv 分享链接。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port || url.href.length > 3000) error(400, 'B 站链接格式不正确。');
  return url;
}
export function parseVideoURL(url) {
  if (!allowedPage.has(url.hostname)) error(400, '只支持 B 站普通视频页和官方外链播放器地址。');
  let key;
  if (url.hostname === 'player.bilibili.com' && url.pathname === '/player.html') {
    key = url.searchParams.get('bvid') || (url.searchParams.has('aid') ? 'av' + url.searchParams.get('aid') : '');
  } else key = /^\/video\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  const av = AV.exec(key || '');
  if (!BV.test(key || '') && !av) error(400, '仅支持普通 BV/av 视频，不支持番剧、直播及其他页面。');
  const page = Number(url.searchParams.get('p') || 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) error(400, '视频分 P 参数无效。');
  const cid = url.hostname === 'player.bilibili.com' ? url.searchParams.get('cid') : null;
  if (cid !== null && !number(cid)) error(400, '视频 CID 无效。');
  return { ...(av ? {aid: av[1]} : {bvid:key}), page, cid: cid === null ? null : Number(cid) };
}
async function request(fetcher, url, cookie = "") {
  try {
    return await fetcher(url, {redirect:'manual', signal:AbortSignal.timeout(10000), headers:{'Accept':'application/json, */*','User-Agent':'Mozilla/5.0','Referer':'https://www.bilibili.com/', ...(cookie && url.hostname==='api.bilibili.com'?{'Cookie':cookie}:{})}});
  } catch { error(502, '服务器暂时无法连接 B 站，请检查网络后重试。'); }
}
async function api(fetcher, path, params, cookie = "") {
  const url = new URL(path, 'https://api.bilibili.com');
  url.search = new URLSearchParams(params).toString();
  const res = await request(fetcher, url, cookie);
  if (!res.ok) { await res.body?.cancel(); error(502, `B 站接口返回 HTTP ${res.status}，可能存在访问限制，请稍后重试。`); }
  let result;
  try { result = await res.json(); } catch { error(502, 'B 站接口未返回有效数据。'); }
  if (result.code !== 0 || !result.data) error(422, `B 站暂不提供该视频的公开播放信息（${String(result.code ?? '未知').slice(0, 20)}）。`);
  return result.data;
}
export async function resolveVideo(text, fetcher = fetch) {
  let url = inputURL(text);
  for (let i = 0; url.hostname === 'b23.tv' && i < 4; i++) {
    if (!/^\/[a-zA-Z0-9_-]{1,100}\/?$/.test(url.pathname)) error(400, 'B 站短链接格式不正确。');
    const safe = new URL(url.pathname, 'https://b23.tv');
    const res = await request(fetcher, safe);
    const target = res.headers.get('location');
    await res.body?.cancel();
    if (res.status < 300 || res.status >= 400 || !target) error(422, '短链接无法展开，请复制 B 站完整视频地址。');
    url = inputURL(new URL(target, safe).href);
  }
  const {bvid, aid, page, cid} = parseVideoURL(url);
  const info = await api(fetcher, '/x/web-interface/view', bvid ? {bvid} : {aid});
  if (!BV.test(info.bvid || '') || !Array.isArray(info.pages) || info.rights?.pay || info.rights?.arc_pay || info.rights?.ugc_pay || info.rights?.is_stein_gate) error(422, '仅支持无需付费的普通公开视频。');
  const part = info.pages.find(p => cid !== null ? Number(p.cid) === cid : Number(p.page) === page);
  if (!part || !number(part.cid) || !number(part.page)) error(422, '没有找到指定的分 P 视频。');
  const title = String(info.title || info.bvid) + (info.pages.length > 1 ? ` · P${part.page} ${part.part || ''}` : '');
  return {bvid:info.bvid, cid:Number(part.cid), page:Number(part.page), title, originalUrl:`https://www.bilibili.com/video/${info.bvid}/?p=${part.page}`};
}
export async function resolveStream(media, fetcher = fetch, requested = 80, cookie = "") {
  if (![16,32,64,80,112,116,120].includes(requested)) error(400, "不支持此画质选项。");
  if (requested >= 80) return resolveDash(media, fetcher, requested, cookie);
  if (![16,32,64,80].includes(requested)) error(400, '不支持此画质选项。');
  const data = await api(fetcher, '/x/player/playurl', {bvid:media.bvid, cid:String(media.cid), platform:'html5', fnval:'1', fnver:'0', qn:String(requested), ...(requested===80?{high_quality:'1'}:{})});
  if (data.is_preview || data.drm || !Array.isArray(data.durl) || data.durl.length !== 1 || !/^mp4/i.test(String(data.format || ''))) error(422, 'B 站未提供可直接播放的完整公开 MP4（可能是分段、付费或受限视频）。');
  const part = data.durl[0];
  if (Number(data.timelength) > 0 && Number(part.length) > 0 && Number(part.length) < Number(data.timelength) - 2000) error(422, 'B 站只返回了部分视频，无法同步完整影片。');
  const urls = [part.url, ...(Array.isArray(part.backup_url) ? part.backup_url : [])].filter(v => {
    try { const u = new URL(v); return u.protocol === 'https:' && !u.username && !u.password && !u.port && /(^|\.)(bilivideo\.com|bilivideo\.cn|bilibili\.com)$/.test(u.hostname); } catch { return false; }
  });
  if (!urls.length) error(422, 'B 站未返回可用的 HTTPS 视频流。');
  return {urls:[...new Set(urls)].slice(0, 5), quality:Number(data.quality) || null, requestedQuality:requested};
}

function safeURLs(part) {return [part.baseUrl||part.base_url,...(part.backupUrl||part.backup_url||[])].filter(v=>{try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&/(^|\.)(bilivideo\.com|bilivideo\.cn|bilibili\.com)$/.test(u.hostname);}catch{return false;}}).slice(0,3);}
function track(p,kind){const base=p.SegmentBase||p.segment_base||{},init=base.Initialization||base.initialization,index=base.indexRange||base.index_range,urls=safeURLs(p);if(!urls.length||!/^\d+-\d+$/.test(init||'')||!/^\d+-\d+$/.test(index||'')||typeof p.codecs!=='string'||!/^[-.a-zA-Z0-9]+$/.test(p.codecs))return null;return {urls,init,index,codec:p.codecs,mime:kind+'/mp4',quality:Number(p.id),width:Number(p.width)||0,height:Number(p.height)||0,bandwidth:Number(p.bandwidth)||0};}
export async function resolveDash(media,fetcher=fetch,requested=80,cookie='') {
 const data=await api(fetcher,'/x/player/playurl',{bvid:media.bvid,cid:String(media.cid),qn:String(requested),fnval:'144',fnver:'0',fourk:'1'},cookie);
 if(data.is_preview||data.drm||data.dash?.drm||!data.dash)error(422,'B 站未提供可用的高清 DASH 片源（需登录或视频不支持高清）。');
 const rank=[80,112,116,120];const limit=rank.indexOf(requested);
 const candidates=(data.dash.video||[]).map(p=>track(p,'video')).filter(t=>t&&rank.indexOf(t.quality)>=0&&rank.indexOf(t.quality)<=limit&&(t.width>=1920||t.height>=1080)&&(t.quality!==120||t.width>=3840||t.height>=2160));
 if(!candidates.length)error(422,'未获得至少 1080P 的原始视频流。请扫码登录自己的 B 站账号，并确认原视频支持该画质；不会自动降到 720P。');
 const audio=(data.dash.audio||[]).map(p=>track(p,'audio')).filter(t=>t&&t.codec.startsWith('mp4a')).sort((a,b)=>b.bandwidth-a.bandwidth)[0];
 if(!audio)error(422,'未找到兼容的 AAC 音频轨。');
 const best=Math.max(...candidates.map(t=>rank.indexOf(t.quality)));const videos=candidates.filter(t=>rank.indexOf(t.quality)===best).sort((a,b)=>Number(!a.codec.startsWith('avc1'))-Number(!b.codec.startsWith('avc1'))||b.bandwidth-a.bandwidth).slice(0,5);
 const duration=Number(data.dash.duration)||Number(data.timelength)/1000;if(!Number.isFinite(duration)||duration<=0||duration>604800)error(422,'视频时长无效。');
 return {kind:'dash',quality:rank[best],requestedQuality:requested,duration,videos,audio};
}
