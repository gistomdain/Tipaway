import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
mkdirSync('public',{recursive:true})
let html=readFileSync('index.html','utf8')
function patch(before,after){
 if(!html.includes(before))throw Error('Hosted UI needs updating for '+before)
 html=html.replace(before,()=>after)
}
const mailReady=process.env.VERCEL_ENV==='production'&&process.env.RESEND_API_KEY&&process.env.EMAIL_FROM
patch('<html lang=en>','<html lang=en data-server data-mode="live" data-cloud'+(mailReady?'':' data-mail-paused')+'>')
patch("bank&&enabled?'<label>Confirm", "enabled?'<label>Confirm")
patch('if(signup)bankSetup(true)','if(signup && stateReady)bankSetup(true)')
patch("let bank='',signup=true","let stateReady=false;let bank='',signup=true")
patch('profile=state.profile;bank=',"stateReady=!!state.payments;profile=state.profile;bank=")
patch('function checkout(){',`function checkout(){
 if(!stateReady)return show(mark('pending')+'<h2>Tips are paused</h2><p>Payments aren’t available yet. Please check back later.</p><button onclick="box.close()">Close</button>')`)
patch('profile=await api(id+\'/public\')||profile;', "profile=await api(id+'/public');stateReady=!!profile.payments;")
patch("walletView(data,total);",`stateReady=!!data.payments
 if(!stateReady){
  $('bankInfo').textContent='Bank setup and tips are paused until Paystack is connected.'
  $('connect').hidden=true
 }
 walletView(data,total);`)
patch('const needsBank=enabled&&!bank',"const needsBank=stateReady&&!bank")
patch("list.append(emptyState('tips'", "if(!stateReady)list.append(emptyState('tips','Your page is ready','Personalise your profile while payments are paused.'));else list.append(emptyState('tips'")
patch('choose(10000)\n}\nfunction home()',`choose(10000)
 if(guest&&!profile.ready){
  q('main section').innerHTML='<h2>Tips are paused</h2><p>This page isn’t accepting payments yet. Please check back later.</p>'
 }
}
function home()`)
patch("Use a unique password.","Use a unique password with at least 8 characters.")
patch("Verify your email for password recovery. You can also receive tip and withdrawal alerts.","Verify your email to reset your password. Tip alerts are optional.")
patch("Email me about tips and withdrawals","Email me when I receive a tip")
const preview=html.match(/if\(!state.enabled&&!state.address\)\{[\s\S]*?(?= function connected\(address,alerts\))/)
if(!preview)throw Error('Email preview section changed')
patch(preview[0],`if(!state.enabled){
 show(mark('pending')+'<h2>Email is unavailable</h2><p>We can’t send emails right now. Please try again later.</p>'+close)
 return
}
`)
patch('setInterval(()=>{if(!document.hidden&&online)syncInbox()},10000)', 'setInterval(()=>{if(!document.hidden&&online&&stateReady)syncInbox()},60000)')
patch("done();if(save.isConnected)$('warn').textContent='Choose a readable image.'","if($('warn'))$('warn').textContent='Choose a readable image.'")
patch("render();refreshBank();await dashboard()", "render();refreshBank();await dashboard(false,null,state)")
patch("function dashboard(quiet=false,origin=null)", "function dashboard(quiet=false,origin=null,initial=null)")
patch("data=online?await api(account.id+'/owner'):localWallet()", "data=initial||(online?await api(account.id+'/owner'):localWallet())")
writeFileSync('public/index.html',html)
