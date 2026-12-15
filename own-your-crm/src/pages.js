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
<title>Dashboard</title><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon.svg"><link rel="apple-touch-icon" href="/icon.svg"><meta name="theme-color" content="#111827"><style>${STYLE}</style></head><body>
<header><h1 id="title">Dashboard</h1><nav id="nav" hidden>
<button data-t="today" class="on">Today</button><button data-t="leads">Leads</button><button data-t="bookings">Bookings</button><button data-t="clients">Clients</button><button data-t="sales">Sales</button><button data-t="content">Content</button><button data-t="inventory">Inventory</button><button data-t="slots">Open slots</button><button data-t="settings">Settings</button>
</nav></header>
<main>
<div id="login" class="card"><label>Password</label><input id="pw" type="password"><br><br><button class="b" id="loginBtn">Log in</button> <span id="loginErr" class="muted"></span></div>
<div id="app" hidden>
 <section id="t-today"></section><section id="t-leads" hidden></section><section id="t-bookings" hidden></section><section id="t-clients" hidden></section><section id="t-sales" hidden></section><section id="t-content" hidden></section><section id="t-inventory" hidden></section><section id="t-slots" hidden></section><section id="t-settings" hidden></section>
</div>
</main>
<script>
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let PW=localStorage.getItem('pw')||'',S=null,openLead=null;
async function api(p,b){const r=await fetch('/api/admin/'+p,{method:b?'POST':'GET',headers:{authorization:'Bearer '+PW,'content-type':'application/json'},body:b?JSON.stringify(b):undefined});
 if(r.status===401){logout();throw new Error('unauthorized')}return r.json()}
function logout(){localStorage.removeItem('pw');PW='';document.getElementById('app').hidden=true;document.getElementById('nav').hidden=true;document.getElementById('login').hidden=false}
document.getElementById('loginBtn').onclick=async()=>{PW=document.getElementById('pw').value;try{await load();localStorage.setItem('pw',PW)}catch(e){document.getElementById('loginErr').textContent='Mali ang password'}};
function goTab(t){document.querySelectorAll('nav button').forEach(x=>x.classList.toggle('on',x.dataset.t===t));
 document.querySelectorAll('main section').forEach(s=>s.hidden=s.id!=='t-'+t);scrollTo(0,0)}
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>goTab(b.dataset.t));
const STAGES={new:'New',contacted:'Contacted',booked:'Booked',showed:'Sumipot',lost:'Lost'};
const mDay=ms=>new Date(ms+8*36e5).toISOString().slice(0,10);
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
 const booked=S.slots.filter(x=>x.lead_id||x.client_id),open=S.slots.filter(x=>!x.lead_id&&!x.client_id&&x.starts_at>S.now);
 const clientOpts='<option value="">Pumili ng client</option>'+S.clients.map(c=>'<option value="'+c.id+'">'+esc(c.name)+' ('+c.credits+' credits)</option>').join('');
 const past=booked.filter(x=>x.starts_at<S.now),shows=past.filter(x=>x.attendance==='showed').length,ns=past.filter(x=>x.attendance==='no_show').length;
 document.getElementById('t-leads').innerHTML=
 '<div class="card"><b>'+L.length+'</b> leads · <b>'+booked.length+'</b> bookings · <b>'+need+'</b> kailangan ka · sumipot '+shows+' / no-show '+ns+'</div>'+
 (window.Notification&&Notification.permission!=='granted'?'<div class="card"><button class="b" onclick="enableNotif()">I-on ang notifications</button> <span class="muted">Tutunog at magpa-pop-up kapag may chat na kailangan ka. Dapat bukas ang dashboard.</span></div>':'')+
 (need?'<div class="card" style="border-left:4px solid #ef4444"><b>Kailangan ka ('+need+')</b><br><span class="muted">Hindi sumasagot ang bot sa mga chat na ito hanggang ibalik mo.</span></div>':'')+
 '<div class="card"><b>Pipeline:</b> '+Object.keys(STAGES).map(k=>STAGES[k]+' <b>'+L.filter(l=>(l.stage||'new')===k).length+'</b>').join(' · ')+'</div>'+
 '<div class="card"><b>Bagong lead</b> <span class="muted">(walk-in, referral, IG, tawag)</span><div class="row"><div><label>Pangalan</label><input id="nl_name"></div><div><label>Number</label><input id="nl_phone"></div><div><label>Saan galing</label><input id="nl_src" placeholder="hal. Walk-in, Referral, IG"></div><div style="flex:0"><button class="b" onclick="newLead()">Add</button></div></div></div>'+
 '<div class="card"><table><tr><th>Lead</th><th>Channel</th><th>Stage</th><th>Status</th><th>Huling message</th><th></th></tr>'+
 L.map(l=>'<tr><td>'+esc(l.name||'(walang pangalan)')+'<br><span class="muted">'+esc(l.phone||'')+'</span></td><td>'+esc(l.channel)+(l.source?'<br><span class="muted">'+esc(l.source)+'</span>':'')+'</td><td>'+
 '<select style="width:auto" onchange="setStage('+l.id+',this.value)">'+Object.keys(STAGES).map(k=>'<option value="'+k+'"'+((l.stage||'new')===k?' selected':'')+'>'+STAGES[k]+'</option>').join('')+'</select></td><td>'+
 (l.draft_text?'<span class="tag" style="background:#fef3c7">May draft</span><br>':'')+
 (l.needs_human?'<span class="tag red">Kailangan ka</span><br><span class="muted">'+esc(l.handoff_reason||'')+'</span>':l.paused_until>S.now?'<span class="tag">Ikaw muna (24h)</span>':l.channel==='manual'?'':'<span class="tag green">Bot</span>')+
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
 open.map(x=>'<tr><td>'+esc(x.time)+'</td><td><select id="bk'+x.id+'" style="width:auto">'+clientOpts+'</select> <button class="s" onclick="bookSlot('+x.id+')">Book</button> <button class="s" onclick="delSlot('+x.id+')">Tanggalin</button></td></tr>').join('')+'</table></div>';
 const pkgOpts=S.packages.map(p=>'<option value="'+p.id+'">'+esc(p.name)+' · '+p.sessions+' sessions · ₱'+p.price.toLocaleString()+'</option>').join('');
 document.getElementById('t-clients').innerHTML='<div class="card"><b>Bagong client</b><div class="row"><div><label>Pangalan</label><input id="nc_name"></div><div><label>Number</label><input id="nc_phone"></div><div style="flex:0"><button class="b" onclick="newClient()">Add</button></div></div></div>'+
 '<div class="card"><table><tr><th>Client</th><th>Credits</th><th></th></tr>'+S.clients.map(c=>'<tr><td>'+esc(c.name)+(c.alert?' <span class="tag red">⚠ '+esc(c.alert)+'</span>':'')+(c.status==='inactive'?' <span class="tag">Inactive</span>':'')+(c.next_checkin&&c.next_checkin<=S.today&&c.status!=='inactive'?' <span class="tag" style="background:#fef3c7">Check-in due</span>':'')+'<br><span class="muted">'+esc(c.phone||'')+'</span></td><td>'+(c.credits>0?'<span class="tag green">'+c.credits+'</span>':'<span class="tag red">'+c.credits+'</span>')+'</td><td><button class="s" onclick="showClient('+c.id+')">Buksan</button></td></tr>').join('')+'</table>'+(S.clients.length?'':'<p class="muted">Wala pang client. Automatic na nagiging client ang nagbu-book sa chat.</p>')+'</div><div id="clientBox"></div>'+
 '<div class="card"><b>Import clients (CSV)</b> <span class="muted">Unang row: name,phone,email,notes. Lalaktawan ang may kaparehong pangalan at number.</span><br><br><input type="file" id="csvFile" accept=".csv,text/csv"> <button class="s" onclick="importCsv()">Import</button> <span id="csvMsg" class="muted"></span></div>'+
 '<div class="card"><b>Packages</b><table><tr><th>Package</th><th>Sessions</th><th>Presyo</th><th>Valid</th><th></th></tr>'+S.packages.map(p=>'<tr><td>'+esc(p.name)+'</td><td>'+p.sessions+'</td><td>₱'+p.price.toLocaleString()+'</td><td>'+(p.valid_days?p.valid_days+' araw':'—')+'</td><td><button class="s" onclick="delPkg('+p.id+')">Tanggalin</button></td></tr>').join('')+'</table>'+
 '<div class="row"><div><label>Pangalan ng package</label><input id="np_name" placeholder="hal. 10 Sessions"></div><div><label>Ilang sessions</label><input id="np_sessions" type="number" min="1"></div><div><label>Presyo (₱)</label><input id="np_price" type="number" min="0"></div><div><label>Valid ilang araw (optional)</label><input id="np_days" type="number" min="1"></div><div style="flex:0"><button class="b" onclick="newPkg()">Add</button></div></div></div>';
 renderSales();renderContent();renderToday();renderInventory();
 const st=S.settings,c=S.checks,ok=v=>v?'<span class="tag green">set</span>':'<span class="tag red">wala pa</span>';
 document.getElementById('t-settings').innerHTML='<div class="card"><label>Pangalan ng studio</label><input id="s_name" value="'+esc(st.studio_name)+'">'+
 '<label>Studio info at FAQ (dito kumukuha ng sagot ang bot: presyo, schedule, location)</label><textarea id="s_info">'+esc(st.studio_info)+'</textarea>'+
 '<label>Reminder 24 oras bago ({name}, {time}, {studio})</label><input id="s_r24" value="'+esc(st.reminder_24h)+'">'+
 '<label>Reminder 2 oras bago</label><input id="s_r2" value="'+esc(st.reminder_2h)+'">'+
 '<label>OpenAI model</label><input id="s_model" value="'+esc(st.openai_model)+'">'+
 '<label>Bot mode</label><select id="s_bot"><option value="auto">Auto: sumasagot at nagbu-book ang bot</option><option value="draft">Draft: gagawa ng sagot, ikaw ang magse-send</option><option value="off">Off: ikaw lahat ang sasagot</option></select>'+
 '<label>Web test chat (/chat)</label><select id="s_web"><option value="1">On</option><option value="0">Off</option></select><br><br>'+
 '<button class="b" onclick="saveSettings()">Save</button> <span id="saved" class="muted"></span></div>'+
 '<div class="card"><b>Secrets</b> <span class="muted">(sine-set sa Cloudflare, hindi dito)</span><br>OpenAI key '+ok(c.openai_key)+' · FB Page token '+ok(c.fb_page_token)+' · FB verify token '+ok(c.fb_verify_token)+' · FB app secret '+ok(c.fb_app_secret)+
 '<p class="muted">Messenger webhook URL: '+esc(location.origin)+'/webhook · Test chat: <a href="/chat" target="_blank">'+esc(location.origin)+'/chat</a></p><button class="s" onclick="logout()">Log out</button></div>';
 document.getElementById('s_web').value=st.web_chat_enabled;document.getElementById('s_bot').value=st.bot_mode||'auto';if(openLead)showLead(openLead);if(openClient&&!document.querySelector('#w_btn:disabled,#n_btn:disabled'))showClient(openClient)}
async function showLead(id){openLead=id;const d=await api('lead',{id});const l=d.lead;
 document.getElementById('leadBox').innerHTML='<div class="card"><b>'+esc(l.name||'Lead #'+l.id)+'</b> <span class="muted">'+esc(l.phone||'')+'</span> '+
 (l.needs_human||l.paused_until>S.now?'<button class="s" onclick="botOn('+id+',true)">Ibalik sa bot</button>':'<button class="s" onclick="botOn('+id+',false)">Ako na sasagot</button>')+
 (l.paused_until>S.now&&!l.needs_human?'<br><span class="muted">Sumagot ka, kaya tahimik ang bot hanggang '+new Date(l.paused_until).toLocaleString('en-PH',{timeZone:'Asia/Manila'})+'.</span>':'')+
 '<label>Notes</label><div class="row"><div><input id="leadNotes" value="'+esc(l.notes||'')+'"></div><div style="flex:0"><button class="s" onclick="saveLeadNotes('+id+')">Save</button></div></div>'+
 '<div style="margin-top:10px">'+d.messages.map(m=>'<div class="msg '+esc(m.role)+'">'+esc(m.content)+'</div>').join('')+'</div>'+
 (l.draft_text?'<div style="margin-top:8px;padding:8px;background:#fef3c7;border-radius:8px"><b>Draft ng bot</b> <span class="muted">(i-edit kung gusto, tapos Send draft)</span><textarea id="draftText" style="min-height:70px">'+esc(l.draft_text)+'</textarea><button class="b" onclick="draft('+id+',true)">Send draft</button> <button class="s" onclick="draft('+id+',false)">Itapon</button></div>':'')+
 '<div class="row" style="margin-top:8px"><div><input id="replyText" placeholder="Sagot mo bilang coach"></div><div style="flex:0"><button class="b" onclick="reply('+id+')">Send</button></div></div></div>';
 document.getElementById('leadBox').scrollIntoView({block:'nearest'})}
let openClient=null;
const peso=n=>'₱'+Number(n||0).toLocaleString();
async function renderSales(){const d=await api('sales');const co='<option value="">(walang client)</option>'+S.clients.map(c=>'<option value="'+c.id+'">'+esc(c.name)+'</option>').join('');
 if(document.activeElement&&document.activeElement.closest&&document.activeElement.closest('#t-sales'))return;
 document.getElementById('t-sales').innerHTML='<div class="card"><b>Ngayong araw:</b> '+peso(d.today)+' · <b>Ngayong buwan:</b> '+peso(d.month)+'<br><span class="muted">'+d.byMethod.map(m=>esc(m.method)+' '+peso(m.total)+' ('+m.n+')').join(' · ')+'</span></div>'+
 '<div class="card"><b>Bagong benta</b> <span class="muted">(para sa package, gamitin ang Bentahan sa Clients para madagdag ang credits)</span><div class="row"><div><label>Item</label><input id="s_item" placeholder="hal. Drop-in session, tubig, t-shirt"></div><div><label>Halaga (₱)</label><input id="s_amt" type="number" min="0"></div>'+
 '<div><label>Paano nagbayad</label><select id="s_method">'+d.methods.map(m=>'<option>'+m+'</option>').join('')+'</select></div><div><label>Client (optional)</label><select id="s_client">'+co+'</select></div><div style="flex:0"><button class="b" onclick="addSale()">Add</button></div></div></div>'+
 '<div class="card"><table><tr><th>Petsa</th><th>Item</th><th>Client</th><th>Paraan</th><th>Halaga</th><th></th></tr>'+d.list.map(x=>'<tr><td class="muted">'+esc(x.time)+'</td><td>'+esc(x.item)+'</td><td>'+esc(x.client_name||'')+'</td><td>'+esc(x.method)+'</td><td><b>'+peso(x.amount)+'</b></td><td><button class="s" onclick="delSale('+x.id+')">Tanggalin</button></td></tr>').join('')+'</table>'+(d.list.length?'':'<p class="muted">Wala pang benta.</p>')+'</div>'}
let contentBusy=false;
async function renderContent(force){if(contentBusy)return;const box=document.getElementById('t-content');
 if(!force&&box.innerHTML&&document.activeElement&&document.activeElement.closest&&document.activeElement.closest('#t-content'))return;
 if(!force&&box.querySelector('textarea[data-dirty]'))return;
 const d=await api('content'),st=S.settings,plans=d.list.filter(x=>x.kind==='plan'),scripts=d.list.filter(x=>x.kind==='script');
 const item=x=>'<div style="margin-top:12px;border-top:1px solid #eee;padding-top:8px"><b>'+esc(x.title||'')+'</b> '+(x.status==='approved'?'<span class="tag green">Approved</span>':'<span class="tag">Draft</span>')+
  ' <span class="muted">'+esc([x.platform,x.post_date].filter(Boolean).join(' · '))+' · ginawa '+new Date(x.created_at).toLocaleDateString('en-PH',{timeZone:'Asia/Manila'})+'</span>'+
  '<textarea id="ci'+x.id+'" oninput="this.dataset.dirty=1" style="min-height:220px;font-family:ui-monospace,monospace;font-size:13px">'+esc(x.content)+'</textarea>'+
  '<button class="s" onclick="saveContent('+x.id+')">Save</button>'+(x.status==='approved'?'<button class="s" onclick="setContent('+x.id+',0)">Ibalik sa draft</button>':'<button class="s" onclick="setContent('+x.id+',1)">Approve</button>')+
  '<button class="s" onclick="copyContent('+x.id+')">Copy</button><button class="s" onclick="delContent('+x.id+')">Tanggalin</button></div>';
 box.innerHTML='<div class="card"><b>Brand profile</b> <span class="muted">(dito ibinabase ng AI ang content mo)</span><div class="row">'+
 '<div><label>Niche</label><input id="b_niche" value="'+esc(st.brand_niche)+'" placeholder="hal. strength training para sa women 40+"></div>'+
 '<div><label>Target audience</label><input id="b_aud" value="'+esc(st.brand_audience)+'" placeholder="hal. working moms sa Quezon City"></div></div><div class="row">'+
 '<div><label>Tono / boses</label><input id="b_voice" value="'+esc(st.brand_voice)+'" placeholder="hal. Taglish, friendly, motivating"></div>'+
 '<div><label>Main offer</label><input id="b_offer" value="'+esc(st.brand_offer)+'" placeholder="hal. 10-session package, free trial"></div></div><br>'+
 '<button class="b" onclick="saveBrand()">Save brand</button> <span id="b_saved" class="muted"></span></div>'+
 '<div class="card"><b>30-day content plan</b> <span class="muted">(AI draft, i-edit at i-Approve mo)</span><br><br>'+
 '<button class="b" id="cp_btn" onclick="genContent(\\'plan\\')">Gumawa ng 30-day plan</button> <span class="muted" id="cp_msg"></span>'+plans.map(item).join('')+'</div>'+
 '<div class="card"><b>Reel script</b> <span class="muted">(gagamitin ang naka-Approve na 30-day plan kung meron)</span><div class="row">'+
 '<div><label>Platform</label><select id="cs_plat"><option>Facebook Reels</option><option>Instagram Reels</option><option>TikTok</option></select></div>'+
 '<div><label>Petsa ng post</label><input id="cs_date" type="date"></div>'+
 '<div><label>Topic (optional)</label><input id="cs_topic" placeholder="blank = AI ang pipili mula sa plan"></div></div><br>'+
 '<button class="b" id="cs_btn" onclick="genContent(\\'script\\')">Gumawa ng reel script</button> <span class="muted" id="cs_msg"></span>'+scripts.map(item).join('')+
 (scripts.length?'':'<p class="muted">Wala pang script.</p>')+'</div>'}
async function saveBrand(){await api('settings',{brand_niche:b_niche.value,brand_audience:b_aud.value,brand_voice:b_voice.value,brand_offer:b_offer.value});
 document.activeElement.blur();await load();document.getElementById('b_saved').textContent='Saved'}
async function genContent(kind){const p=kind==='plan',btn=document.getElementById(p?'cp_btn':'cs_btn'),msg=document.getElementById(p?'cp_msg':'cs_msg');
 const b=p?{kind}:{kind,platform:cs_plat.value,date:cs_date.value,topic:cs_topic.value};
 btn.disabled=true;contentBusy=true;msg.textContent='Ginagawa... (mga 20-60 segundo)';
 let r;try{r=await api('content/generate',b)}finally{contentBusy=false;btn.disabled=false;msg.textContent=''}
 if(r.error){alert(r.error);return}await renderContent(true)}
async function saveContent(id){await api('content/save',{id,content:document.getElementById('ci'+id).value});document.activeElement.blur();await renderContent(true);alert('Saved')}
async function setContent(id,on){const t=document.getElementById('ci'+id);if(t.dataset.dirty)await api('content/save',{id,content:t.value});
 await api('content/status',{id,status:on?'approved':'draft'});await renderContent(true)}
async function copyContent(id){const t=document.getElementById('ci'+id);try{await navigator.clipboard.writeText(t.value);alert('Na-copy na')}catch(e){t.select();document.execCommand('copy');alert('Na-copy na')}}
async function delContent(id){if(confirm('Tanggalin ito?')){await api('content/delete',{id});await renderContent(true)}}
async function addSale(){const r=await api('sales/add',{item:s_item.value,amount:s_amt.value,method:s_method.value,client_id:s_client.value});if(r.error){alert(r.error);return}document.activeElement.blur();await load()}
async function delSale(id){if(confirm('Tanggalin ang benta? Kung package ito, babawiin din ang credits.')){await api('sales/delete',{id});await load()}}
async function showClient(id){openClient=id;const d=await api('clients/get',{id});const c=d.client;
 const pk=S.packages.map(p=>'<option value="'+p.id+'" data-price="'+p.price+'">'+esc(p.name)+' · '+p.sessions+' sessions · ₱'+p.price.toLocaleString()+'</option>').join('');
 document.getElementById('clientBox').innerHTML='<div class="card" style="border-left:4px solid #22c55e"><b>'+esc(c.name)+'</b> · Credits: <b>'+d.credits+'</b>'+
 '<div class="row"><div><label>Pangalan</label><input id="ec_name" value="'+esc(c.name)+'"></div><div><label>Number</label><input id="ec_phone" value="'+esc(c.phone||'')+'"></div><div><label>Email</label><input id="ec_email" value="'+esc(c.email||'')+'"></div></div>'+
 '<label>Notes (goal, injuries, atbp.)</label><textarea id="ec_notes" style="min-height:70px">'+esc(c.notes||'')+'</textarea><br><button class="s" onclick="saveClient('+c.id+')">Save details</button>'+
 '<div class="row" style="margin-top:12px"><div><label>Magbenta ng package</label><select id="bp_pkg">'+(pk||'<option value="">Gumawa muna ng package sa ibaba</option>')+'</select></div><div><label>Binayad (₱, blank = buong presyo)</label><input id="bp_paid" type="number" min="0"></div><div><label>Paano nagbayad</label><select id="bp_method">'+['Cash','GCash','Maya','Card','Bank transfer'].map(m=>'<option>'+m+'</option>').join('')+'</select></div><div style="flex:0"><button class="b" onclick="buyPkg('+c.id+')">Bentahan</button></div></div>'+
 '<div class="row"><div><label>Dagdag/bawas na credits (hal. 1 o -1)</label><input id="adj_n" type="number"></div><div><label>Dahilan</label><input id="adj_r"></div><div style="flex:0"><button class="s" onclick="adjust('+c.id+')">Save</button></div></div>'+
 '<label>Credit history</label><table>'+d.ledger.map(l=>'<tr><td class="muted">'+new Date(l.created_at).toLocaleDateString('en-PH',{timeZone:'Asia/Manila'})+'</td><td>'+esc(l.reason||'')+(l.amount_paid!=null?' · ₱'+Number(l.amount_paid).toLocaleString():'')+(l.package_id&&l.valid_days?' · valid hanggang '+new Date(l.created_at+l.valid_days*864e5).toLocaleDateString('en-PH',{timeZone:'Asia/Manila'}):'')+'</td><td><b>'+(l.change>0?'+':'')+l.change+'</b></td></tr>').join('')+'</table>'+
 '<label>Bookings</label><table>'+d.bookings.map(b=>'<tr><td>'+esc(b.time)+'</td><td>'+(b.attendance==='showed'?'Sumipot':b.attendance==='no_show'?'No-show':'')+'</td></tr>').join('')+'</table></div>'+
 profileHtml(c)+checkinsHtml(c,d.checkins)+
 '<div class="card"><b>Workout program</b> <span class="muted">(AI draft, i-edit mo bago ibigay)</span><div class="row">'+
 '<div><label>Goal</label><select id="w_goal"><option>Fat loss</option><option>Muscle gain</option><option>Strength</option><option>General fitness</option></select></div>'+
 '<div><label>Level</label><select id="w_level"><option>Beginner</option><option>Intermediate</option><option>Advanced</option></select></div>'+
 '<div><label>Days per week</label><select id="w_days"><option>2</option><option selected>3</option><option>4</option><option>5</option></select></div>'+
 '<div><label>Weeks</label><select id="w_weeks"><option selected>4</option><option>8</option><option>12</option></select></div></div>'+
 '<div class="row"><div><label>Equipment</label><input id="w_eq" value="Dumbbells, barbell, bench, cables, bands"></div><div><label>Injuries/limitations</label><input id="w_lim" placeholder="hal. masakit ang tuhod"></div></div><br>'+
 '<button class="b" id="w_btn" onclick="genPlan('+c.id+',\\'workout\\')">Gumawa ng program</button> <span class="muted" id="w_msg"></span>'+plansHtml(d.plans,'workout')+'</div>'+
 '<div class="card"><b>Nutrition at macros</b> <span class="muted">(AI draft, i-edit mo bago ibigay)</span><div class="row">'+
 '<div><label>Goal</label><select id="n_goal"><option>Fat loss</option><option>Maintain</option><option>Muscle gain</option></select></div>'+
 '<div><label>Sex</label><select id="n_sex"><option>Female</option><option>Male</option></select></div>'+
 '<div><label>Age</label><input id="n_age" type="number"></div><div><label>Weight (kg)</label><input id="n_w" type="number"></div><div><label>Height (cm)</label><input id="n_h" type="number"></div></div>'+
 '<div class="row"><div><label>Activity</label><select id="n_act"><option>Sedentary (office)</option><option selected>Light (2-3x/week)</option><option>Active (4-5x/week)</option><option>Very active</option></select></div><div><label>Food preferences/allergies</label><input id="n_pref" placeholder="hal. walang pork, allergic sa shrimp"></div></div><br>'+
 '<button class="b" id="n_btn" onclick="genPlan('+c.id+',\\'nutrition\\')">Gumawa ng nutrition plan</button> <span class="muted" id="n_msg"></span>'+plansHtml(d.plans,'nutrition')+'</div>'+habitsHtml(c.id,d.habits,d.habitLogs);
 document.getElementById('clientBox').scrollIntoView({block:'nearest'})}
function profileHtml(c){const v=k=>esc(c[k]||''),sel=(id,opts,val)=>'<select id="'+id+'">'+opts.map(o=>'<option'+(o===val?' selected':'')+'>'+o+'</option>').join('')+'</select>';
 return '<div class="card"><b>Profile at health screening</b>'+(c.alert?' <span class="tag red">⚠ '+esc(c.alert)+'</span>':'')+'<div class="row">'+
 '<div><label>Birthday</label><input id="cp_bday" type="date" value="'+v('birthday')+'"></div><div><label>Sex</label>'+sel('cp_sex',['','Female','Male','Other'],c.sex||'')+'</div>'+
 '<div><label>Saan galing</label><input id="cp_src" value="'+v('source')+'" placeholder="hal. FB, Referral"></div><div><label>Status</label><select id="cp_status"><option value="active">Active</option><option value="inactive"'+(c.status==='inactive'?' selected':'')+'>Inactive</option></select></div></div>'+
 '<div class="row"><div><label>Emergency contact (pangalan at number)</label><input id="cp_emer" value="'+v('emergency_contact')+'"></div><div><label>Next check-in</label><input id="cp_next" type="date" value="'+v('next_checkin')+'"></div></div>'+
 '<div class="row"><div><label>Injuries</label><input id="cp_inj" value="'+v('injuries')+'" placeholder="hal. ACL surgery 2022, lower back pain"></div><div><label>Conditions</label><input id="cp_cond" value="'+v('conditions')+'" placeholder="hal. hypertension, asthma, buntis"></div></div>'+
 '<div class="row"><div><label>Gamot</label><input id="cp_med" value="'+v('medications')+'"></div><div><label>Red alert (lalabas na pula)</label><input id="cp_alert" value="'+v('alert')+'" placeholder="hal. Bawal ang jumping"></div></div>'+
 '<label><input type="checkbox" id="cp_consent" style="width:auto"'+(c.consent?' checked':'')+'> Pumayag ang client na i-save ang info niya (Data Privacy Act)</label>'+
 '<button class="s" onclick="saveProfile('+c.id+')">Save profile</button> <span id="cp_msg" class="muted"></span></div>'}
function checkinsHtml(c,list){const f=(x,u)=>x==null?'—':x+u,first=list[list.length-1],last=list[0];
 const diff=first&&last&&first!==last&&first.weight!=null&&last.weight!=null?' · Timbang: '+(last.weight-first.weight>0?'+':'')+(Math.round((last.weight-first.weight)*10)/10)+' kg mula '+esc(first.day):'';
 return '<div class="card"><b>Progress check-ins</b><span class="muted">'+diff+'</span><div class="row">'+
 '<div><label>Petsa</label><input id="ck_day" type="date" value="'+S.today+'"></div><div><label>Timbang (kg)</label><input id="ck_w" type="number" step="0.1"></div><div><label>Body fat %</label><input id="ck_bf" type="number" step="0.1"></div><div><label>Waist (cm)</label><input id="ck_waist" type="number" step="0.1"></div></div>'+
 '<div class="row"><div><label>Notes</label><input id="ck_notes" placeholder="hal. mas malakas na sa squat, kulang sa tulog"></div><div><label>Next check-in</label><input id="ck_next" type="date"></div><div style="flex:0"><button class="b" onclick="addCheckin('+c.id+')">Save check-in</button></div></div>'+
 '<table><tr><th>Petsa</th><th>Timbang</th><th>Body fat</th><th>Waist</th><th>Notes</th><th></th></tr>'+list.map(x=>'<tr><td>'+esc(x.day)+'</td><td>'+f(x.weight,' kg')+'</td><td>'+f(x.body_fat,'%')+'</td><td>'+f(x.waist,' cm')+'</td><td>'+esc(x.notes||'')+'</td><td><button class="s" onclick="delCheckin('+x.id+')">Tanggalin</button></td></tr>').join('')+'</table></div>'}
async function saveProfile(id){const r=await api('clients/save',{id,name:ec_name.value,phone:ec_phone.value,email:ec_email.value,notes:ec_notes.value,birthday:cp_bday.value,sex:cp_sex.value,source:cp_src.value,status:cp_status.value,emergency_contact:cp_emer.value,next_checkin:cp_next.value,injuries:cp_inj.value,conditions:cp_cond.value,medications:cp_med.value,alert:cp_alert.value,consent:cp_consent.checked});if(r.error){alert(r.error);return}await load()}
async function addCheckin(id){const r=await api('checkins/add',{client_id:id,day:ck_day.value,weight:ck_w.value,body_fat:ck_bf.value,waist:ck_waist.value,notes:ck_notes.value,next_checkin:ck_next.value});if(r.error){alert(r.error);return}await load()}
async function delCheckin(id){if(confirm('Tanggalin ang check-in?')){await api('checkins/delete',{id});await load()}}
function parseCsv(t){const rows=[];let row=[],f='',q=false;for(let i=0;i<t.length;i++){const ch=t[i];
 if(q){if(ch=='"'&&t[i+1]=='"'){f+='"';i++}else if(ch=='"')q=false;else f+=ch}
 else if(ch=='"')q=true;else if(ch==','){row.push(f);f=''}else if(ch=='\\n'||ch=='\\r'){if(ch=='\\r'&&t[i+1]=='\\n')i++;row.push(f);f='';if(row.some(x=>x.trim()))rows.push(row);row=[]}else f+=ch}
 row.push(f);if(row.some(x=>x.trim()))rows.push(row);return rows}
async function importCsv(){const file=csvFile.files[0];if(!file)return;const rows=parseCsv(await file.text());if(rows.length<2){csvMsg.textContent='Walang laman';return}
 const h=rows[0].map(x=>x.trim().toLowerCase()),ix=k=>h.findIndex(x=>x.includes(k));const n=ix('name'),p=ix('phone')>=0?ix('phone'):ix('number'),e=ix('email'),o=ix('note');
 if(n<0){csvMsg.textContent='Walang "name" column sa unang row';return}
 const data=rows.slice(1).map(r=>({name:r[n],phone:p>=0?r[p]:'',email:e>=0?r[e]:'',notes:o>=0?r[o]:''}));
 const r=await api('clients/import',{rows:data});csvMsg.textContent=r.error||('Na-import: '+r.added+' · Nilaktawan: '+r.skipped);await load()}
function renderToday(){const T=S.today,need=S.leads.filter(l=>l.needs_human),drafts=S.leads.filter(l=>l.draft_text),fresh=S.leads.filter(l=>(l.stage||'new')==='new');
 const due=S.clients.filter(c=>c.status!=='inactive'&&c.next_checkin&&c.next_checkin<=T),low=S.inventory.filter(i=>i.qty<=i.reorder_level),exp=S.inventory.filter(i=>i.expiry&&i.expiry<=S.soon);
 const sess=S.slots.filter(x=>(x.lead_id||x.client_id)&&mDay(x.starts_at)===T);
 const todo=[[need.length,'Kailangan ka (chat)','leads','red'],[drafts.length,'Draft ng bot na i-approve','leads',''],[fresh.length,'Bagong leads','leads',''],[due.length,'Check-in due','clients',''],[low.length+exp.length,'Paubos o mag-e-expire na stock','inventory','']].filter(t=>t[0]>0);
 document.getElementById('t-today').innerHTML='<div class="card"><b>Ngayon:</b> '+new Date(S.now).toLocaleDateString('en-PH',{timeZone:'Asia/Manila',weekday:'long',month:'long',day:'numeric'})+'</div>'+
 '<div class="card"><b>To-do</b>'+(todo.length?'<table>'+todo.map(t=>'<tr><td>'+t[1]+'</td><td><span class="tag '+t[3]+'">'+t[0]+'</span></td><td><button class="s" onclick="goTab(\\''+t[2]+'\\')">Buksan</button></td></tr>').join('')+'</table>':'<p class="muted">✓ Wala nang kailangang gawin.</p>')+
 (due.length?'<label>Check-in due</label>'+due.map(c=>'<button class="s" onclick="goTab(\\'clients\\');showClient('+c.id+')">'+esc(c.name)+' · '+esc(c.next_checkin)+'</button>').join(''):'')+
 (low.length||exp.length?'<label>Stock</label>'+low.map(i=>'<span class="tag red">'+esc(i.name)+': '+i.qty+' na lang</span> ').join('')+exp.map(i=>'<span class="tag" style="background:#fef3c7">'+esc(i.name)+': expiry '+esc(i.expiry)+'</span> ').join(''):'')+'</div>'+
 '<div class="card"><b>Sessions ngayon ('+sess.length+')</b><table>'+sess.map(x=>'<tr><td>'+esc(x.time)+'</td><td>'+esc(x.name||'')+'<br><span class="muted">'+esc(x.phone||'')+'</span></td><td>'+
 (x.attendance==='showed'?'<span class="tag green">Sumipot</span>':x.attendance==='no_show'?'<span class="tag red">No-show</span>':'<button class="s" onclick="att('+x.id+',\\'showed\\')">Sumipot</button><button class="s" onclick="att('+x.id+',\\'no_show\\')">No-show</button>')+'</td></tr>').join('')+'</table>'+(sess.length?'':'<p class="muted">Walang session ngayon.</p>')+'</div>'}
function renderInventory(){if(document.activeElement&&document.activeElement.closest&&document.activeElement.closest('#t-inventory'))return;
 document.getElementById('t-inventory').innerHTML='<div class="card"><b>Bagong item</b> <span class="muted">(supplements, tubig, merch, towels, equipment)</span><div class="row">'+
 '<div><label>Item</label><input id="iv_name" placeholder="hal. Whey protein 2lbs"></div><div><label>Category</label><select id="iv_cat"><option>Supplement</option><option>Drinks</option><option>Merch</option><option>Supplies</option><option>Equipment</option></select></div>'+
 '<div><label>Stock ngayon</label><input id="iv_qty" type="number" min="0"></div><div><label>Alert kapag ito na lang</label><input id="iv_re" type="number" min="0"></div><div><label>Expiry (optional)</label><input id="iv_exp" type="date"></div><div style="flex:0"><button class="b" onclick="addItem()">Add</button></div></div></div>'+
 '<div class="card"><table><tr><th>Item</th><th>Stock</th><th>Expiry</th><th>Dagdag/bawas</th><th></th></tr>'+S.inventory.map(i=>'<tr><td>'+esc(i.name)+'<br><span class="muted">'+esc(i.category||'')+' · alert sa '+i.reorder_level+'</span></td><td>'+
 (i.qty<=i.reorder_level?'<span class="tag red">'+i.qty+'</span>':'<span class="tag green">'+i.qty+'</span>')+'</td><td>'+(i.expiry?(i.expiry<=S.soon?'<span class="tag" style="background:#fef3c7">'+esc(i.expiry)+'</span>':esc(i.expiry)):'—')+'</td>'+
 '<td><input id="st'+i.id+'" type="number" style="width:80px" placeholder="+10 / -1"> <button class="s" onclick="stock('+i.id+')">Save</button></td><td><button class="s" onclick="archItem('+i.id+')">Tanggalin</button></td></tr>').join('')+'</table>'+(S.inventory.length?'':'<p class="muted">Wala pang item.</p>')+'</div>'}
async function addItem(){const r=await api('inventory/save',{name:iv_name.value,category:iv_cat.value,qty:iv_qty.value,reorder_level:iv_re.value,expiry:iv_exp.value});if(r.error){alert(r.error);return}document.activeElement.blur();await load()}
async function stock(id){const r=await api('inventory/stock',{id,change:document.getElementById('st'+id).value});if(r.error){alert(r.error);return}document.activeElement.blur();await load()}
async function archItem(id){if(confirm('Tanggalin ang item?')){await api('inventory/archive',{id});await load()}}
async function newLead(){const n=nl_name.value.trim();if(!n)return;const r=await api('leads/add',{name:n,phone:nl_phone.value,source:nl_src.value});if(r.error){alert(r.error);return}openLead=r.id;await load()}
async function setStage(id,stage){const l=S.leads.find(x=>x.id===id);await api('leads/update',{id,stage,notes:l?l.notes:null});await load()}
async function saveLeadNotes(id){const l=S.leads.find(x=>x.id===id);await api('leads/update',{id,stage:(l&&l.stage)||'new',notes:leadNotes.value});await load()}
async function draft(id,send){const r=await api('lead/draft',{id,send,text:send?draftText.value:''});if(r.error)alert(r.error);await load()}
function habitsHtml(cid,habits,logs){const done=new Set(logs.map(l=>l.habit_id+'|'+l.day)),days=[];
 for(let i=6;i>=0;i--){const d=new Date(Date.now()-i*864e5);days.push({key:d.toLocaleDateString('en-CA',{timeZone:'Asia/Manila'}),label:d.toLocaleDateString('en-PH',{timeZone:'Asia/Manila',weekday:'short',day:'numeric'})})}
 return '<div class="card"><b>Habits</b> <span class="muted">(i-click ang araw kapag nagawa ng client)</span><table><tr><th>Habit</th>'+days.map(d=>'<th style="text-align:center">'+esc(d.label)+'</th>').join('')+'<th>7 araw</th><th></th></tr>'+
 habits.map(h=>{const n=days.filter(d=>done.has(h.id+'|'+d.key)).length;return '<tr><td>'+esc(h.name)+'</td>'+days.map(d=>{const on=done.has(h.id+'|'+d.key);
  return '<td style="text-align:center"><button class="s" style="min-width:34px;'+(on?'background:#22c55e;color:#fff':'')+'" onclick="toggleHabit('+h.id+',\\''+d.key+'\\')">'+(on?'✓':'·')+'</button></td>'}).join('')+
  '<td><b>'+n+'/7</b></td><td><button class="s" onclick="delHabit('+h.id+')">Tanggalin</button></td></tr>'}).join('')+'</table>'+
 '<div class="row"><div><label>Bagong habit</label><input id="h_name" placeholder="hal. 8,000 steps, 2L tubig, 7 oras tulog"></div><div style="flex:0"><button class="b" onclick="addHabit('+cid+')">Add</button></div></div></div>'}
async function addHabit(id){const n=h_name.value.trim();if(!n)return;await api('habits/add',{client_id:id,name:n});showClient(id)}
async function delHabit(id){if(confirm('Tanggalin ang habit?')){await api('habits/delete',{id});showClient(openClient)}}
async function toggleHabit(id,day){await api('habits/toggle',{habit_id:id,day});showClient(openClient)}
function plansHtml(plans,kind){return plans.filter(p=>p.kind===kind).map(p=>'<div style="margin-top:12px;border-top:1px solid #eee;padding-top:8px"><b>'+esc(p.title||'')+'</b> <span class="muted">'+new Date(p.created_at).toLocaleDateString('en-PH',{timeZone:'Asia/Manila'})+'</span>'+
 '<textarea id="plan'+p.id+'" style="min-height:260px;font-family:ui-monospace,monospace;font-size:13px">'+esc(p.content)+'</textarea>'+
 '<button class="s" onclick="savePlan('+p.id+')">Save</button><button class="s" onclick="printPlan('+p.id+')">Print / PDF</button><button class="s" onclick="delPlan('+p.id+')">Tanggalin</button></div>').join('')}
async function genPlan(id,kind){const w=kind==='workout',btn=document.getElementById(w?'w_btn':'n_btn'),msg=document.getElementById(w?'w_msg':'n_msg');
 const b=w?{goal:w_goal.value,level:w_level.value,days:w_days.value,weeks:w_weeks.value,equipment:w_eq.value,limitations:w_lim.value}:{goal:n_goal.value,sex:n_sex.value,age:n_age.value,weight:n_w.value,height:n_h.value,activity:n_act.value,prefs:n_pref.value};
 btn.disabled=true;msg.textContent='Ginagawa... (mga 20-60 segundo)';const r=await api('plans/generate',{client_id:id,kind,...b});btn.disabled=false;msg.textContent='';if(r.error){alert(r.error);return}await showClient(id)}
async function savePlan(id){await api('plans/save',{id,content:document.getElementById('plan'+id).value});alert('Saved')}
async function delPlan(id){if(confirm('Tanggalin ang plan na ito?')){await api('plans/delete',{id});showClient(openClient)}}
function printPlan(id){const t=document.getElementById('plan'+id).value,w=window.open('');w.document.write('<pre style="font:14px/1.5 system-ui;white-space:pre-wrap;padding:24px"></pre>');w.document.querySelector('pre').textContent=t;w.print()}
async function newClient(){const n=nc_name.value.trim();if(!n)return;const r=await api('clients/save',{name:n,phone:nc_phone.value});openClient=r.id;await load()}
async function saveClient(id){const r=await api('clients/save',{id,name:ec_name.value,phone:ec_phone.value,email:ec_email.value,notes:ec_notes.value});if(r.error)alert(r.error);await load()}
async function buyPkg(id){if(!bp_pkg.value)return;const r=await api('clients/buy',{client_id:id,package_id:bp_pkg.value,amount_paid:bp_paid.value,method:bp_method.value});if(r.error)alert(r.error);await load()}
async function adjust(id){const r=await api('clients/adjust',{client_id:id,change:adj_n.value,reason:adj_r.value});if(r.error)alert(r.error);await load()}
async function newPkg(){const r=await api('packages/save',{name:np_name.value,sessions:np_sessions.value,price:np_price.value,valid_days:np_days.value});if(r.error)alert(r.error);await load()}
async function delPkg(id){if(confirm('Tanggalin ang package? Hindi maaapektuhan ang nabiling credits.')){await api('packages/delete',{id});await load()}}
async function bookSlot(id){const v=document.getElementById('bk'+id).value;if(!v)return;const r=await api('slots/book',{slot_id:id,client_id:v});if(r.error)alert(r.error);await load()}
async function reply(id){const t=document.getElementById('replyText').value.trim();if(!t)return;const r=await api('lead/reply',{id,text:t});if(r.error)alert(r.error);await load()}
async function botOn(id,on){await api('lead/bot',{id,bot_on:on});await load()}
async function att(id,a){await api('slots/attendance',{id,attendance:a});await load()}
async function cancelB(id){if(confirm('I-cancel ang booking? Babalik sa open ang slot.')){await api('slots/cancel',{id});await load()}}
async function addSlot(){const v=document.getElementById('slotAt').value;if(!v)return;await api('slots/add',{start:v,weeks:document.getElementById('slotWeeks').value});await load()}
async function delSlot(id){await api('slots/delete',{id});await load()}
async function runRem(){const r=await api('run-reminders',{});document.getElementById('remOut').textContent='Naipadala: '+r.sent;await load()}
async function saveSettings(){await api('settings',{studio_name:s_name.value,studio_info:s_info.value,reminder_24h:s_r24.value,reminder_2h:s_r2.value,openai_model:s_model.value,web_chat_enabled:s_web.value,bot_mode:s_bot.value});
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

export const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="96" fill="#111827"/><rect x="96" y="216" width="40" height="80" rx="10" fill="#22c55e"/><rect x="376" y="216" width="40" height="80" rx="10" fill="#22c55e"/><rect x="136" y="186" width="44" height="140" rx="12" fill="#fff"/><rect x="332" y="186" width="44" height="140" rx="12" fill="#fff"/><rect x="180" y="242" width="152" height="28" rx="8" fill="#fff"/></svg>`;
