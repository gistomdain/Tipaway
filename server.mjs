import {mailer} from './email.mjs'
import {notifications} from './notices.mjs'
import {wallet} from './wallet.mjs'
import {mode,payments,request} from './payments.mjs'
import http from 'node:http'
import {randomBytes,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
const db=new DatabaseSync(mode+'.sqlite'),sessions=new Map(), attempts=new Map()
db.exec('CREATE TABLE IF NOT EXISTS enquiries(email TEXT,message TEXT,created INTEGER)')
const funds=wallet(db,mode,request)
const ps=mode==='demo'?null:payments(db,funds)
const token=()=>randomBytes(32).toString('hex')
db.exec('CREATE TABLE IF NOT EXISTS users(handle TEXT PRIMARY KEY,salt TEXT,hash BLOB,profile TEXT,bank TEXT);CREATE TABLE IF NOT EXISTS activity(owner TEXT,data TEXT)')
const inbox=notifications(db,mode)
const mail=mailer(db,mode)
if(mail.enabled)setInterval(()=>mail.flush().catch(()=>console.error("Email queue unavailable")),5000).unref()
http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Referrer-Policy','no-referrer')
 const send=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value))}
 try{
 const path=new URL(req.url,'http://localhost').pathname
 if(['/','/index.html'].includes(path)){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(readFileSync(new URL('./index.html',import.meta.url),'utf8').replace('<html lang=en>','<html lang=en data-server data-mode='+mode+'>'))}
 if(!path.startsWith('/api/'))return send({},404)
 const post=req.method==='POST'
 let body=''
 if(post){
 if(req.headers['content-type']?.split(';')[0]!=='application/json')throw Error()
 for await(const part of req.setEncoding('utf8')){body+=part;if(body.length>120000)throw Error()}
 }
 if(ps&&post&&path==='/api/paystack/webhook')return await ps.webhook(body,req.headers['x-paystack-signature'],send)
 const input=JSON.parse(body||'{}')
 if(post&&path==='/api/contact'){
 const {email,message}=input
 if(typeof email!=='string'||email.length>254||!/^\S+@\S+\.\S+$/.test(email)||typeof message!=='string'||!message.trim()||message.length>1500)return send({error:'Enter a valid email and a short message.'},400)
 if(db.prepare('SELECT count(*) AS n FROM enquiries WHERE created>?').get(Date.now()-60000).n>=30)return send({error:'Please try again in a minute.'},429)
 db.prepare('INSERT INTO enquiries VALUES(?,?,?)').run(email,message.trim(),Date.now())
 return send({ok:true})
 }
 const key=req.headers.cookie?.match(/(?:^|; *)ta=([a-f0-9]{64})/)?.[1],session=sessions.get(key)
 const lookup=h=>db.prepare('SELECT * FROM users WHERE handle=?').get(h)
 const identify=value=>{
  if(typeof value!=='string'||value.length>254)return null
  const id=value.trim().toLowerCase()
  if(!id.includes('@'))return /^[a-z0-9_]{2,24}$/.test(id)&&id!=='preview'?id:null
  const matches=db.prepare('SELECT owner FROM recovery WHERE address=? COLLATE NOCASE LIMIT 2').all(id)
  return matches.length===1?matches[0].owner:null
 }
 const cookie=(v,t)=>res.setHeader('Set-Cookie','ta='+v+'; HttpOnly; Path=/; SameSite=Lax; Max-Age='+t+(req.socket.encrypted||req.headers['x-forwarded-proto']==='https'?'; Secure':''))
 if(post&&['/api/forgot','/api/reset'].includes(path)){
 const {code,password}=input
 const handle=identify(input.handle)
 if(!mail.enabled)return send({error:'Email recovery is not configured on this server.'},503)
 if(path==='/api/forgot'){
 send({ok:true})
 if(handle)mail.requestReset(handle,req.socket.remoteAddress)
 return
 }
 if(typeof password!=='string'||password.length<8||password.length>128)return send({error:'Use 8 to 128 characters.'},400)
 if(!handle||!mail.consume(handle,code))return send({error:'That code is invalid or expired. Check it or request another.'},400)
 const salt=token(),hash=await promisify(scrypt)(password,salt,64)
 db.prepare('UPDATE users SET salt=?,hash=? WHERE handle=?').run(salt,hash,handle)
 for(const [id,s] of sessions)if(s.handle===handle)sessions.delete(id)
 return send({ok:true})
 }
 if(path==='/api/logout' &&post){sessions.delete(key);cookie('',0);return send({})}
 if(post&&['/api/signup','/api/login'].includes(path)){
 const {name,password}=input
 const handle=path.endsWith('signup')?input.handle:identify(input.handle)
 if((path.endsWith('signup')&&(typeof handle!=='string'||!/^[a-z0-9_]{2,24}$/.test(handle)||handle==='preview'))||typeof password!=='string'||password.length<8||password.length>128)throw Error()
 const ip=req.socket.remoteAddress,now=Date.now(),recent=(attempts.get(ip)||[]).filter(t=>now-t<60000)
 if(recent.length>=20)return send({error:'Please wait a minute before trying again.'},429)
 attempts.set(ip,[...recent,now])
 const row=handle?lookup(handle):null,salt=row?.salt||token(),hash=await promisify(scrypt)(password,salt,64)
 if(path.endsWith('signup')){
 if(typeof name!=='string'||!name.trim()||name.length>36)throw Error()
 if(lookup(handle))return send({error:'That link is taken. Try another username.'},409)
 db.prepare('INSERT INTO users VALUES(?,?,?,?,?)').run(handle,salt,hash,JSON.stringify({name,handle,bio:'Thanks for supporting my work!',photo:''}),'')
 }else if(!row||lookup(handle)?.salt!==salt||!timingSafeEqual(row.hash,hash))return send({error:'Check your email or username and password.'},401)
 const sid=token();sessions.delete(key);sessions.set(sid,{handle,expires:Date.now()+86400000});cookie(sid,86400)
 return send({id:handle})
 }
 const [,,h,action]=path.split('/')
 if(path==='/api/session')return send(session?.expires>Date.now()?{id:session.handle}:null)
 const row=lookup(h)
 if(!row)throw Error()
 if(action==='public')return send({...JSON.parse(row.profile),ready:!!ps?.bank(h)})
 if(ps&&post&&action==='checkout')return await ps.start(h,input,send)
 if(ps&&post&&action==='status')return await ps.status(h,input.ref,send)
 if(!ps&&action==='tip'&&post){
 const {sum,method,text}=input
 if(!Number.isInteger(sum)||sum<5000||sum>100000||!['Card','Bank transfer'].includes(method)||typeof text!=='string'||text.length>200)throw Error()
 db.prepare('INSERT INTO activity VALUES(?,?)').run(h,JSON.stringify({sum,method,text,at:Date.now()}))
 return send({})
 }
 if(session?.handle!==h||session.expires<=Date.now())return send({error:'Session expired. Reload to log in.'},401)
 if(action==='email'&&post&&input.action==='start'){
 const k='recovery:'+h,now=Date.now(),recent=(attempts.get(k)||[]).filter(t=>now-t<60000)
 if(recent.length>=5)return send({error:'Wait a minute and try again.'},429)
 attempts.set(k,[...recent,now])
 if(typeof input.password!=='string'||input.password.length>128||!timingSafeEqual(row.hash,await promisify(scrypt)(input.password,row.salt,64))||sessions.get(key)!==session)return send({error:'Check your current password.'},403)
 }
 if(action==='email')return await mail.settings(h,session,req.socket.remoteAddress,post?input:null,send)
 if(action==='notifications')return send(inbox(h,post?input.through:null))
 if(ps&&action==='banks'&&!post)return await ps.banks(send)
 if(ps&&post&&['resolve','bank'].includes(action)){
 const now=Date.now()
 for(const [k,max] of [['bank:'+h,10],['ip:'+req.socket.remoteAddress,40]]){
 const times=(attempts.get(k)||[]).filter(t=>now-t<600000)
 if(times.length>=max)return send({error:'Too many attempts. Try again in 10 minutes.'},429)
 attempts.set(k,[...times,now])
 }
 if(action==='resolve'){
 try{return await ps.resolve(h,session,input,send)}
 catch{return send({error:'Could not verify the name. Check the bank and number or retry.'},422)}
 }
 if(ps.bank(h)&&!ps.pending(h)){
 if(typeof input.password!=='string'||input.password.length>128||!timingSafeEqual(row.hash,await promisify(scrypt)(input.password,row.salt,64)))return send({error:'Check your password.'},403)
 }
 return await ps.link(h,session,input,send)
 }
 if(post&&action==='bank'){
 if(!['','Access Bank','GTBank','First Bank','UBA','Zenith Bank'].includes(input.bank))throw Error()
 db.prepare('UPDATE users SET bank=? WHERE handle=?').run(input.bank,h);return send({})
 }
 if(action==='withdraw'&&post){
 if(mode==='live')return send({error:'Automatic settlement is enabled.'},409)
 if(mode==='test'){
 const k='withdraw:'+h,now=Date.now(),times=(attempts.get(k)||[]).filter(t=>now-t<60000)
 if(times.length>=5)return send({error:'Please wait a minute.'},429)
 attempts.set(k,[...times,now])
 if(typeof input.password!=='string'||input.password.length>128||!timingSafeEqual(row.hash,await promisify(scrypt)(input.password,row.salt,64)))return send({error:'Check your password.'},403)
 }
 return await funds.withdraw(h,input,send)
 }
 if(action==='refresh'&&post){await funds.refresh(h);return send({})}
 if(action!=='owner')throw Error()
 if(post){
 const {name,bio,photo}=input
 if(!name?.trim()||name.length>36||typeof bio!=='string'||bio.length>100||typeof photo!=='string'||(photo&&!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(photo)))throw Error()
 row.profile=JSON.stringify({name,bio,handle:h,photo})
 db.prepare('UPDATE users SET profile=? WHERE handle=?').run(row.profile,h)
 }
 send({...funds.summary(h),profile:JSON.parse(row.profile),pending:ps?.pending(h),bank:ps?ps.bank(h):row.bank,tips:ps?ps.tips(h):db.prepare('SELECT data FROM activity WHERE owner=? ORDER BY rowid DESC').all(h).map(x=>JSON.parse(x.data))})
 }catch{send({error:'Unable to confirm this request. Please check again.'},503)}
}).listen(process.env.PORT||3131)
