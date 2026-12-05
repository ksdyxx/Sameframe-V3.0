// Only URLs already resolved by the public Bilibili playback API are accepted.
// No cookies, authentication, access-control workarounds, downloads or persistent cache.
const CHUNK = 1024 * 1024;
const fail = (code, message) => { throw Object.assign(new Error(message), {code}); };
const allowed = value => { try { const u=new URL(value); return u.protocol==='https:' && !u.username && !u.password && !u.port && /(^|\.)(bilivideo\.com|bilivideo\.cn|bilibili\.com)$/.test(u.hostname); } catch { return false; } };
export function createRelay(fetcher = fetch) {
  const grants = new Map();
  function issue(room, peer, media, urls) {
    const now=Date.now();
    for (const [k,v] of grants) if (v.expires < now || (v.room===room && v.peer===peer && v.media===media)) grants.delete(k);
    while(grants.size>=256) grants.delete(grants.keys().next().value);
    return urls.filter(allowed).map(url=>{
      const token=crypto.randomUUID().replaceAll('-','');
      grants.set(token,{room,peer,media,url,expires:now+6*3600000});
      return `/api/rooms/${room}/bili-relay/${token}`;
    });
  }
  function get(token,room) {
    const v=grants.get(token);
    if (!v || v.room!==room || v.expires<Date.now()) fail(404,'播放线路已过期，请重新解析。');
    return v;
  }
  async function chunk(v,start,end,signal) {
    if (!allowed(v.url)) fail(403,'无效视频线路。');
    let last;
    for(let n=0;n<3;n++) {
      if(signal.aborted) throw signal.reason;
      try {
        const r=await fetcher(v.url,{redirect:'manual',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),headers:{Range:`bytes=${start}-${end}`,'Accept-Encoding':'identity','Referer':'https://www.bilibili.com/','User-Agent':'Mozilla/5.0'}});
        if(r.status!==206) {
          await r.body?.cancel();
          if(r.status>=500) { last=new Error(`CDN ${r.status}`); continue; }
          fail(502,`视频 CDN 未接受分段请求（HTTP ${r.status}），可切换直连。`);
        }
        const m=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.headers.get('content-range')||'');
        const total=Number(m?.[3]), actualEnd=Number(m?.[2]);
        if(!m || !Number.isSafeInteger(total) || total<=0 || Number(m[1])!==start || actualEnd!==Math.min(end,total-1) || (v.total && v.total!==total)) { await r.body?.cancel(); fail(502,'CDN 返回了不一致的视频分段。'); }
        const expected=actualEnd-start+1;
        if(expected>CHUNK || expected<=0) {await r.body?.cancel(); fail(502,'CDN 分段大小异常。');}
        const reader=r.body?.getReader();
        if(!reader) throw new Error('missing body');
        const bytes=new Uint8Array(expected); let pos=0;
        try { while(true) {const {done,value}=await reader.read(); if(done) break; if(pos+value.length>expected) throw new Error('oversize'); bytes.set(value,pos); pos+=value.length;} }
        finally {await reader.cancel().catch(()=>{});}
        if(pos!==expected) throw new Error('short range');
        v.total=total;
        return bytes;
      } catch(e) { if((Number.isInteger(e.code) && e.code>=400) || signal.aborted) throw e; last=e; }
    }
    fail(502,'视频分段多次下载失败，请重试或切换直连。');
  }
  async function serve(req,v) {
    const ctl=new AbortController(), signal=AbortSignal.any([req.signal,ctl.signal]);
    const range=req.headers.get('range'), m=range && /^bytes=(\d*)-(\d*)$/.exec(range);
    if(range && (!m || (!m[1]&&!m[2]))) return new Response(null,{status:416});
    // Probe a single byte only once to establish length; never accept a full unbounded upstream response.
    if(!v.total) await chunk(v,0,0,signal);
    const total=v.total;
    let start=0,end=total-1;
    if(m) {if(m[1]) {start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]));} else start=Math.max(0,total-Number(m[2]));}
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>end||start>=total) return new Response(null,{status:416,headers:{'Content-Range':`bytes */${total}`}});
    const headers={'Content-Type':'video/mp4','Content-Length':String(end-start+1),'Accept-Ranges':'bytes','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
    if(range)headers['Content-Range']=`bytes ${start}-${end}/${total}`;
    if(req.method==='HEAD')return new Response(null,{status:range?206:200,headers});
    let pos=start;
    // Resolve the first piece before committing the HTTP headers.
    let first=await chunk(v,pos,Math.min(end,pos+CHUNK-1),signal);
    const stream=new ReadableStream({async pull(c){try{const bytes=first||await chunk(v,pos,Math.min(end,pos+CHUNK-1),signal);first=null;pos+=bytes.length;c.enqueue(bytes);if(pos>end)c.close();}catch(e){c.error(e);}},cancel(){ctl.abort();}});
    return new Response(stream,{status:range?206:200,headers});
  }
  function revoke(room,peer){for(const [k,v] of grants)if(v.room===room&&v.peer===peer)grants.delete(k);}
  return {issue,get,serve,revoke};
}
