// node --experimental-test-module-mocks test-identities.mjs
import {mock} from 'node:test'
import assert from 'node:assert/strict'
const files=new Map(),tasks=[]
mock.module('@vercel/functions',{namedExports:{waitUntil:p=>tasks.push(p)}})
mock.module('@vercel/blob',{namedExports:{
 BlobPreconditionFailedError:class extends Error{},
 get:path=>files.get(path),
 put:(path,stream)=>files.set(path,{stream,blob:{etag:'test'}})
}})
Object.assign(process.env,{VERCEL_ENV:'production',RESEND_API_KEY:'fixture',EMAIL_FROM:'test@example.org'})
let code
global.fetch=async(url,opts)=>{
 assert.equal(url,'https://api.resend.com/emails')
 code=JSON.parse(opts.body).text.match(/is (\d{6})/)[1]
 return Response.json({id:'test'})
}
const {POST}=await import('./api/backend.mjs')
let cookie=''
async function post(route,input,status=200){
 const res=await POST(new Request('https://test.local/api/'+route,{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(input)}))
 await Promise.all(tasks.splice(0))
 const data=await res.json()
 assert.equal(res.status,status,JSON.stringify(data))
 if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
 return data
}
const handle='ada',password='test-password',address='Ada@example.org'
await post('signup',{handle,name:'Ada',password})
await post('ada/email',{action:'start',address,password})
await post('login',{handle:address,password},401)
await post('ada/email',{action:'verify',code,alerts:true})
for(const id of [' ADA@EXAMPLE.ORG ','Ada']){
 await post('logout',{})
 assert.equal((await post('login',{handle:id,password})).id,handle)
 await post('forgot',{handle:id})
 await post('reset',{handle:id,password,code})
 await post('reset',{handle:id,password,code},400)
}
code=null
assert.deepEqual(await post('forgot',{handle:'missing@example.org'}),{ok:true})
assert.equal(code,null)
await post('signup',{handle:'other',name:'Other',password})
await post('other/email',{action:'start',address:address.toLowerCase(),password})
await post('other/email',{action:'verify',code},409)
console.log('Login and reset by either identifier, verification and duplicate protection passed')
