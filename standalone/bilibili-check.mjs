import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createServer} from './server.mjs';
import {resolveVideo, resolveStream} from '../shared/bilibili.mjs';
const BV = 'BV1B7411m7LV';
const streamURL = 'https://example.bilivideo.com/fixture.mp4?token=test';
let upstreamCalls = [];
const mock = async input => {
  const u = new URL(input); upstreamCalls.push(u.href);
  if (u.hostname === 'b23.tv') return new Response(null,{status:302,headers:{location:u.pathname === '/evil' ? 'https://evil.example/video/'+BV : 'https://www.bilibili.com/video/'+BV+'?p=2'}});
  assert.equal(u.hostname,'api.bilibili.com');
  if (u.pathname === '/x/web-interface/view') return Response.json({code:0,data:{bvid:BV,title:'测试 B 站影片',rights:{pay:0},pages:[{page:1,cid:101,part:'第一集'},{page:2,cid:102,part:'第二集'}]}});
  assert.equal(u.pathname,'/x/player/playurl');
  assert.equal(u.searchParams.get('platform'),'html5');
  const requested=Number(u.searchParams.get('qn'));
  assert.ok([16,32,64,80].includes(requested));
  if(requested===80) assert.equal(u.searchParams.get('high_quality'),'1');
  return Response.json({code:0,data:{format:'mp4',quality:Math.min(requested,64),timelength:24000,durl:[{url:streamURL,length:24000,backup_url:['https://evil.example/x','https://backup.bilivideo.cn/fixture.mp4']}]}});
};
test('解析 BV、av、完整链接、分享文本、短链与分 P；拒绝外站跳转',async()=>{
  assert.equal((await resolveVideo(BV,mock)).cid,101);
  assert.equal((await resolveVideo('av123',mock)).cid,101);
  assert.equal((await resolveVideo('分享 https://www.bilibili.com/video/'+BV+'/?p=2',mock)).cid,102);
  assert.equal((await resolveVideo('https://b23.tv/ok',mock)).cid,102);
  assert.equal((await resolveVideo('https://player.bilibili.com/player.html?bvid='+BV+'&cid=102',mock)).cid,102);
  await assert.rejects(resolveVideo('https://b23.tv/evil',mock),{code:400});
  assert.ok(!upstreamCalls.some(v=>v.includes('evil.example')));
  await assert.rejects(resolveVideo('https://www.bilibili.com/bangumi/play/ep123',mock),{code:400});
  await assert.rejects(resolveVideo('https://bilibili.com.evil.example/video/'+BV,mock),{code:400});
  await assert.rejects(resolveVideo('https://www.bilibili.com/video/'+BV+'?p=3',mock),{code:422});
});
test('拒绝试看片段、非 MP4、外站流和付费视频',async()=>{
  const m={bvid:BV,cid:101};
  const withData = data => async()=>Response.json({code:0,data});
  await assert.rejects(resolveStream(m,withData({is_preview:1,format:'mp4',durl:[{url:streamURL}]}),64),{code:422});
  await assert.rejects(resolveStream(m,withData({format:'flv',durl:[{url:streamURL}]}),64),{code:422});
  await assert.rejects(resolveStream(m,withData({format:'mp4',durl:[{url:'https://evil.example/vid.mp4'}]}),64),{code:422});
  await assert.rejects(resolveVideo(BV,withData({bvid:BV,rights:{pay:1},pages:[]})),{code:422});
  assert.deepEqual((await resolveStream(m,mock,64)).urls,[streamURL,'https://backup.bilivideo.cn/fixture.mp4']);
});
test('双人房间切换 B 站片源、分别取流、播放暂停跳播和旧片源拒绝',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'sameframe-bili-'));
  const server=await createServer(dir,{biliFetch:mock});
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port+'/api/rooms';
  const A='a'.repeat(32), B='b'.repeat(32), C='c'.repeat(32);
  async function call(who,route,method='GET',data,status=200){
    const r=await fetch(base+route,{method,headers:{'X-Viewer':who,'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
    const j=await r.json();assert.equal(r.status,status,JSON.stringify(j));return j;
  }
  let s=await call(A,'','POST',undefined,201), room='/'+s.id;
  await call(B,room+'/join','POST');
  const old=s.media.id;
  await call(A,room+'/source','POST',{mediaId:old,kind:'bilibili',url:'https://b23.tv/evil'},400);
  assert.equal((await call(B,room)).media.id,old);
  s=await call(A,room+'/source','POST',{mediaId:old,kind:'bilibili',url:'https://b23.tv/ok',quality:64});
  assert.equal(s.media.kind,'bilibili');assert.equal(s.media.cid,102);assert.equal(s.media.page,2);assert.equal(s.clock.playing,false);
  assert.deepEqual((await call(B,room)).media,s.media);
  const stream=room+'/bili-stream/'+s.media.id;
  for(const p of [A,B]) assert.equal((await call(p,stream+'?quality=64')).urls[0],streamURL);
  const [a,b]=await Promise.all([call(A,stream+'?quality=64'),call(B,stream+'?quality=32')]);
  assert.equal(a.requestedQuality,64);assert.equal(a.quality,64);
  assert.equal(b.requestedQuality,32);assert.equal(b.quality,32);
  assert.notDeepEqual(a.relayUrls,b.relayUrls);
  assert.deepEqual((await call(A,room)).clock,s.clock);
  await call(A,stream+'?quality=999','GET',undefined,400);
  await call(C,stream,'GET',undefined,403);
  for(const [p,playing,position] of [[A,true,0],[B,false,8],[A,false,18],[B,true,18]]){
    s=await call(p,room+'/command','POST',{mediaId:s.media.id,revision:s.clock.revision,playing,position});
    assert.deepEqual((await call(p===A?B:A,room)).clock,s.clock);
  }
  s=await call(B,room+'/source','POST',{mediaId:s.media.id,kind:'demo'});
  await call(A,stream,'GET',undefined,409);
  assert.equal(s.media.kind,'demo');
});

test('画质请求和实际返回分离，默认1080P，拒绝非法选项',async()=>{
  const m={bvid:BV,cid:101};
  const high=await resolveStream(m,mock,64);
  assert.equal(high.requestedQuality,64);assert.equal(high.quality,64);
  const low=await resolveStream(m,mock,16);
  assert.equal(low.requestedQuality,16);assert.equal(low.quality,16);
  await assert.rejects(resolveStream(m,mock,999),{code:400});
});
