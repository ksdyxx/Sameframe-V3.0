import QRCode from './vendor/QRCode/index.js';
import QRErrorCorrectLevel from './vendor/QRCode/QRErrorCorrectLevel.js';
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
export function createBiliLogin(fetcher=fetch) {
 const sessions=new Map(), pending=new Map();
 const key=(r,p)=>r+':'+p;
 async function request(op, q) {
  const url=new URL('/x/passport-login/web/qrcode/'+op,'https://passport.bilibili.com');
  if(q)url.searchParams.set('qrcode_key',q);
  let r;try{r=await fetcher(url,{redirect:'manual',signal:AbortSignal.timeout(10000),headers:{'User-Agent':'Mozilla/5.0','Referer':'https://www.bilibili.com/'}});}catch{fail(502,'无法连接 B 站登录服务。');}
  let j;try{j=await r.json();}catch{fail(502,'B 站登录响应无效。');}
  if(!r.ok||j.code!==0||!j.data)fail(502,'B 站登录服务暂不可用。');return [r,j.data];
 }
 function cookie(r,p){const k=key(r,p),s=sessions.get(k);if(!s||s.expires<Date.now()){sessions.delete(k);return '';}return s.cookie;}
 function logout(r,p){sessions.delete(key(r,p));pending.delete(key(r,p));}
 async function generate(r,p){const k=key(r,p),now=Date.now();for(const [k,v] of pending)if(v.expires<now)pending.delete(k);for(const [k,v] of sessions)if(v.expires<now)sessions.delete(k);if(pending.size>=128&&!pending.has(k))fail(429,'扫码请求过多。');const old=pending.get(k);if(old&&now-old.created<5000)fail(429,'请稍后重新生成二维码。');const [,d]=await request('generate');let u;try{u=new URL(d.url);}catch{fail(502,'登录链接无效。');}if(u.protocol!=='https:'||!['passport.bilibili.com','www.bilibili.com'].includes(u.hostname)||typeof d.qrcode_key!=='string'||d.qrcode_key.length>256)fail(502,'登录链接无效。');const qr=new QRCode(-1,QRErrorCorrectLevel.M);qr.addData(u.href);qr.make();pending.set(k,{qr:d.qrcode_key,created:now,expires:now+180000,last:0});return {matrix:qr.modules};}
 async function poll(r,p){const k=key(r,p),s=pending.get(k);if(!s||s.expires<Date.now()){pending.delete(k);return {status:'expired'};}if(Date.now()-s.last<1800)return {status:'waiting'};s.last=Date.now();const [res,d]=await request('poll',s.qr);if(pending.get(k)!==s)return {status:'expired'};if(d.code===86101)return {status:'waiting'};if(d.code===86090)return {status:'scanned'};if(d.code!==0){pending.delete(k);return {status:'expired'};}const cookies=(res.headers.getSetCookie?.()||[]).map(v=>v.split(';')[0]).filter(v=>/^(SESSDATA|DedeUserID|DedeUserID__ckMd5|bili_jct)=[^\r\n;]+$/.test(v));pending.delete(k);if(!cookies.some(v=>v.startsWith('SESSDATA=')))fail(502,'扫码成功但 B 站未返回会话，请重新扫码。');if(sessions.size>=128&&!sessions.has(k))sessions.delete(sessions.keys().next().value);sessions.set(k,{cookie:cookies.join('; '),expires:Date.now()+12*3600000});return {status:'success'};}
 return {cookie,logout,generate,poll};
}
