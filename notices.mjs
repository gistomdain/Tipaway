// Event creation shares the transaction that changes the underlying payment.
export function notifications(db,mode){
 db.exec(`CREATE TABLE IF NOT EXISTS notices(
 id INTEGER PRIMARY KEY, owner TEXT, event TEXT, kind TEXT, amount INTEGER,
 at INTEGER DEFAULT (unixepoch('subsec')*1000), seen INTEGER DEFAULT 0,
 UNIQUE(owner,event,kind));
 CREATE INDEX IF NOT EXISTS inbox ON notices(owner,id);
 CREATE TRIGGER IF NOT EXISTS demo_notice AFTER INSERT ON activity BEGIN
 INSERT INTO notices(owner,event,kind,amount) VALUES(new.owner,'demo-'||new.rowid,'tip',json_extract(new.data,'$.sum')*100);
 END;`)
 if(mode!=='demo')db.exec(`CREATE TRIGGER IF NOT EXISTS tip_notice AFTER UPDATE OF state ON charges
 WHEN new.state='success' AND old.state!='success' BEGIN
 INSERT OR IGNORE INTO notices(owner,event,kind,amount) VALUES(new.h,new.ref,'tip',new.sum*100);
 END;`)
 for(const op of ['INSERT','UPDATE'])db.exec(`CREATE TRIGGER IF NOT EXISTS payout_${op} AFTER ${op} ON withdrawals
 WHEN new.status IN ('success','failed','reversed') BEGIN
 INSERT OR IGNORE INTO notices(owner,event,kind,amount) VALUES(new.h,new.ref,new.status,new.amount);
 END;`)
 return (owner,through)=>{
 if(Number.isSafeInteger(through))db.prepare('UPDATE notices SET seen=1 WHERE owner=? AND id<=? AND seen=0').run(owner,through)
 return {items:db.prepare('SELECT id,kind,amount,at,seen FROM notices WHERE owner=? ORDER BY id DESC LIMIT 40').all(owner),
 unread:db.prepare('SELECT count(*) AS n FROM notices WHERE owner=? AND seen=0').get(owner).n}
 }
}
