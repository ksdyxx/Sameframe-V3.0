// Ephemeral, opt-in voice signaling, isolated from movie playback signaling.
import {randomUUID} from 'node:crypto';
export function createVoice({iceServers=[{urls:'stun:stun.l.google.com:19302'}],now=Date.now}={}){
 const rooms=new Map(),ttl=25000;
 const fail=(code,msg)=>{throw Object.assign(new Error(msg),{code})};
 return (key,who,members,body)=>{
  const op=body?.op;
  for(const [k,r] of rooms){let changed=false;for(const [p,s] of r.peers)if(now()-s.seen>ttl){r.peers.delete(p);changed=true;}if(!r.peers.size)rooms.delete(k);else if(changed){r.generation=randomUUID();for(const s of r.peers.values())s.queue=[];}}
  let room=rooms.get(key);if(!room){if(op!=='join')return {active:false};if(rooms.size>=500)fail(503,'语音房间已满');room={generation:randomUUID(),peers:new Map()};rooms.set(key,room);}
  const reset=()=>{room.generation=randomUUID();for(const s of room.peers.values())s.queue=[];};
  for(const p of room.peers.keys())if(!members.includes(p)){room.peers.delete(p);reset();}
  if(op==='leave'){if(room.peers.delete(who))reset();if(!room.peers.size)rooms.delete(key);return {active:false};}
  if(op==='join'){if(!room.peers.has(who)){if(room.peers.size>=2)fail(409,'语音座位已满');room.peers.set(who,{seen:now(),queue:[]});reset();}}
  const self=room.peers.get(who);if(!self)return {active:false};self.seen=now();
  const others=[...room.peers.keys()].filter(x=>x!==who),other=others[0];
  if(op==='signal'){
   const m=body.message;if(!other||body.generation!==room.generation)fail(409,'语音连接已更新');
   if(!m||!['offer','answer','ice'].includes(m.type))fail(400,'无效语音信令');
   const initiator=[...room.peers.keys()][0]===who;
   if(m.type==='offer'||m.type==='answer'){if((m.type==='offer')!==initiator||m.description?.type!==m.type||typeof m.description.sdp!=='string'||m.description.sdp.length>32000)fail(400,'无效语音描述');}
   else if(!m.candidate||typeof m.candidate.candidate!=='string'||m.candidate.candidate.length>2000)fail(400,'无效 ICE');
   const target=room.peers.get(other);if(target.queue.length>=96)fail(429,'语音信令过多');target.queue.push(m);return {ok:true};
  }
  if(!['join','poll'].includes(op))fail(400,'无效语音操作');
  return {active:true,paired:!!other,initiator:[...room.peers.keys()][0]===who,generation:room.generation,messages:self.queue.splice(0),iceServers};
 };
}
