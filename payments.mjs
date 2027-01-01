import {createHmac,timingSafeEqual,randomUUID} from 'node:crypto'
export const mode=process.env.PAYSTACK_MODE||'demo'
const key=process.env.PAYSTACK_SECRET_KEY,origin=process.env.APP_ORIGIN
if(!['test','live','demo'].includes(mode))throw Error('Invalid PAYSTACK_MODE')
if(mode!=='demo'){
 if(!key?.startsWith('sk_'+mode+'_')||!origin||new URL(origin).origin!==origin||!/^https?:/.test(origin))throw Error('Check Paystack key and APP_ORIGIN (no trailing slash)')
 if(mode==='live'&&(!origin.startsWith('https://')||process.env.ENABLE_LIVE!=='yes'))throw Error('Live mode requires HTTPS and explicit activation')
}
export async function request(path,data,full=false){
 const r=await fetch('https://api.paystack.co/'+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(12000)})
 if(!r.ok)throw Error('Paystack unavailable')
 const json=await r.json()
 if(!json.status||!json.data)throw Error('Invalid response')
 return full?json:json.data
}
let cache,expires=0
async function listBanks(){
 if(cache&&expires>Date.now())return cache
 const unique=new Map()
 let after=''
 do{
 const query=new URLSearchParams({country:'nigeria',currency:'NGN',use_cursor:'true',perPage:'100'})
 if(after)query.set('next',after)
 const page=await request('bank?'+query,undefined,true)
 for(const b of page.data)if(b.active!==false&&!b.is_deleted&&b.code&&b.name)unique.set(String(b.code),{name:b.name,code:String(b.code)})
 if(!page.meta?.next||page.meta.next===after||unique.size>2000)break
 after=page.meta.next
 }while(after)
 if(!unique.size)throw Error()
 cache=[...unique.values()].sort((a,b)=>a.name.localeCompare(b.name));expires=Date.now()+3600000
 return cache
}
export function payments(db,wallet){
 const busy=new Set()
 db.exec('CREATE TABLE IF NOT EXISTS awaiting(h TEXT PRIMARY KEY,code TEXT,label TEXT)')

 db.exec(`CREATE TABLE IF NOT EXISTS payouts(h TEXT PRIMARY KEY,code TEXT,label TEXT);
 CREATE TABLE IF NOT EXISTS charges(ref TEXT PRIMARY KEY,h TEXT,code TEXT,sum INTEGER,note TEXT,state TEXT,channel TEXT,at INTEGER,url TEXT)`)
 const manual=mode==='test'
 const get=ref=>db.prepare('SELECT * FROM charges WHERE ref=?').get(ref)
 function code(h){return db.prepare('SELECT code FROM payouts WHERE h=?').get(h)?.code||null}
 function bank(h){if(manual&&!code(h)?.startsWith('RCP_'))return '';return db.prepare('SELECT label FROM payouts WHERE h=? AND code=?').get(h,code(h))?.label||''}
 async function verify(ref){
 const row=get(ref)
 if(!row)return
 const v=await request('transaction/verify/'+ref)
 if(v.reference!==ref||v.domain!==mode||v.currency!=='NGN'||v.amount!==row.sum*100)throw Error()
 const info=typeof v.metadata==='string'?JSON.parse(v.metadata):v.metadata
 const sub=typeof v.subaccount==='string'?v.subaccount:v.subaccount?.subaccount_code
 if(info?.recipient!==row.h||info?.destination!==row.code||(sub&&sub!==row.code))throw Error()
 if(v.status==='success'&&['card','bank_transfer'].includes(v.channel)){
 if(manual&&row.code.startsWith('RCP_')){
 if(sub||!Number.isSafeInteger(v.fees)||v.fees<0||v.fees>v.amount)throw Error()
 db.prepare('INSERT OR IGNORE INTO credits VALUES(?,?)').run(ref,v.amount-v.fees)
 }
 db.prepare("UPDATE charges SET state='success',channel=?,at=? WHERE ref=? AND state NOT IN ('success','reversed')").run(v.channel==='card'?'Card':'Bank transfer',Date.parse(v.paid_at)||Date.now(),ref)
 }else if(['failed','abandoned','reversed'].includes(v.status)){
 db.prepare("UPDATE charges SET state=? WHERE ref=? AND (state='pending' OR ?='reversed')").run(v.status,ref,v.status)
 }
 }
 return {bank,pending:h=>db.prepare('SELECT label FROM awaiting WHERE h=?').get(h)?.label||'',tips:h=>db.prepare("SELECT sum,note AS text,channel AS method,at FROM charges WHERE h=? AND state='success' ORDER BY at DESC").all(h),
 async webhook(raw,sig,send){
 const mac=createHmac('sha512',key).update(raw).digest('hex')
 if(!sig||Buffer.byteLength(sig)!==128||!timingSafeEqual(Buffer.from(sig),Buffer.from(mac)))return send({},401)
 const event=JSON.parse(raw)
 if(['transfer.success','transfer.failed','transfer.reversed'].includes(event.event)&&typeof event.data?.reference==='string')await wallet.verifyTransfer(event.data.reference)
 if(event.event==='charge.success'&&typeof event.data?.reference==='string'&&get(event.data.reference))await verify(event.data.reference)
 return send({})
 },
 async banks(send){send(await listBanks())},
 async resolve(h,session,input,send){
 const {number,bankCode}=input
 if(typeof number!=='string'||!/^\d{10}$/.test(number)||typeof bankCode!=='string')return send({error:'Enter a 10-digit account number.'},400)
 const selected=(await listBanks()).find(b=>b.code===bankCode)
 if(!selected)return send({error:'Select a supported bank.'},400)
 const v=await request('bank/resolve?'+new URLSearchParams({account_number:number,bank_code:bankCode}))
 if(v.account_number!==number||!v.account_name?.trim())return send({error:'Check the bank and account number.'},422)
 const nonce=randomUUID()
 const proof={nonce,name:v.account_name,label:selected.name+' •••• '+number.slice(-4),digest:createHmac('sha256',key).update(bankCode+':'+number).digest('hex')}
 session.lookup=proof
 setTimeout(()=>{if(session.lookup===proof)delete session.lookup},180000).unref()
 send({name:proof.name,nonce})
 },
 async link(h,session,input,send){
 if(busy.has(h))return send({error:'Bank setup is already in progress.'},409)
 busy.add(h)
 try{
 const pending=db.prepare('SELECT * FROM awaiting WHERE h=?').get(h)
 let v,label
 if(pending){
 v=await request('subaccount/'+pending.code)
 label=pending.label
 if(v.subaccount_code!==pending.code||!label.endsWith(String(v.account_number).slice(-4)))throw Error()
 }else{
 const proof=session.lookup
 const {number,bankCode,nonce}=input
 if(!proof||nonce!==proof.nonce||typeof number!=='string'||typeof bankCode!=='string'||proof.digest!==createHmac('sha256',key).update(bankCode+':'+number).digest('hex'))return send({error:'Please re-enter the number to check the name again.'},409)
 delete session.lookup
 label=proof.label
 if(manual){
 const r=await request('transferrecipient',{type:'nuban',name:proof.name,bank_code:bankCode,account_number:number,currency:'NGN'})
 if(!r.active||!/^RCP_[a-zA-Z0-9]+$/.test(r.recipient_code)||r.details?.account_number!==number||r.details.bank_code!==bankCode)throw Error()
 db.prepare('INSERT OR REPLACE INTO payouts VALUES(?,?,?)').run(h,r.recipient_code,label)
 return send({label})
 }
 v=await request('subaccount',{business_name:proof.name,bank_code:bankCode,account_number:number,percentage_charge:0,description:'TipAway @'+h})
 if(!/^ACCT_[a-zA-Z0-9]+$/.test(v.subaccount_code)||v.account_number!==number)throw Error()
 }
 if(!v.active||(mode==='live'&&!v.is_verified)){
 db.prepare('INSERT OR REPLACE INTO awaiting VALUES(?,?,?)').run(h,v.subaccount_code,label)
 return send({pending:label})
 }
 db.prepare('INSERT OR REPLACE INTO payouts VALUES(?,?,?)').run(h,v.subaccount_code,label)
 db.prepare('DELETE FROM awaiting WHERE h=?').run(h)
 send({label})
 }finally{busy.delete(h)}
 },
 async start(h,input,send){
 const {sum,text,email,ref}=input
 if(!bank(h))return send({error:'This recipient has not connected a payout account.'},409)
 if(!Number.isInteger(sum)||sum<5000||sum>100000||typeof text!=='string'||text.length>200||typeof email!=='string'||email.length>254||!/^\S+@[^@\s]+\.\S+$/.test(email)||typeof ref!=='string'||!/^TA-[a-f0-9]{32}$/.test(ref))return send({error:'Check the amount and email.'},400)
 const old=get(ref)
 if(old)return old.h===h&&old.sum===sum&&old.url&&old.state==='pending'?send({url:old.url}):send({error:'Check the previous payment before retrying.'},409)
 const subaccount=code(h)
 db.prepare("INSERT INTO charges VALUES(?,?,?,?,?,'pending',NULL,?,NULL)").run(ref,h,subaccount,sum,text,Date.now())
 const v=await request('transaction/initialize',{reference:ref,email,amount:sum*100,currency:'NGN',channels:['card','bank_transfer'],callback_url:origin+'/?tip='+h,...(manual?{}:{subaccount,transaction_charge:0,bearer:'subaccount'}),metadata:{recipient:h,destination:subaccount}})
 if(v.reference!==ref||new URL(v.authorization_url).origin!=='https://checkout.paystack.com')throw Error()
 db.prepare('UPDATE charges SET url=? WHERE ref=?').run(v.authorization_url,ref)
 send({url:v.authorization_url})
 },
 async status(h,ref,send){
 if(typeof ref!=='string'||get(ref)?.h!==h)return send({},404)
 if(get(ref).state==='pending')await verify(ref)
 const {sum,state}=get(ref);send({sum,state})
 }}
}
