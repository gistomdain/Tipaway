import assert from 'node:assert/strict'
import {createHmac} from 'node:crypto'
process.env.VERCEL_ENV='production'
process.env.PAYSTACK_SECRET_KEY='sk_live_fixture'
process.env.ENABLE_LIVE='yes'
const {charge,verify,webhook,bankAction}=await import('./cloud-pay.mjs')
const db=new Map()
const store={
 read:path=>({data:structuredClone(db.get(path))}),
 write:(path,data)=>db.set(path,structuredClone(data)),
 fail:(_,message)=>{throw Error(message)}
}
const ref='TA-'+'1'.repeat(32),code='ACCT_fixture',number='0123456789'
const user={profile:{handle:'ada'},tips:[]}
const tx={domain:'live',reference:ref,currency:'NGN',amount:500000,channel:'card',status:'success',metadata:{recipient:'ada',destination:code},subaccount:{subaccount_code:code}}
global.fetch=async(url,opts)=>{
 const path=new URL(url).pathname
 let data
 if(path==='/bank')data=[{code:'001',name:'Example'}]
 else if(path==='/bank/resolve')data={account_number:number,account_name:'Ada'}
 else if(path==='/subaccount')data={account_number:number,subaccount_code:code,active:true,is_verified:true}
 else if(path==='/transaction/initialize'){
  const order=JSON.parse(opts.body)
  assert.equal(order.subaccount,code)
  assert.equal(order.amount,500000)
  assert.deepEqual(order.channels,['card','bank_transfer'])
  data={reference:ref,authorization_url:'https://checkout.paystack.com/example'}
 }else{
  assert.equal(path,'/transaction/verify/'+ref)
  data=tx
 }
 return Response.json({status:true,data})
}
const details={number,bankCode:'001'}
const {nonce}=await bankAction(store,user,'resolve',details,'session')
await assert.rejects(bankAction(store,user,'bank',{...details,nonce},'other'))
await bankAction(store,user,'bank',{...details,nonce},'session')
store.write('users/ada',user)
await charge(store,user,{ref,sum:5000,email:'test@example.org',text:''})
const raw=JSON.stringify({event:'charge.success',data:{reference:ref}})
const sig=createHmac('sha512',process.env.PAYSTACK_SECRET_KEY).update(raw).digest('hex')
await assert.rejects(webhook(store,raw,'0'.repeat(128)))
await assert.rejects(verify(store,'other',ref))
for(const [k,v] of Object.entries({domain:'test',currency:'USD',amount:1,subaccount:'ACCT_other',channel:'unknown'})){
 const old=tx[k]
 tx[k]=v
 await assert.rejects(webhook(store,raw,sig))
 tx[k]=old
}
assert.equal(db.get('users/ada').tips.length,0)
await webhook(store,raw,sig)
await webhook(store,raw,sig)
assert.equal((await verify(store,'ada',ref)).state,'success')
assert.equal(db.get('users/ada').tips.length,1)
console.log('Mock bank, checkout, webhook and duplicate checks passed')
