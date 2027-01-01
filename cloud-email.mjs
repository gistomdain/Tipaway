import {readFileSync} from 'node:fs'
const logo=readFileSync(new URL('./TipAway-logo.png',import.meta.url)).toString('base64')
import {createHash,createHmac,randomInt,randomUUID,timingSafeEqual} from 'node:crypto'
const key=process.env.RESEND_API_KEY?.trim()
const from=process.env.EMAIL_FROM?.trim()
export const enabled=!!(key&&from&&process.env.VERCEL_ENV==='production')
const mode='live'
const transport=(...args)=>fetch(...args)
 async function deliver(to,title,body,token,timeout=10000){
 const prefix=mode==='live'?'':'[Test] '
 const foot='TipAway · Manage email alerts under the notification bell.'
 const html=`<div style="background:#faf6ee;padding:26px;font:16px Arial;color:#301c13"><div style="max-width:440px;margin:auto;background:#fffefa;border-radius:22px;overflow:hidden"><div style="background:#fffefa;border-top:6px solid #E5701C;padding:26px 26px 0"><img src="cid:tipaway-logo" alt="TipAway" width="172" style="display:block;width:172px;max-width:100%;height:auto;border:0"></div><div style="padding:26px"><h2 style="font: bold 26px Georgia;margin:0">${prefix}${title}</h2><p style="line-height:1.6">${body}</p><small style="color:#725c4e">${foot}</small></div></div></div>`
 const r=await transport('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':token},body:JSON.stringify({attachments:[{filename:'TipAway-logo.png',content:logo,content_type:'image/png',content_id:'tipaway-logo'}],from,to:[to],subject:prefix+'TipAway · '+title,text:title+'\n'+body+'\n\n'+foot,html}),signal:AbortSignal.timeout(timeout)})
 const result=await r.json().catch(()=>null)
 if(!r.ok||!result?.id){
  // Only record fixed categories. Provider messages can contain addresses.
  const message=String(result?.message||'')
  const category=/only send testing|test emails|testing emails/i.test(message)?'test_only':
   /domain.*verif|verif.*domain/i.test(message)?'domain_unverified':
   /from.*field|sender address/i.test(message)?'sender_format':
   /api.key/i.test(message)?'api_key':
   /quota|rate limit/i.test(message)?'quota':'other'
  console.error('Resend rejected request',r.status,category)
  throw Error('Email rejected')
 }
 }

const emailPath=address=>'emails/'+createHash('sha256').update(address.trim().toLowerCase()).digest('hex')
export async function resolveAccount(store,value){
 if(typeof value!=='string'||value.length>254)return null
 const id=value.trim().toLowerCase()
 if(!id.includes('@'))return /^[a-z0-9_]{2,24}$/.test(id)&&id!=='preview'?id:null
 const owner=(await store.read(emailPath(id)))?.data.owner
 if(!owner)return null
 // A reservation alone must never grant access.
 const user=(await store.read('users/'+owner))?.data
 return user?.email?.toLowerCase()===id?owner:null
}
const signature=(h,kind,id,code)=>createHmac('sha256',key).update(JSON.stringify([h,kind,id,code])).digest('hex')
const invalid='That code is invalid or expired. Request a new one if needed.'
async function issue(store,r,kind,address,session){
 const u=r.data,h=u.profile.handle
 if(u[kind]?.expires>Date.now()+540000)store.fail(429,'Wait a minute before requesting another code.')
 const code=String(randomInt(100000,1000000)),id=randomUUID()
 u[kind]={id,address,session,expires:Date.now()+600000,left:5,hash:signature(h,kind,id,code)}
 await store.write('users/'+h,u,r.etag)
 try{
  await deliver(address,kind==='reset'?'Reset your password':'Verify your email',
   'Your TipAway code for @'+h+' is '+code+'. It expires in 10 minutes. Never share this code. If you didn’t request it, ignore this email.',id)
 }catch{store.fail(503,'Email delivery failed. Please try again in a minute.')}
}
async function check(store,r,kind,code,session){
 const u=r.data,c=u[kind],h=u.profile.handle
 if(!c||c.session!==session||c.expires<=Date.now()||!c.left)store.fail(400,invalid)
 if(typeof code!=='string'||!/^\d{6}$/.test(code)||!timingSafeEqual(Buffer.from(c.hash),Buffer.from(signature(h,kind,c.id,code)))){
  c.left--
  await store.write('users/'+h,u,r.etag)
  store.fail(400,invalid)
 }
 delete u[kind]
 return c.address
}
export async function forgot(store,h){
 const r=await store.read('users/'+h)
 if(r?.data.email)await issue(store,r,'reset',r.data.email)
}
export async function reset(store,h,{code,password}){
 if(typeof password!=='string'||password.length<8||password.length>128)store.fail(400,'Choose a password with 8 to 128 characters.')
 const r=await store.read('users/'+h)
 if(!r)store.fail(400,invalid)
 const u=r.data
 if(await check(store,r,'reset',code)!==u.email)store.fail(400,invalid)
 u.salt=randomUUID()
 u.hash=(await store.derive(password,u.salt)).toString('hex')
 u.sessions={}
 delete u.enroll
 await store.write('users/'+h,u,r.etag)
 return {ok:true}
}
export async function settings(store,r,session,input){
 const u=r.data
 const state=()=>({enabled,admin:isMailAdmin(u),address:u.email,alerts:!!u.alerts})
 if(!input)return state()
 const {action,address,password,code,alerts}=input
 if(action==='start'&&!u.email){
  if(typeof address!=='string'||address.length>254||!/^[a-z0-9._%+\-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(address))store.fail(400,'Check your email address.')
  if(typeof password!=='string'||password.length>128||!timingSafeEqual(await store.derive(password,u.salt),Buffer.from(u.hash,'hex')))store.fail(403,'Check your password.')
  await issue(store,r,'enroll',address,session)
  return {ok:true}
 }
 if(action==='verify'&&!u.email){
  u.email=await check(store,r,'enroll',code,session)
  const path=emailPath(u.email),existing=await store.read(path)
  if(existing&&existing.data.owner!==u.profile.handle)store.fail(409,'This email is already linked to another account.')
  if(!existing)await store.write(path,{owner:u.profile.handle})
  u.alerts=alerts===true
 }else if(u.email&&['on','off'].includes(action))u.alerts=action==='on'
 else store.fail(400,'Please reopen email settings.')
 await store.write('users/'+u.profile.handle,u,r.etag)
 return state()
}
export async function notifyTip(store,h,ref){
 if(!enabled)return
 const path='users/'+h,r=await store.read(path),u=r.data
 const tip=u.tips.find(t=>t.ref===ref)
 if(!tip?.mailPending)return
 if(u.alerts&&u.email&&Date.now()-tip.mailPending<23*3600000){
  await deliver(u.email,'Tip received','You received a ₦'+tip.sum.toLocaleString('en-US')+' tip. Open your dashboard to see the details.','tip-'+ref)
 }
 delete tip.mailPending
 await store.write(path,u,r.etag)
}

// Match only the verified account address, never a client-supplied recipient.
export function isMailAdmin(u){
 return !!u.email && emailPath(u.email)==='emails/466f5c1c53d4e46cafd1b47a20548d8f0a307c9f6f0d16674ea3bae6401c604d'
}
export async function sendSamples(store,u){
 if(!isMailAdmin(u))store.fail(403,'Admin access required.')
 if(!enabled)store.fail(503,'Email is unavailable right now.')
 const path='limits/mail-samples',last=await store.read(path)
 if(last&&Date.now()-last.data.at<60000)store.fail(429,'Please wait a minute between tests.')
 await store.write(path,{at:Date.now()},last?.etag)
 const samples=[
  ['Verify your email','Your TipAway verification code is 482931. This sample code is inactive.'],
  ['Reset your password','Your password reset code is 735208. This sample code is inactive. Your password has not changed.'],
  ['Tip received','You received a ₦10,000 tip. This is a sample notification. No money moved.']
 ]
 const failed=[]
 for(const [title,body] of samples){
  if(title!==samples[0][0])await new Promise(resolve=>setTimeout(resolve,1000))
  try{await deliver(u.email.toLowerCase(),'[Test] '+title,body,randomUUID(),8000)}
  catch{failed.push(title)}
 }
 return {failed}
}
