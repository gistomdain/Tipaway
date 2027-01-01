import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
mkdirSync('public',{recursive:true})
const html=readFileSync('index.html','utf8')
 .replace('<html lang=en>','<html lang=en data-server data-mode="live" data-cloud>')
 .replace("bank&&enabled?'<label>Confirm", "enabled?'<label>Confirm")
 .replace('if(signup)bankSetup(true)','if(signup && stateReady)bankSetup(true)')
 .replace("let bank='',signup=true","let stateReady=false;let bank='',signup=true")
 .replace('profile=state.profile;bank=',"stateReady=!!state.payments;profile=state.profile;bank=")
 .replace('function checkout(){',`function checkout(){
 if(!stateReady)return show(mark('pending')+'<h2>Tips are paused</h2><p>Payments aren’t available yet. Please check back later.</p><button onclick="box.close()">Close</button>')`)
 .replace('profile=await api(id+\'/public\')||profile;', "profile=await api(id+'/public');stateReady=!!profile.payments;")
 .replace("walletView(data,total);",`stateReady=!!data.payments
 if(!stateReady){
  $('bankInfo').textContent='Bank setup and tips are paused until Paystack is connected.'
  $('connect').hidden=true
 }
 walletView(data,total);`)
 .replace('const needsBank=enabled&&!bank',"const needsBank=stateReady&&!bank")
 .replace("list.append(emptyState('tips'", "if(!stateReady)list.append(emptyState('tips','Your page is ready','Personalise your profile while payments are paused.'));else list.append(emptyState('tips'")
 .replace('choose(10000)\n}\nfunction home()',`choose(10000)
 if(guest&&!profile.ready){
  q('main section').innerHTML='<h2>Tips are paused</h2><p>This page isn’t accepting payments yet. Please check back later.</p>'
 }
}
function home()`)
 .replace("$('forgot').hidden=signup","$('forgot').hidden=true")
 .replace("Use a unique password.","Save your password securely. Email recovery is not available yet.")
 .replace('q("header button").hidden=true;init()',`$('emailOptions').hidden=true
 q('#dash button[onclick="emailSettings()"]').hidden=true
 q("header button").hidden=true;init()`)
 .replace('setInterval(()=>{if(!document.hidden&&online)syncInbox()},10000)', 'setInterval(()=>{if(!document.hidden&&online&&stateReady)syncInbox()},60000)')
writeFileSync('public/index.html',html)
