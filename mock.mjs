// Local integration test only. Never contacts Paystack.
import assert from 'node:assert/strict'
const secret='sk_test_local_fixture'
Object.assign(process.env,{PAYSTACK_MODE:'test',PAYSTACK_SECRET_KEY:secret,APP_ORIGIN:'http://localhost:3556',PORT:'3556'})
const charges=new Map()
global.fetch=async(url,opts)=>{
 assert.equal(opts.headers.Authorization,'Bearer '+secret)
 const path=new URL(url).pathname
 let data
 if(path==='/bank')data=[{name:'Sample Bank',code:'001'},{name:'Other Bank',code:'002'}]
 else if(path==='/bank/resolve'){
 const q=new URL(url).searchParams
 assert.equal(q.get('account_number'),'0123456789')
 data={account_name:'ADA OBI',account_number:'0123456789'}
 }else if(path==='/transferrecipient'){
 const v=JSON.parse(opts.body)
 assert.equal(v.bank_code,'001');assert.equal(v.account_number,'0123456789')
 data={details:v,active:true,recipient_code:'RCP_demo'}
 }else if(path==='/transfer'){
 const v=JSON.parse(opts.body)
 assert.equal(v.recipient,'RCP_demo')
 data={...v,domain:'test',status:'success'}
 charges.set(v.reference,data)
 }else if(path.startsWith('/transfer/verify/')){
 data=charges.get(path.split('/').pop())
 }
 else if(path==='/transaction/initialize'){
 const v=JSON.parse(opts.body)
 assert.deepEqual(v.channels,['card','bank_transfer']);assert.equal(v.subaccount,undefined);assert.equal(v.amount,1000000)
 assert.equal(v.callback_url,'http://localhost:3556/?tip=ada')
 charges.set(v.reference,v)
 data={reference:v.reference,authorization_url:'https://checkout.paystack.com/'+v.reference}
 }else{
 const v=charges.get(path.split('/').pop())
 const channel=v.email.startsWith('card')?'card':'bank_transfer'
 data={...v,fees:15000,domain:'test',status:v.email.startsWith('wait')?'pending':'success',channel,amount:v.email.startsWith('wrong')?100:v.amount}
 }
 return Response.json({status:true,data})
}
await import('./server.mjs')
