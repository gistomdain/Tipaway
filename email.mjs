import {readFileSync} from 'node:fs'
const logo=readFileSync(new URL('./TipAway-logo.png',import.meta.url)).toString('base64')
import {randomInt,randomUUID} from 'node:crypto'
export function mailer(db,mode,env=process.env,transport=fetch){
 const {RESEND_API_KEY:key,EMAIL_FROM:from}=env
 const enabled=!!(key&&from)
 const challenges=new Map(),limits=new Map()
 db.exec(`CREATE TABLE IF NOT EXISTS subscriptions(owner TEXT PRIMARY KEY,address TEXT);
 CREATE TABLE IF NOT EXISTS recovery(owner TEXT PRIMARY KEY,address TEXT);
 INSERT OR IGNORE INTO recovery SELECT owner,address FROM subscriptions;
 CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY, token TEXT UNIQUE, tries INTEGER DEFAULT 0,due INTEGER DEFAULT 0);
 CREATE TRIGGER IF NOT EXISTS queue_notice AFTER INSERT ON notices
 WHEN EXISTS(SELECT 1 FROM subscriptions WHERE owner=new.owner)
 BEGIN INSERT INTO outbox(id,token) VALUES(new.id,lower(hex(randomblob(16)))); END;
 CREATE TRIGGER IF NOT EXISTS cancel_emails AFTER DELETE ON subscriptions
 BEGIN DELETE FROM outbox WHERE id IN (SELECT id FROM notices WHERE owner=old.owner); END;`)
 const get=h=>db.prepare('SELECT address FROM subscriptions WHERE owner=?').get(h)?.address
 async function deliver(to,title,body,token){
 const prefix=mode==='live'?'':'[Test] '
 const foot='TipAway · Manage email alerts under the notification bell.'
 const html=`<div style="background:#faf6ee;padding:26px;font:16px Arial;color:#301c13"><div style="max-width:440px;margin:auto;background:#fffefa;border-radius:22px;overflow:hidden"><div style="background:#fffefa;border-top:6px solid #E5701C;padding:26px 26px 0"><img src="cid:tipaway-logo" alt="TipAway" width="172" style="display:block;width:172px;max-width:100%;height:auto;border:0"></div><div style="padding:26px"><h2 style="font: bold 26px Georgia;margin:0">${prefix}${title}</h2><p style="line-height:1.6">${body}</p><small style="color:#725c4e">${foot}</small></div></div></div>`
 const r=await transport('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':token},body:JSON.stringify({attachments:[{filename:'TipAway-logo.png',content:logo,content_type:'image/png',content_id:'tipaway-logo'}],from,to:[to],subject:prefix+'TipAway · '+title,text:title+'\n'+body+'\n\n'+foot,html}),signal:AbortSignal.timeout(10000)})
 if(!r.ok||!(await r.json()).id)throw Error('Email rejected')
 }
 let running=false
 async function flush(){
 if(!enabled||running)return
 running=true
 try{
 for(let i=0;i<10;i++){
 const n=db.prepare(`SELECT o.*,n.kind,n.amount,s.address FROM outbox o JOIN notices n USING(id) JOIN subscriptions s ON s.owner=n.owner WHERE due<=? AND tries<9 ORDER BY id LIMIT 1`).get(Date.now())
 if(!n)break
 const value='₦'+(n.amount/100).toLocaleString('en-US')
 const [title,body]={tip:['Tip received','You received a '+value+' tip. Open your dashboard to see the details.'],success:['Withdrawal successful',value+' was sent to your connected bank.'],failed:['Withdrawal failed',value+' is back in your available balance.'],reversed:['Withdrawal reversed',value+' is back in your available balance.']}[n.kind]
 try{
 await deliver(n.address,title,body,n.token)
 db.prepare('DELETE FROM outbox WHERE id=?').run(n.id)
 }catch{
 db.prepare('UPDATE outbox SET tries=tries+1,due=? WHERE id=?').run(Date.now()+30000*2**n.tries,n.id)
 if(n.tries===8)console.error('Email retries exhausted for notice',n.id)
 break
 }
 }
 }finally{running=false}
 }
 const resets=new Map()
 const addressOf=h=>db.prepare('SELECT address FROM recovery WHERE owner=?').get(h)?.address
 function requestReset(h,ip){
 const now=Date.now()
 for(const [k,max] of [['reset-ip:'+ip,15],['reset-user:'+h,3]]){
 const times=(limits.get(k)||[]).filter(t=>now-t<900000)
 if(times.length>=max)return
 const entries=[...times,now]
 limits.set(k,entries)
 setTimeout(()=>{if(limits.get(k)===entries)limits.delete(k)},900000).unref()
 }
 const address=addressOf(h)
 if(!address||!enabled)return
 const challenge={address,code:String(randomInt(100000,1000000)),expires:now+600000,left:5}
 resets.set(h,challenge)
 function clear(){if(resets.get(h)===challenge)resets.delete(h)}
 setTimeout(clear,600000).unref()
 deliver(address,'Reset your password','Your TipAway password reset code for @'+h+' is '+challenge.code+'. It expires in 10 minutes. Never share it. If you didn’t request this, ignore this email.',randomUUID()).catch(()=>{clear();console.error('Reset email delivery failed')})
 }
 function consume(h,code){
 const c=resets.get(h)
 if(!c||c.expires<=Date.now()||c.left<=0||c.address!==addressOf(h))return false
 c.left--
 if(code!==c.code)return false
 resets.delete(h)
 return true
 }
 async function settings(h,session,ip,input,send){
 const status=()=>send({enabled,address:addressOf(h)||'',alerts:!!get(h)})
 if(!input)return status()
 if(input.action==='on'&&addressOf(h)){
 db.prepare('INSERT OR IGNORE INTO subscriptions VALUES(?,?)').run(h,addressOf(h))
 return status()
 }
 if(input.action==='off'){
 db.prepare('DELETE FROM subscriptions WHERE owner=?').run(h)
 challenges.delete(h);return status()
 }
 if(!enabled)return send({error:'Email delivery is not configured.'},503)
 if(input.action==='verify'){
 const c=challenges.get(h)
 if(!c||c.session!==session||c.exp<Date.now()||c.left--<=0)return send({error:'Request a new code.'},400)
 if(c.code!==input.code)return send({error:'Check the six-digit code.'},400)
 challenges.delete(h)
 if(db.prepare('SELECT 1 FROM recovery WHERE address=? COLLATE NOCASE').get(c.address))return send({error:'This email is already linked to another account.'},409)
 db.prepare('INSERT INTO recovery VALUES(?,?)').run(h,c.address)
 if(input.alerts!==false)db.prepare('INSERT INTO subscriptions VALUES(?,?)').run(h,c.address)
 return status()
 }
 const address=String(input.address||'').trim().toLowerCase()
 if(input.action!=='start'||addressOf(h)||address.length>254||!/^[-a-z0-9._+]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(address))return send({error:'Check your email address.'},400)
 for(const [k,max] of [['user:'+h,3],['ip:'+ip,12],['address:'+address,3]]){
 const recent=(limits.get(k)||[]).filter(t=>Date.now()-t<900000)
 if(recent.length>=max)return send({error:'Too many requests. Try again in 15 minutes.'},429)
 limits.set(k,[...recent,Date.now()])
 }
 const c={address,session,exp:Date.now()+600000,left:5,code:String(randomInt(100000,1000000))}
 challenges.set(h,c)
 setTimeout(()=>{if(challenges.get(h)===c)challenges.delete(h)},600000).unref()
 try{await deliver(address,'Verify your email','Your code is '+c.code+'. It expires in 10 minutes. Ignore this email if you didn’t request it.',randomUUID());send({sent:true})}
 catch{if(challenges.get(h)===c)challenges.delete(h);send({error:'Email could not be sent. Try again later.'},503)}
 }
 return {flush,settings,enabled,requestReset,consume}
}
