import {waitUntil} from '@vercel/functions'
import * as mail from '../cloud-email.mjs'
import {get,put,BlobPreconditionFailedError} from '@vercel/blob'
import {randomBytes,createHash,timingSafeEqual,scrypt} from 'node:crypto'
import {promisify} from 'node:util'
import {live,bankAction,charge,verify,webhook} from '../cloud-pay.mjs'

const token=()=>randomBytes(32).toString('hex')
const digest=s=>createHash('sha256').update(s).digest('hex')
const derive=(pw,salt)=>promisify(scrypt)(pw,salt,64,{N:32768,maxmem:64*1024*1024})
const valid=h=>typeof h==='string'&&/^[a-z0-9_]{2,24}$/.test(h)&&h!=='preview'
const headers={'Cache-Control':'private, no-store'}
const reply=(body,cookie)=>Response.json(body,{headers:cookie?{...headers,'Set-Cookie':cookie}:headers})
const fail=(status,message)=>{throw Object.assign(new Error(message),{status,publicMessage:message})}
const cookie=(value,age)=>'__Host-tipaway='+value+'; Path=/; Max-Age='+age+'; Secure; HttpOnly; SameSite=Lax'
const prefix=process.env.VERCEL_ENV==='production'?'prod/':'preview/'
async function read(path){
 const r=await get(prefix+path+'.json',{access:'private',useCache:false})
 if(!r)return null
 if(!r.blob.etag)throw Error()
 return {data:await new Response(r.stream).json(),etag:r.blob.etag}
}
async function write(path,data,etag){
 await put(prefix+path+'.json',JSON.stringify(data),{access:'private',addRandomSuffix:false,contentType:'application/json',...(etag?{allowOverwrite:true,ifMatch:etag}:{allowOverwrite:false})})
}
async function limit(req,group,max){
 const ip=req.headers.get('x-vercel-forwarded-for')||req.headers.get('x-real-ip')||'local'
 const path='limits/'+digest(group+ip)
 const r=await read(path)
 const recent=(r?.data||[]).filter(t=>Date.now()-t<600000)
 if(recent.length>=max)fail(429,'Please wait a few minutes and try again.')
 await write(path,[...recent,Date.now()],r?.etag)
}
const storage={read,write,fail,derive}
async function handle(req){
 const url=new URL(req.url)
 const route=url.searchParams.get('route')||url.pathname.slice(5)
 const post=req.method==='POST'
 if(!post&&req.method!=='GET')fail(405,'Unsupported method.')
 if(post&&!req.headers.get('content-type')?.startsWith('application/json'))fail(415,'JSON required.')
 const raw=post?await req.text():''
 if(raw.length>120000)fail(413,'Request too large.')
 if(route==='paystack/webhook'&&post){
  await webhook(storage,raw,req.headers.get('x-paystack-signature'))
  return reply({})
 }
 if(post&&req.headers.get('origin')&&new URL(req.headers.get('origin')).host!==req.headers.get('host'))fail(403,'Invalid origin.')
 const input=post?JSON.parse(raw):{}
 const [,user,sid]=req.headers.get('cookie')?.match(/(?:^|; *)__Host-tipaway=([a-z0-9_]{2,24})\.([a-f0-9]{64})(?:;|$)/)||[]
 const authorized=u=>sid&&u?.sessions?.[digest(sid)]>Date.now()
 const requireMail=()=>{if(!mail.enabled)fail(503,'Email is unavailable right now. Please try again later.')}
 if(post&&['forgot','reset'].includes(route)){
  requireMail()
  await limit(req,route,12)
  const resolve=()=>mail.resolveAccount(storage,input.handle)
  if(route==='forgot'){
   waitUntil(resolve().then(h=>h&&mail.forgot(storage,h)).catch(err=>{if(err.status!==429)console.error('Recovery email failed')}))
   return reply({ok:true})
  }
  const h=await resolve()
  if(!h)fail(400,'That code is invalid or expired. Request a new one if needed.')
  return reply(await mail.reset(storage,h,input),cookie('',0))
 }
 if(post&&route==='contact'){
  const {email,message}=input
  if(typeof email!=='string'||email.length>254||!/^\S+@\S+\.\S+$/.test(email)||typeof message!=='string'||!message.trim()||message.length>1500)fail(400,'Check your email and message.')
  await limit(req,'contact',5)
  await write('contact/'+token(),{email,message,at:Date.now()})
  return reply({ok:true})
 }
 if(post&&['signup','login'].includes(route)){
  const {name,password}=input
  const signup=route==='signup'
  if((signup&&!valid(input.handle))||typeof password!=='string'||password.length<8||password.length>128)fail(400,'Check your details and try again.')
  if(signup&&(typeof name!=='string'||!name.trim()||name.length>36))fail(400,'Enter your display name.')
  await limit(req,'auth',24)
  const h=signup?input.handle:await mail.resolveAccount(storage,input.handle)
  const path='users/'+h,r=h?await read(path):null
  if(signup&&r)fail(409,'That link is taken. Try another username.')
  const salt=r?.data.salt||token(),hash=await derive(password,salt)
  if(!signup&&(!r||!timingSafeEqual(hash,Buffer.from(r.data.hash,'hex'))))fail(401,'Check your email or username and password.')
  const u=r?.data||{salt,hash:hash.toString('hex'),profile:{name:name.trim(),handle:h,bio:'Thanks for supporting my work!',photo:''},sessions:{},tips:[]}
  const secret=token()
  u.sessions=Object.fromEntries(Object.entries(u.sessions).filter(([,end])=>end>Date.now()).slice(-4))
  u.sessions[digest(secret)]=Date.now()+86400000
  await write(path,u,r?.etag)
  return reply({id:h},cookie(h+'.'+secret,86400))
 }
 if(route==='session'||route==='logout'){
  const r=user&&await read('users/'+user)
  if(route==='session')return reply(authorized(r?.data)?{id:user}:null)
  if(!post)fail(405,'Use POST.')
  if(authorized(r?.data)){delete r.data.sessions[digest(sid)];await write('users/'+user,r.data,r.etag)}
  return reply({},cookie('',0))
 }
 const [h,action,...rest]=route.split('/')
 if(!valid(h)||rest.length)fail(404,'Unknown page.')
 if(action==='status'&&post)return reply(await verify(storage,h,input.ref))
 if(!['public','checkout'].includes(action)&&user!==h)fail(401,'Log in first.')
 const path='users/'+h,r=await read(path),u=r?.data
 if(!u)fail(404,'This page does not exist.')
 if(action==='public')return reply({...u.profile,ready:!!(live&&u.bank),payments:live})
 if(action==='checkout'&&post){
  if(!live||!u.bank)fail(409,'Payments are paused.')
  await limit(req,'checkout',20)
  return reply(await charge(storage,u,input))
 }
 if(!authorized(u)||user!==h)fail(401,'Session expired. Log in again.')
 if(post&&action==='test-emails')return reply(await mail.sendSamples(storage,u))
 if(action==='email'){
  if(post){
   requireMail()
   await limit(req,'email',16)
  }
  return reply(await mail.settings(storage,r,digest(sid),post?input:null))
 }
 if(action==='owner'){
  if(post){
   const {name,bio,photo}=input
   if(typeof name!=='string'||!name.trim()||name.length>36||typeof bio!=='string'||bio.length>200||typeof photo!=='string'||(photo&&!/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(photo)))fail(400,'Check your profile details.')
   u.profile={handle:h,name:name.trim(),bio,photo}
   await write(path,u,r.etag)
  }
  return reply({profile:u.profile,bank:u.bank?.label||'',pending:u.pending?.label||'',tips:u.tips,payments:live})
 }
 if(action==='notifications'){
  if(post&&Number.isSafeInteger(input.through)){
   u.seen=Math.max(u.seen||0,Math.min(input.through,u.tips[0]?.id||0))
   await write(path,u,r.etag)
  }
  const items=u.tips.slice(0,40).map(t=>({kind:'tip',id:t.id,at:t.at,amount:t.sum*100,seen:t.id<=(u.seen||0)}))
  return reply({items,unread:items.filter(t=>!t.seen).length})
 }
 if(live&&(action==='banks'||post&&['resolve','bank'].includes(action))){
  await limit(req,'bank',16)
  if(action==='bank'&&!u.pending){
   if(typeof input.password!=='string'||input.password.length>128||!timingSafeEqual(await derive(input.password,u.salt),Buffer.from(u.hash,'hex')))fail(403,'Check your password.')
  }
  const result=await bankAction(storage,u,action,input,sid)
  if(action==='bank')await write(path,u,r.etag)
  return reply(result)
 }
 fail(404,'This feature is unavailable.')
}
async function handler(req){
 try{return await handle(req)}
 catch(err){
  const conflict=err instanceof BlobPreconditionFailedError||/already exists/i.test(err.message)
  if(!err.publicMessage)console.error('TipAway request failed',err.constructor.name)
  return Response.json({error:err.publicMessage||(conflict?'Details changed. Refresh and retry.':'Could not complete this request. Please try again.')},{status:err.publicMessage?err.status:conflict?409:503,headers})
 }
}
export {handler as GET,handler as POST}
