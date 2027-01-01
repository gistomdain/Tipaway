import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {notifications} from './notices.mjs'
import {mailer} from './email.mjs'
const db=new DatabaseSync(':memory:')
db.exec('CREATE TABLE activity(owner,data);CREATE TABLE withdrawals(ref,h,status,amount)')
notifications(db,'demo')
const sent=[],env={RESEND_API_KEY:'mock',EMAIL_FROM:'test@example.org'}
let fail=false
function worker(){return mailer(db,'demo',env,async(url,opts)=>{
 if(fail)return Response.json({}, {status:503})
 sent.push(JSON.parse(opts.body));return Response.json({id:'mock'})
})}
let mail=worker()
const session={}
async function settings(input){return mail.settings('ada',session,'ip',input,(value,status=200)=>({value,status}))}
await settings({action:'start',address:'ada@example.org'})
assert.equal((await settings({action:'verify',code:'000000'})).status,400)
const code=sent[0].text.match(/\d{6}/)[0]
assert.equal((await settings({action:'verify',code})).value.address,'ada@example.org')
db.exec(`INSERT INTO activity VALUES('ada','{"sum":5000}'),('obi','{"sum":6000}');
INSERT INTO withdrawals VALUES('a','ada','success',100000),('b','ada','failed',200000);
UPDATE withdrawals SET status='reversed' WHERE ref='a';`)
fail=true;await mail.flush();assert.equal(sent.length,1)
fail=false;db.exec('UPDATE outbox SET due=0')
mail=worker();await mail.flush();await mail.flush()
assert.deepEqual(sent.slice(1).map(m=>m.subject.split(' · ')[1]),['Tip received','Withdrawal successful','Withdrawal failed','Withdrawal reversed'])
assert(sent.every(m=>m.to[0]==='ada@example.org'))
db.exec("INSERT INTO withdrawals VALUES('c','ada','failed',200000)")
await settings({action:'off'});await mail.flush();assert.equal(sent.length,5)
console.log('offline mail, verification, isolation, retries, opt-out passed')
const lastCode=()=>sent.at(-1).text.match(/\d{6}/)[0]
const now=Date.now
mail.requestReset('ada','ip')
const expired=lastCode()
Date.now=()=>now()+601000
assert(!mail.consume('ada',expired))
Date.now=now
mail.requestReset('ada','ip')
for(let n=0;n<5;n++)assert(!mail.consume('ada','000000'))
assert(!mail.consume('ada',lastCode()))
mail.requestReset('ada','ip')
assert(mail.consume('ada',lastCode()))
assert(!mail.consume('ada',lastCode()))
console.log('expiry, attempt limit, single use passed')
