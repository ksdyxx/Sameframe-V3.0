// SegmentBase/SIDX reader for fragmented MP4. One MediaSource, independent audio/video buffers.
export function parseSidx(bytes,baseOffset=0) {
 const v=new DataView(bytes instanceof ArrayBuffer?bytes:bytes.buffer,bytes instanceof ArrayBuffer?0:bytes.byteOffset,bytes.byteLength); let p=0;
 const u32=i=>v.getUint32(i),u64=i=>{const n=Number(v.getBigUint64(i));if(!Number.isSafeInteger(n))throw Error('SIDX 数值过大');return n;};
 while(p+8<=v.byteLength){let size=u32(p),head=8;if(size===1){size=u64(p+8);head=16;}if(size===0)size=v.byteLength-p;if(size<head||p+size>v.byteLength)throw Error('SIDX box 不完整');
  if(u32(p+4)===0x73696478){let i=p+head;const version=v.getUint8(i);i+=8;const scale=u32(i);i+=4;if(!scale||version>1)throw Error('SIDX 格式不支持');let t=version?u64(i):u32(i);i+=version?8:4;const offset=version?u64(i):u32(i);i+=version?8:4;i+=2;const count=v.getUint16(i);i+=2;let start=baseOffset+p+size+offset;const segments=[];if(!count||i+count*12>p+size)throw Error('SIDX 索引不完整');
   for(let k=0;k<count;k++,i+=12){const raw=u32(i),len=raw&0x7fffffff,dur=u32(i+4);if(raw>>>31||!len||!dur)throw Error('不支持多级 SIDX');segments.push({start,end:start+len-1,time:t/scale,endTime:(t+dur)/scale});start+=len;t+=dur;}return segments;
  }p+=size;
 }throw Error('未找到视频 SIDX 索引');
}
const mime=t=>`${t.mime}; codecs="${t.codec}"`;
const range=s=>{const [a,b]=s.split('-').map(Number);if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<0||b<a||b-a>64*1024*1024)throw Error('视频索引范围异常');return [a,b];};
export function findSegment(segments,t){let a=0,b=segments.length;while(a<b){const m=(a+b)>>1;if(segments[m].endTime<=t+.015)a=m+1;else b=m;}return Math.min(a,segments.length-1);}
export function createDashPlayer(video,stream,onError=()=>{}) {
 const MS=globalThis.MediaSource||globalThis.ManagedMediaSource;
 if(!MS)throw Error('当前浏览器不支持 DASH，请使用新版 Edge、Chrome 或 Safari。');
 const candidates=stream.videos.filter(t=>MS.isTypeSupported(mime(t)));
 if(!candidates.length||!MS.isTypeSupported(mime(stream.audio)))throw Error('设备不支持当前高清编码，请切换 1080P 或使用新版浏览器。');
 const selected=candidates[0],ms=new MS(),url=URL.createObjectURL(ms),ctl=new AbortController();let timer=null,closed=false,tracks=[],working=false;
 const on=(obj,event)=>new Promise((resolve,reject)=>{const clean=()=>{obj.removeEventListener(event,ok);obj.removeEventListener('error',bad);obj.removeEventListener('abort',bad);ctl.signal.removeEventListener('abort',bad);};const ok=()=>{clean();resolve();},bad=()=>{clean();reject(Error('高清播放器操作中断'));};obj.addEventListener(event,ok,{once:true});obj.addEventListener('error',bad,{once:true});obj.addEventListener('abort',bad,{once:true});ctl.signal.addEventListener('abort',bad,{once:true});if(ctl.signal.aborted)bad();});
 async function fetchRange(track,a,b){let last;for(const u of track.urls){try{const r=await fetch(u,{headers:{Range:`bytes=${a}-${b}`},cache:'no-store',signal:AbortSignal.any([ctl.signal,AbortSignal.timeout(60000)])});if(r.status!==206||!new RegExp(`^bytes ${a}-${b}/\\d+$`).test(r.headers.get('content-range')||''))throw Error('高清分段响应不完整');const buf=await r.arrayBuffer();if(buf.byteLength!==b-a+1)throw Error('高清分段字节缺失');return buf;}catch(e){last=e;if(closed)throw e;}}throw last||Error('无可用高清线路');}
 async function append(sb,buf){if(closed)return;sb.appendBuffer(buf);await on(sb,'updateend');}
 async function remove(sb,a,b){if(b<=a||closed)return;sb.remove(a,b);await on(sb,'updateend');}
 async function prepare(t){const sb=ms.addSourceBuffer(mime(t)),[a,b]=range(t.init),[i,j]=range(t.index);const [init,idx]=await Promise.all([fetchRange(t,a,b),fetchRange(t,i,j)]);const segments=parseSidx(idx,i);await append(sb,init);return {t,sb,segments};}
 function bufferedEnd(sb,t){for(let i=0;i<sb.buffered.length;i++)if(sb.buffered.start(i)<=t+.12&&sb.buffered.end(i)>t+.015)return sb.buffered.end(i);return t;}
 async function fill({t,sb,segments}){const at=video.currentTime||0;const last=segments.at(-1).endTime;const tail=bufferedEnd(sb,at);if(tail>=last-.08||tail-at>=25||at>=last-.05)return;
   // Keep memory bounded, including disjoint buffered regions after a long seek.
   if(at>45&&sb.buffered.length&&sb.buffered.start(0)<at-40)await remove(sb,0,at-35);
   if(sb.buffered.length&&sb.buffered.end(sb.buffered.length-1)>at+90)await remove(sb,at+65,Math.max(at+66,ms.duration||last));
   const seg=segments[findSegment(segments,tail)];const buf=await fetchRange(t,seg.start,seg.end);
   if(closed)return;try{await append(sb,buf);}catch(e){if(e.name!=='QuotaExceededError')throw e;await remove(sb,0,Math.max(0,at-8));await append(sb,buf);}
 }
 function fail(e){if(!closed){clearInterval(timer);onError(e);}}
 async function tick(){if(working||closed||!['open','ended'].includes(ms.readyState))return;working=true;try{await Promise.all(tracks.map(fill));if(tracks.length&&tracks.every(({sb,segments})=>bufferedEnd(sb,video.currentTime||0)>=segments.at(-1).endTime-.08)&&video.currentTime>ms.duration-25){if(ms.readyState==='open'&&!tracks.some(t=>t.sb.updating))ms.endOfStream();}}catch(e){fail(e);}finally{working=false;}}
 const ready=(async()=>{await on(ms,'sourceopen');ms.duration=stream.duration;tracks=await Promise.all([prepare(selected),prepare(stream.audio)]);await Promise.all(tracks.map(fill));if(closed)return;timer=setInterval(tick,250);})().catch(e=>{if(!closed)throw e;});
 video.disableRemotePlayback=true;video.src=url;
 function destroy(){if(closed)return;closed=true;clearInterval(timer);ctl.abort();URL.revokeObjectURL(url);}
 return {ready,destroy,codec:selected.codec,width:selected.width,height:selected.height};
}
