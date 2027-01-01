import {notifyTip,enabled as canEmail} from './cloud-email.mjs'
import {createHmac,timingSafeEqual} from 'node:crypto'
const key=process.env.PAYSTACK_SECRET_KEY
export const live=!!(process.env.VERCEL_ENV==='production'&&key?.startsWith('sk_live_')&&process.env.ENABLE_LIVE==='yes')
const mac=(text,alg='sha256')=>createHmac(alg,key).update(text).digest('hex')
const reference=ref=>typeof ref==='string'&&/^TA-[a-f0-9]{32}$/.test(ref)
async function ps(path,data){
 const res=await fetch('https://api.paystack.co/'+path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:data&&JSON.stringify(data),signal:AbortSignal.timeout(12000)})
 if(!res.ok)throw Error()
 const body=await res.json()
 if(!body.status||!body.data)throw Error()
 return body
}
let banks=[],expires=0
async function list(){
 if(Date.now()<expires)return banks
 const entries=new Map()
 let after=''
 do{
  const page=await ps('bank?'+new URLSearchParams({country:'nigeria',currency:'NGN',use_cursor:'true',perPage:100,...(after?{next:after}:{})}))
  for(const b of page.data)if(b.code&&b.name&&b.active!==false&&!b.is_deleted)entries.set(String(b.code),{name:b.name,code:String(b.code)})
  if(!page.meta?.next||page.meta.next===after||entries.size>2000)break
  after=page.meta.next
 }while(after)
 banks=[...entries.values()].sort((a,b)=>a.name.localeCompare(b.name))
 expires=Date.now()+3600000
 return banks
}
export async function bankAction({fail},u,action,input,sid){
 if(action==='banks')return list()
 let v,label
 if(action==='bank'&&u.pending){
  v=(await ps('subaccount/'+u.pending.code)).data
  label=u.pending.label
  if(v.subaccount_code!==u.pending.code||!label.endsWith(String(v.account_number).slice(-4)))throw Error()
 }else{
  const {number,bankCode,nonce}=input
  const bank=(await list()).find(b=>b.code===bankCode)
  if(!bank||typeof number!=='string'||!/^\d{10}$/.test(number))fail(400,'Check your bank details.')
  const info=(await ps('bank/resolve?'+new URLSearchParams({account_number:number,bank_code:bankCode}))).data
  if(info.account_number!==number||!info.account_name?.trim())fail(422,'Check your account number.')
  const proof=end=>end+'.'+mac(JSON.stringify([sid,bankCode,number,info.account_name,end]))
  if(action==='resolve')return {name:info.account_name,nonce:proof(Date.now()+180000)}
  const end=Number(String(nonce).split('.')[0])
  if(!(end>Date.now())||nonce!==proof(end))fail(409,'Check the account name again.')
  label=bank.name+' •••• '+number.slice(-4)
  v=(await ps('subaccount',{business_name:info.account_name,settlement_bank:bankCode,account_number:number,percentage_charge:0,description:'TipAway @'+u.profile.handle})).data
  if(!/^ACCT_[a-zA-Z0-9]+$/.test(v.subaccount_code)||v.account_number!==number)throw Error()
 }
 const target={label,code:v.subaccount_code}
 if(v.active!==true||v.is_verified!==true){u.pending=target;return {pending:label}}
 u.pending=null
 u.bank=target
 return {label}
}
export async function charge({write,fail},u,{ref,sum,email,text}){
 if(!reference(ref)||!Number.isInteger(sum)||sum<5000||sum>100000||typeof email!=='string'||email.length>254||!/^\S+@\S+\.\S+$/.test(email)||typeof text!=='string'||text.length>200)fail(400,'Check the amount and email.')
 const h=u.profile.handle,code=u.bank.code
 await write('charges/'+ref,{h,code,sum,text})
 const {data:v}=await ps('transaction/initialize',{reference:ref,email,amount:sum*100,currency:'NGN',channels:['card','bank_transfer'],callback_url:'https://tipaway-six.vercel.app/?tip='+h,subaccount:code,transaction_charge:0,bearer:'subaccount',metadata:{recipient:h,destination:code}})
 if(v.reference!==ref||new URL(v.authorization_url).origin!=='https://checkout.paystack.com')throw Error()
 return {url:v.authorization_url}
}
export async function verify({read,write,fail},handle,ref){
 if(!live||!reference(ref))fail(400,'Invalid payment reference.')
 const order=(await read('charges/'+ref))?.data
 if(!order||handle&&order.h!==handle)fail(404,'Unknown payment.')
 const {h,code,sum,text}=order
 const {data:v}=await ps('transaction/verify/'+ref)
 const sub=typeof v.subaccount==='string'?v.subaccount:v.subaccount?.subaccount_code
 const meta=typeof v.metadata==='string'?JSON.parse(v.metadata):v.metadata
 if(v.domain!=='live'||v.reference!==ref||v.amount!==sum*100||v.currency!=='NGN'||meta?.recipient!==h||meta?.destination!==code||sub!==code)throw Error()
 if(v.status!=='success')return {state:['failed','abandoned','reversed'].includes(v.status)?v.status:'pending'}
 if(!['card','bank_transfer'].includes(v.channel))throw Error()
 const path='users/'+h,{data:u,etag}=await read(path)
 if(!u.tips.some(t=>t.ref===ref)){
  const id=Math.max(Date.now(),(u.tips[0]?.id||0)+1)
  u.tips.unshift({id,ref,sum,text,...(canEmail&&u.alerts&&u.email?{mailPending:Date.now()}:{}),at:Date.parse(v.paid_at)||id,method:v.channel==='card'?'Card':'Bank transfer'})
  await write(path,u,etag)
 }
 if(u.tips.some(t=>t.ref===ref&&t.mailPending)){
  try{await notifyTip({read,write},h,ref)}
  catch(err){
   console.error('Tip email pending')
   // Let Paystack retry its signed webhook without failing the payer's receipt.
   if(!handle)throw err
  }
 }
 return {state:'success',sum}
}
export async function webhook(store,raw,sig){
 if(!live||!sig||!/^[a-f0-9]{128}$/.test(sig)||!timingSafeEqual(Buffer.from(mac(raw,'sha512')),Buffer.from(sig)))store.fail(401,'Invalid signature.')
 const event=JSON.parse(raw)
 if(event.event==='charge.success'&&reference(event.data?.reference))await verify(store,null,event.data.reference)
}
