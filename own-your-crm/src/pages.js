// HTML for the coach dashboard and the web test chat. Plain HTML + JS, no build step.
const STYLE = `
*{box-sizing:border-box}body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:#f5f6f8;color:#1b1d21}
header{background:#111827;color:#fff;padding:12px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
header h1{font-size:17px;margin:0;flex:1}nav button{background:none;border:0;color:#cbd5e1;font-size:14px;padding:6px 8px;cursor:pointer}
nav button.on{color:#fff;border-bottom:2px solid #22c55e}main{max-width:960px;margin:0 auto;padding:16px}
.card{background:#fff;border-radius:10px;padding:14px;margin-bottom:12px;box-shadow:0 1px 2px #0001}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{padding:8px 6px;border-bottom:1px solid #eee;text-align:left;vertical-align:top}
button.b{background:#111827;color:#fff;border:0;border-radius:8px;padding:8px 12px;cursor:pointer;font-size:14px}
button.s{background:#e5e7eb;color:#111;border:0;border-radius:6px;padding:5px 8px;cursor:pointer;font-size:13px;margin:2px}
input,textarea,select{width:100%;padding:8px;border:1px solid #d1d5db;border-radius:8px;font:inherit}textarea{min-height:140px}
label{font-size:13px;color:#555;display:block;margin:10px 0 4px}.tag{font-size:12px;border-radius:99px;padding:2px 8px;background:#e5e7eb}
.red{background:#fee2e2;color:#991b1b}.green{background:#dcfce7;color:#166534}.muted{color:#6b7280;font-size:13px}
.msg{padding:6px 10px;border-radius:10px;margin:4px 0;max-width:85%;white-space:pre-wrap}.user{background:#e5e7eb}.assistant{background:#dbeafe;margin-left:auto}.coach{background:#dcfce7;margin-left:auto}
.row{display:flex;gap:8px;align-items:end;flex-wrap:wrap}.row>div{flex:1;min-width:140px}
`;

export const ADMIN_HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Dashboard</title><style>${STYLE}</style></head><body>
<header><h1 id="title">Dashboard</h1><nav id="nav" hidden>
<button data-t="leads" class="on">Leads</button><button data-t="bookings">Bookings</button><button data-t="slots">Open slots</button><button data-t="settings">Settings</button>
</nav></header>
<main>
<div id="login" class="card"><label>Password</label><input id="pw" type="password"><br><br><button class="b" id="loginBtn">Log in</button> <span id="loginErr" class="muted"></span></div>
<div id="app" hidden>
 <section id="t-leads"></section><section id="t-bookings" hidden></section><section id="t-slots" hidden></section><section id="t-settings" hidden></section>
</div>
</main>
<script>
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let PW=localStorage.getItem('pw')||'',S=null,openLead=null;
async function api(p,b){const r=await fetch('/api/admin/'+p,{method:b?'POST':'GET',headers:{authorization:'Bearer '+PW,'content-type':'application/json'},body:b?JSON.stringify(b):undefined});
 if(r.status===401){logout();throw new Error('unauthorized')}return r.json()}
function logout(){localStorage.removeItem('pw');PW='';document.getElementById('app').hidden=true;document.getElementById('nav').hidden=true;document.getElementById('login').hidden=false}
document.getElementById('loginBtn').onclick=async()=>{PW=document.getElementById('pw').value;try{await load();localStorage.setItem('pw',PW)}catch(e){document.getElementById('loginErr').textContent='Mali ang password'}};
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{document.querySelectorAll('nav button').forEach(x=>x.classList.toggle('on',x===b));
 document.querySelectorAll('main section').forEach(s=>s.hidden=s.id!=='t-'+b.dataset.t)});
let seenNeed=null;
function beep(){try{const c=new AudioContext(),o=c.createOscillator(),g=c.createGain();o.connect(g);g.connect(c.destination);o.frequency.value=880;g.gain.value=.2;o.start();o.stop(c.currentTime+.4)}catch(e){}}
function notifyNew(){const ids=S.leads.filter(l=>l.needs_human).map(l=>l.id);
 if(seenNeed){const fresh=S.leads.filter(l=>l.needs_human&&!seenNeed.includes(l.id));
  if(fresh.length){beep();const t='Kailangan ka: '+(fresh[0].name||'bagong lead')+(fresh[0].handoff_reason?' ('+fresh[0].handoff_reason+')':'');
   if(window.Notification&&Notification.permission==='granted')new Notification(t)}}
 seenNeed=ids}
async function enableNotif(){if(!window.Notification){alert('Hindi suportado ng browser na ito ang notifications');return}await Notification.requestPermission();beep();render()}
async function load(){S=await api('state');notifyNew();document.getElementById('login').hidden=true;document.getElementById('app').hidden=false;document.getElementById('nav').hidden=false;
 document.getElementById('title').textContent=S.settings.studio_name+' · Dashboard';render()}
function render(){const L=S.leads,need=L.filter(l=>l.needs_human).length;document.title=(need?'('+need+') ':'')+'Dashboard';
 const booked=S.slots.filter(x=>x.lead_id),open=S.slots.filter(x=>!x.lead_id&&x.starts_at>S.now);
 const past=booked.filter(x=>x.starts_at<S.now),shows=past.filter(x=>x.attendance==='showed').length,ns=past.filter(x=>x.attendance==='no_show').length;
 document.getElementById('t-leads').innerHTML=
 '<div class="card"><b>'+L.length+'</b> leads · <b>'+booked.length+'</b> bookings · <b>'+need+'</b> kailangan ka · sumipot '+shows+' / no-show '+ns+'</div>'+
 (window.Notification&&Notification.permission!=='granted'?'<div class="card"><button class="b" onclick="enableNotif()">I-on ang notifications</button> <span class="muted">Tutunog at magpa-pop-up kapag may chat na kailangan ka. Dapat bukas ang dashboard.</span></div>':'')+
 (need?'<div class="card" style="border-left:4px solid #ef4444"><b>Kailangan ka ('+need+')</b><br><span class="muted">Hindi sumasagot ang bot sa mga chat na ito hanggang ibalik mo.</span></div>':'')+
 '<div class="card"><table><tr><th>Lead</th><th>Channel</th><th>Status</th><th>Huling message</th><th></th></tr>'+
 L.map(l=>'<tr><td>'+esc(l.name||'(walang pangalan)')+'<br><span class="muted">'+esc(l.phone||'')+'</span></td><td>'+esc(l.channel)+'</td><td>'+
 (l.needs_human?'<span class="tag red">Kailangan ka</span><br><span class="muted">'+esc(l.handoff_reason||'')+'</span>':'<span class="tag green">Bot</span>')+
 '</td><td class="muted">'+new Date(l.last_msg_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})+'</td><td><button class="s" onclick="showLead('+l.id+')">Buksan</button></td></tr>').join('')+
 '</table></div><div id="leadBox"></div>';
 document.getElementById('t-bookings').innerHTML='<div class="card"><button class="s" onclick="runRem()">Send due reminders now</button> <span id="remOut" class="muted"></span><table><tr><th>Oras</th><th>Client</th><th>Reminders</th><th>Attendance</th><th></th></tr>'+
 booked.map(x=>'<tr><td>'+esc(x.time)+'</td><td>'+esc(x.name||'')+'<br><span class="muted">'+esc(x.phone||'')+' · '+esc(x.channel||'')+'</span></td><td>'+
 (x.reminded_24?'24h ✓ ':'')+(x.reminded_2?'2h ✓':'')+(x.remind_failed?'<br><span class="tag red">hindi naipadala, i-text mo</span>':'')+'</td><td>'+
 (x.attendance==='showed'?'<span class="tag green">Sumipot</span>':x.attendance==='no_show'?'<span class="tag red">No-show</span>':'')+'</td><td>'+
 '<button class="s" onclick="att('+x.id+',\\'showed\\')">Sumipot</button><button class="s" onclick="att('+x.id+',\\'no_show\\')">No-show</button><button class="s" onclick="cancelB('+x.id+')">Cancel</button></td></tr>').join('')+
 '</table>'+(booked.length?'':'<p class="muted">Wala pang booking.</p>')+'</div>';
 document.getElementById('t-slots').innerHTML='<div class="card"><b>Magdagdag ng open slot</b> <span class="muted">(oras sa Manila)</span><div class="row"><div><label>Petsa at oras</label><input id="slotAt" type="datetime-local"></div>'+
 '<div><label>Ulitin linggo-linggo</label><select id="slotWeeks"><option value="1">Isang beses</option><option value="4">4 na linggo</option><option value="8">8 na linggo</option><option value="12">12 na linggo</option></select></div>'+
 '<div><button class="b" onclick="addSlot()">Add</button></div></div></div><div class="card"><table><tr><th>Bukas na slots ('+open.length+')</th><th></th></tr>'+
 open.map(x=>'<tr><td>'+esc(x.time)+'</td><td><button class="s" onclick="delSlot('+x.id+')">Tanggalin</button></td></tr>').join('')+'</table></div>';
 const st=S.settings,c=S.checks,ok=v=>v?'<span class="tag green">set</span>':'<span class="tag red">wala pa</span>';
 document.getElementById('t-settings').innerHTML='<div class="card"><label>Pangalan ng studio</label><input id="s_name" value="'+esc(st.studio_name)+'">'+
 '<label>Studio info at FAQ (dito kumukuha ng sagot ang bot: presyo, schedule, location)</label><textarea id="s_info">'+esc(st.studio_info)+'</textarea>'+
 '<label>Reminder 24 oras bago ({name}, {time}, {studio})</label><input id="s_r24" value="'+esc(st.reminder_24h)+'">'+
 '<label>Reminder 2 oras bago</label><input id="s_r2" value="'+esc(st.reminder_2h)+'">'+
 '<label>OpenAI model</label><input id="s_model" value="'+esc(st.openai_model)+'">'+
 '<label>Web test chat (/chat)</label><select id="s_web"><option value="1">On</option><option value="0">Off</option></select><br><br>'+
 '<button class="b" onclick="saveSettings()">Save</button> <span id="saved" class="muted"></span></div>'+
 '<div class="card"><b>Secrets</b> <span class="muted">(sine-set sa Cloudflare, hindi dito)</span><br>OpenAI key '+ok(c.openai_key)+' · FB Page token '+ok(c.fb_page_token)+' · FB verify token '+ok(c.fb_verify_token)+' · FB app secret '+ok(c.fb_app_secret)+
 '<p class="muted">Messenger webhook URL: '+esc(location.origin)+'/webhook · Test chat: <a href="/chat" target="_blank">'+esc(location.origin)+'/chat</a></p><button class="s" onclick="logout()">Log out</button></div>';
 document.getElementById('s_web').value=st.web_chat_enabled;if(openLead)showLead(openLead)}
async function showLead(id){openLead=id;const d=await api('lead',{id});const l=d.lead;
 document.getElementById('leadBox').innerHTML='<div class="card"><b>'+esc(l.name||'Lead #'+l.id)+'</b> <span class="muted">'+esc(l.phone||'')+'</span> '+
 (l.needs_human?'<button class="s" onclick="botOn('+id+',true)">Ibalik sa bot</button>':'<button class="s" onclick="botOn('+id+',false)">Ako na sasagot</button>')+
 '<div style="margin-top:10px">'+d.messages.map(m=>'<div class="msg '+esc(m.role)+'">'+esc(m.content)+'</div>').join('')+'</div>'+
 '<div class="row" style="margin-top:8px"><div><input id="replyText" placeholder="Sagot mo bilang coach"></div><div style="flex:0"><button class="b" onclick="reply('+id+')">Send</button></div></div></div>';
 document.getElementById('leadBox').scrollIntoView({block:'nearest'})}
async function reply(id){const t=document.getElementById('replyText').value.trim();if(!t)return;const r=await api('lead/reply',{id,text:t});if(r.error)alert(r.error);await load()}
async function botOn(id,on){await api('lead/bot',{id,bot_on:on});await load()}
async function att(id,a){await api('slots/attendance',{id,attendance:a});await load()}
async function cancelB(id){if(confirm('I-cancel ang booking? Babalik sa open ang slot.')){await api('slots/cancel',{id});await load()}}
async function addSlot(){const v=document.getElementById('slotAt').value;if(!v)return;await api('slots/add',{start:v,weeks:document.getElementById('slotWeeks').value});await load()}
async function delSlot(id){await api('slots/delete',{id});await load()}
async function runRem(){const r=await api('run-reminders',{});document.getElementById('remOut').textContent='Naipadala: '+r.sent;await load()}
async function saveSettings(){await api('settings',{studio_name:s_name.value,studio_info:s_info.value,reminder_24h:s_r24.value,reminder_2h:s_r2.value,openai_model:s_model.value,web_chat_enabled:s_web.value});
 document.getElementById('saved').textContent='Saved';await load()}
if(PW)load().catch(()=>{});setInterval(()=>{if(PW&&!document.getElementById('app').hidden&&!document.activeElement.matches('input,textarea'))load().catch(()=>{})},15000);
</script></body></html>`;

export const CHAT_HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{STUDIO}} · Chat</title><style>${STYLE}
#log{height:calc(100vh - 140px);overflow-y:auto;padding:12px;background:#fff}form{display:flex;gap:8px;padding:10px;background:#fff;border-top:1px solid #eee}
</style></head><body><header><h1>{{STUDIO}}</h1><span class="muted" style="color:#9ca3af">test chat (gaya ng Messenger)</span></header>
<div id="log"></div><form id="f"><input id="t" placeholder="Mag-message..." autocomplete="off"><button class="b">Send</button></form>
<script>
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let sid=localStorage.getItem('sid');if(!sid){sid=crypto.randomUUID();localStorage.setItem('sid',sid)}
const log=document.getElementById('log');let n=-1;
function show(m){if(m.length===n)return;n=m.length;log.innerHTML=m.map(x=>'<div class="msg '+(x.role==='user'?'assistant':'user')+'">'+esc(x.content)+'</div>').join('');log.scrollTop=1e9}
async function poll(){const r=await fetch('/api/chat/history?sid='+sid);show((await r.json()).messages||[])}
document.getElementById('f').onsubmit=async e=>{e.preventDefault();const t=document.getElementById('t'),text=t.value.trim();if(!text)return;t.value='';
 log.insertAdjacentHTML('beforeend','<div class="msg assistant">'+esc(text)+'</div><div class="msg user muted" id="typing">...</div>');log.scrollTop=1e9;n=-1;
 const r=await fetch('/api/chat/send?sid='+sid,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text})});show((await r.json()).messages||[])};
poll();setInterval(poll,10000);
</script></body></html>`;
