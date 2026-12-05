import {randomBytes} from 'node:crypto';
const token=()=>randomBytes(24).toString('hex');
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
export function createCast({iceServers=[{urls:'stun:stun.l.google.com:19302'}],now=Date.now,voice}={}){
 const rooms=new Map(), ttl=120000, limit=128;
 const push=(r,to,msg)=>{if(r[to].queue.length>=limit)throw Error('signal queue full');r[to].queue.push(msg)};
 const seat=()=>({key:token(),seen:now(),queue:[]});
 return async function cast(req){
  const url=new URL(req.url), op=url.pathname.split('/').pop();
  for(const [id,r] of rooms){if(now()-r.host.seen>ttl)rooms.delete(id);else if(r.guest&&now()-r.guest.seen>ttl){r.guest=null; r.host.queue=[{type:'peer-left'}]}}
  let b={};if(req.method==='POST'){
   try{const reader=req.body.getReader();let n=0,chunks=[];while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>65536){await reader.cancel();return json({error:'请求过大'},413)}chunks.push(value)}b=JSON.parse(Buffer.concat(chunks).toString());if(!b||typeof b!=='object'||Array.isArray(b))throw Error();}catch{return json({error:'请求格式错误'},400)}
  }
  if(op==='create'&&req.method==='POST'){if(rooms.size>=500)return json({error:'房间已满'},503);const id=token(),r={host:seat(),guest:null};rooms.set(id,r);return json({id,key:r.host.key,iceServers});}
  const id=b.id||url.searchParams.get('id'),r=rooms.get(id);if(!r)return json({error:'房间已失效，请重新创建'},404);
  if(op==='join'&&req.method==='POST'){if(r.guest)return json({error:'已有好友入座'},409);r.guest=seat();r.host.queue=[{type:'peer-joined'}];return json({id,key:r.guest.key,iceServers});}
  const key=req.headers.get('authorization')?.replace(/^Bearer /,'');const role=key===r.host.key?'host':r.guest&&key===r.guest.key?'guest':null;
  if(!role)return json({error:'无权访问此座位'},403);const me=r[role],other=role==='host'?'guest':'host';me.seen=now();
  if(op==='poll'&&req.method==='GET')return json({messages:me.queue.splice(0),peer:!!r[other],chat:(r.chat||[]).map(({sender,...m})=>({...m,self:sender===role}))});
  if(op==='voice'&&req.method==='POST'&&voice){try{return json(voice('cast:'+id,me.key,[r.host.key,...(r.guest?[r.guest.key]:[])],b));}catch(e){return json({error:e.message},e.code||500);}}
  if(op==='chat'&&req.method==='POST'){const type=b.type,text=typeof b.text==='string'?b.text.trim():'';if(!['chat','reaction'].includes(type)||!text||text.length>300||(type==='reaction'&&!['heart','star','popcorn'].includes(text)))return json({error:'消息无效'},400);r.chat ||= [];const last=r.chat.filter(m=>m.sender===role).at(-1);if(last&&now()-last.at<350)return json({error:'发送太快啦'},429);r.chat.push({id:token(),type,text,at:now(),sender:role});r.chat=r.chat.slice(-60);return json({chat:r.chat.map(({sender,...m})=>({...m,self:sender===role}))});}
  if(op==='leave'&&req.method==='POST'){if(role==='host')rooms.delete(id);else{r.guest=null;r.host.queue=[{type:'peer-left'}]}return json({ok:true});}
  if(op==='signal'&&req.method==='POST'){
   if(!r[other])return json({error:'对方尚未入座'},409);
   const m=b.message;if(!m||typeof m!=='object')return json({error:'无效信令'},400);
   const valid= (role==='host'&&['offer','stopped'].includes(m.type))||(role==='guest'&&['answer','request'].includes(m.type))||m.type==='ice';
   if(!valid|| (['offer','answer','ice'].includes(m.type)&&(!m.generation||typeof m.generation!=='string'||m.generation.length>100)) || (m.type==='request'&&!['play','pause'].includes(m.action)))return json({error:'无效信令'},400);
   if(m.type==='offer')r.guest.queue=[];
   try{push(r,other,m)}catch{return json({error:'信令队列已满，请重新连接'},429)}return json({ok:true});
  }
  return json({error:'未知操作'},404);
 }
}
