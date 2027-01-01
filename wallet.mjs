export function wallet(db,mode,request){
 const manual=mode!=='live'
 db.exec(`CREATE TABLE IF NOT EXISTS credits(ref TEXT PRIMARY KEY,net INTEGER);
 CREATE TABLE IF NOT EXISTS withdrawals(ref TEXT PRIMARY KEY,h TEXT,amount INTEGER,dest TEXT,label TEXT,status TEXT,at INTEGER);
 CREATE INDEX IF NOT EXISTS withdrawal_owner ON withdrawals(h)`)
 const byRef=ref=>db.prepare('SELECT * FROM withdrawals WHERE ref=?').get(ref)
 const history=h=>db.prepare('SELECT ref,amount,label,status,at FROM withdrawals WHERE h=? ORDER BY at DESC').all(h)
 function available(h){
 if(!manual)return 0
 const earned=mode==='demo'?db.prepare('SELECT data FROM activity WHERE owner=?').all(h).reduce((n,t)=>n+JSON.parse(t.data).sum*100,0):db.prepare("SELECT coalesce(sum(net),0) AS n FROM credits JOIN charges USING(ref) WHERE h=? AND state='success'").get(h).n
 return Math.max(0,earned-history(h).reduce((n,w)=>n+(['failed','reversed'].includes(w.status)?0:w.amount),0))
 }
 async function verifyTransfer(ref){
 const w=byRef(ref)
 if(!w||mode!=='test')return
 const v=await request('transfer/verify/'+ref)
 if(v.reference!==ref||v.amount!==w.amount||v.currency!=='NGN'||v.domain!==mode||(v.recipient?.recipient_code||v.recipient)!==w.dest)throw Error()
 if(['success','failed','reversed'].includes(v.status))
 db.prepare("UPDATE withdrawals SET status=? WHERE ref=? AND (status='pending' OR ?='reversed')").run(v.status,ref,v.status)
 }
 async function refresh(h){
 if(mode==='test')await Promise.allSettled(history(h).filter(w=>w.status==='pending').slice(0,5).map(w=>verifyTransfer(w.ref)))
 }
 async function withdraw(h,input,send){
 const {amount,ref,label}=input
 if(!manual||!Number.isSafeInteger(amount)||amount<10000||typeof ref!=='string'||!/^wd-[a-f0-9]{32}$/.test(ref))return send({error:'Enter at least ₦100.'},400)
 let dest
 db.exec('BEGIN IMMEDIATE')
 try{
 const old=byRef(ref)
 if(old){
 db.exec('ROLLBACK')
 return old.h===h&&old.amount===amount?send({status:old.status}):send({error:'Invalid reference.'},409)
 }
 const bank=mode==='demo'?db.prepare("SELECT bank AS label,bank AS code FROM users WHERE handle=?").get(h):db.prepare('SELECT label,code FROM payouts WHERE h=?').get(h)
 if(!bank?.label||bank.label!==label||(mode==='test'&&!bank.code.startsWith('RCP_'))||amount>available(h)){
 db.exec('ROLLBACK');return send({error:'Check your connected bank and available balance. Refresh and try again.'},409)
 }
 dest=bank.code
 db.prepare('INSERT INTO withdrawals VALUES(?,?,?,?,?,?,?)').run(ref,h,amount,dest,mode==='demo'?label+' •••• 6789':label,mode==='demo'?'success':'pending',Date.now())
 db.exec('COMMIT')
 }catch(e){db.exec('ROLLBACK');throw e}
 if(mode==='test'){
 try{
 await request('transfer',{source:'balance',amount,recipient:dest,reference:ref,currency:'NGN',reason:'TipAway withdrawal'})
 await verifyTransfer(ref)
 }catch{/* Keep the reservation until Paystack confirms the outcome. */}
 }
 return send({status:byRef(ref).status})
 }
 return {withdraw,refresh,verifyTransfer,summary:h=>({available:available(h),withdrawals:history(h)})}
}
