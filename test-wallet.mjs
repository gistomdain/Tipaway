import {wallet} from './wallet.mjs'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
const db=new DatabaseSync(':memory:')
let status='pending',calls=0
const ref='wd-'+'a'.repeat(32)
const w=wallet(db,'test',async(path)=>{
 if(path==='transfer')calls++
 return {reference:ref,amount:60000,recipient:'RCP_a',currency:'NGN',domain:'test',status}
})
db.exec("CREATE TABLE charges(ref,h,state);INSERT INTO charges VALUES('t','ada','success');INSERT INTO credits VALUES('t',100000);CREATE TABLE payouts(h,label,code);INSERT INTO payouts VALUES('ada','Bank','RCP_a')")
const take=r=>w.withdraw('ada',{amount:60000,ref:r,label:'Bank'},(body,code)=>code||200)
assert.deepEqual(await Promise.all([take(ref),take(ref),take(ref.replaceAll('a','b'))]),[200,200,409])
assert.equal(calls,1)
assert.equal(w.summary('ada').available,40000)
status='failed';await w.verifyTransfer(ref)
assert.equal(w.summary('ada').available,100000)
assert.equal(w.summary('other').withdrawals.length,0)
console.log('duplicate, insufficient balance, pending, failure and isolation ok')
import {notifications} from './notices.mjs'
db.exec('CREATE TABLE activity(owner,data)')
const inbox=notifications(db,'demo')
db.exec("INSERT INTO withdrawals VALUES('f','ada',10000,'x','Bank','pending',0);UPDATE withdrawals SET status='failed' WHERE ref='f';UPDATE withdrawals SET status='failed' WHERE ref='f'")
assert.equal(inbox('ada').unread,1)
assert.equal(inbox('ada').items[0].kind,'failed')
assert.equal(inbox('other').unread,0)
console.log('failure notice ok')
