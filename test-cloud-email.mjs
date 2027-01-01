import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
Object.assign(process.env,{VERCEL_ENV:'production',RESEND_API_KEY:'fixture',EMAIL_FROM:'TipAway <test@example.com>'})
const {resolveAccount,settings,forgot,reset,notifyTip}=await import('./cloud-email.mjs')
const messages=[]
global.fetch=async(url,opts)=>{
 assert.equal(url,'https://api.resend.com/emails')
 const m=JSON.parse(opts.body)
 assert.match(m.html,/cid:tipaway-logo/)
 assert.ok(m.attachments[0].content)
 messages.push(m)
 return Response.json({id:'mock'})
}
const derive=(pw,salt)=>createHash('sha256').update(salt+pw).digest()
const password='fixture secret',address='ada@example.org'
let u={profile:{handle:'ada'},salt:'salt',hash:derive(password,'salt').toString('hex'),sessions:{abc:1}},version=0
const read=()=>({data:structuredClone(u),etag:version})
const index=new Map()
const store={derive,read:path=>path.startsWith('emails/')?index.get(path):read(),write(path,data,v){
 if(path.startsWith('emails/')){assert.ok(!index.has(path));index.set(path,{data});return}
 assert.equal(path,'users/ada')
 assert.equal(v,version++)
 u=structuredClone(data)
},fail(status,message){throw Error(message)}}
const change=input=>settings(store,read(),'abc',input)
const otp=()=>messages.at(-1).text.match(/is (\d{6})/)[1]
await forgot(store,'ada')
assert.equal(messages.length,0)
await assert.rejects(change({action:'start',password:'invalid',address}))
await change({action:'start',password,address})
assert.equal(await resolveAccount(store,address),null)
const enrollment={action:'verify',code:otp(),alerts:true}
await assert.rejects(settings(store,read(),'other',enrollment))
assert.equal((await change(enrollment)).address,address)
assert.equal(await resolveAccount(store,' ADA@example.ORG '),'ada')
assert.equal(await resolveAccount(store,' ADA '),'ada')
assert.equal(await resolveAccount(store,'missing@example.org'),null)
await assert.rejects(change(enrollment))
await change({action:'off'})
assert.equal(u.alerts,false)
await forgot(store,'ada')
const input={code:otp(),password:'changed password'}
await assert.rejects(reset(store,'ada',{...input,code:'000000'}))
assert.equal(u.reset.left,4)
await reset(store,'ada',input)
assert.deepEqual(u.sessions,{})
assert.equal(u.hash,derive(input.password,u.salt).toString('hex'))
await assert.rejects(reset(store,'ada',input))
await forgot(store,'ada')
u.reset.expires=0
await assert.rejects(reset(store,'ada',{...input,code:otp()}))
await change({action:'on'})
u.tips=[{ref:'ref',sum:10000,mailPending:Date.now()}]
await notifyTip(store,'ada','ref')
await notifyTip(store,'ada','ref')
assert.equal(messages.length,4)
assert.match(messages.at(-1).text,/₦10,000/)
console.log('Mock verification, opt-out, password reset, expiry, session invalidation and tip alerts passed')
