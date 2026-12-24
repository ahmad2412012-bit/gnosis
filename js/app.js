/* γνῶσις — GNOSIS | Final build (all features, compact) */

import { auth, db } from './firebase.js';
import {
  onAuthStateChanged, signOut, sendPasswordResetEmail, updateProfile,
  deleteUser, EmailAuthProvider, reauthenticateWithCredential, updatePassword
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, onSnapshot, addDoc, updateDoc, deleteDoc, doc, setDoc,
  writeBatch, getDocs
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* ============ 1. CONSTANTS ============ */
const VT = { dashboard:'Overview', tasks:'Tasks', organizer:'Organizer', pomodoro:'Pomodoro', center:'Library', insights:'Insights', review:'Review', settings:'Settings' };
const DEF = { focus:25, short:5, long:15, sessions:4, dailyGoal:3, autoStart:false };
const XP = { task:10, focus:25, manual:15, note:5 };
const SRS_DAYS = [1, 3, 7, 14, 30, 60];

/* ============ 2. STATE ============ */
let user=null, view='dashboard';
let tasks=[], subjects=[], sessions=[], notes=[];
let settings={...DEF}, xp=0;
let tFilter={search:'',priority:'',subjectId:''}, nFilter={subjectId:'',sort:'pinned'}, sFilter={subjectId:'',date:''};
let subtasks=[], planText='', plan=[];
let reviewIdx=0, reviewFlip=false;

const T = { mode:'focus', d:{focus:1500,short:300,long:900}, total:1500, rem:1500, run:false, endAt:null, subId:'', cycleDone:0, cycleTotal:4 };
let timerInt=null;

/* ============ 3. HELPERS ============ */
const $ = id => document.getElementById(id);
const esc = v => String(v??'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nd = s => String(s??'').replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const today = () => ymd(new Date());
const tom = () => { const d=new Date(); d.setDate(d.getDate()+1); return ymd(d); };
const greet = () => { const h=new Date().getHours(); return h<5?'Late night':h<12?'Good morning':h<17?'Good afternoon':'Good evening'; };
const fmtT = i => { try { return new Date(i).toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'}); } catch { return ''; } };
const fmtD = i => { try { return new Date(i).toLocaleDateString('en-US',{day:'numeric',month:'short'}); } catch { return ''; } };
const fmtSec = s => `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
const fmtDue = s => { if(!s) return ''; const d=new Date(s+'T00:00:00'), t=new Date(); t.setHours(0,0,0,0); const x=Math.round((d-t)/864e5); return x===0?'Today':x===1?'Tomorrow':x===-1?'Yesterday':d.toLocaleDateString('en-US',{day:'numeric',month:'short'}); };
const prio = p => ({low:'Low',med:'Medium',high:'High'}[p]||'Medium');
const subStat = id => { const ss=sessions.filter(s=>s.subjectId===id); return {min:ss.reduce((a,s)=>a+(+s.minutes||0),0), n:ss.length}; };
const streak = () => {
  const days=new Set(sessions.map(s=>(s.date||'').slice(0,10)));
  if(!days.size) return 0;
  const d=new Date(); if(!days.has(today())) d.setDate(d.getDate()-1);
  let n=0;
  while(days.has(ymd(d))){ n++; d.setDate(d.getDate()-1); }
  return n;
};
const weekly = () => {
  const out=[];
  for(let i=6;i>=0;i--){
    const d=new Date(); d.setDate(d.getDate()-i);
    const k=ymd(d);
    const m=sessions.filter(s=>(s.date||'').slice(0,10)===k).reduce((a,s)=>a+(+s.minutes||0),0);
    out.push({label:d.toLocaleDateString('en-US',{weekday:'short'}), mins:m});
  }
  return out;
};

/* ============ 4. SMART PLAN ============ */
const parsePlan = text => text.split(/[\n,;]+/).map(l=>l.trim()).filter(Boolean).map(line=>{
  const m = line.match(/^(.+?)[\s\-—:]*(\d+)\s*(?:m|min|mins|minute|minutes)?\s*$/i);
  return m ? { title: m[1].trim(), minutes: parseInt(m[2],10) } : { title: line, minutes: null };
});

const buildPlan = (items, s) => {
  const fMin=s.focus||25, sMin=s.short||5, lMin=s.long||15, per=s.sessions||4;
  const out=[]; let cnt=0, t=new Date();
  for(let i=0;i<items.length;i++){
    const it=items[i], total=it.minutes||fMin;
    const n=Math.max(1,Math.ceil(total/fMin)), each=Math.floor(total/n), rem=total-each*n;
    for(let k=0;k<n;k++){
      const dur = k===n-1 ? each+rem : each;
      out.push({type:'focus', title:it.title, minutes:dur, start:new Date(t)});
      t = new Date(t.getTime()+dur*60000);
      cnt++;
      const isLast = i===items.length-1 && k===n-1;
      if(!isLast){
        const isLong = cnt%per===0;
        const br = isLong?lMin:sMin;
        out.push({type:'break', label:isLong?'Long break':'Short break', minutes:br, start:new Date(t)});
        t = new Date(t.getTime()+br*60000);
      }
    }
  }
  return out;
};

/* ============ 5. XP / LEVELS / BADGES ============ */
const xpFor = n => 50*n*(n-1);
const lvl = v => { let l=1; while(xpFor(l+1)<=v) l++; const a=xpFor(l), b=xpFor(l+1), s=b-a; return {level:l, progress:s?(v-a)/s:0, inL:v-a, forN:s}; };
const BADGES = [
  {icon:'🎯', name:'First Steps', desc:'First task', check:()=>tasks.filter(t=>t.done).length>=1},
  {icon:'🔥', name:'On Fire', desc:'3-day streak', check:()=>streak()>=3},
  {icon:'🔥', name:'Unstoppable', desc:'7-day streak', check:()=>streak()>=7},
  {icon:'⏱️', name:'Focused', desc:'10 sessions', check:()=>sessions.length>=10},
  {icon:'🍅', name:'Master', desc:'50 sessions', check:()=>sessions.length>=50},
  {icon:'📚', name:'Organized', desc:'5 subjects', check:()=>subjects.length>=5},
  {icon:'📝', name:'Note Taker', desc:'10 notes', check:()=>notes.length>=10},
  {icon:'💯', name:'Centurion', desc:'1000 min', check:()=>sessions.reduce((a,s)=>a+(+s.minutes||0),0)>=1000},
  {icon:'🌟', name:'Rising Star', desc:'Level 5', check:()=>lvl(xp).level>=5},
  {icon:'🏆', name:'Champion', desc:'Level 10', check:()=>lvl(xp).level>=10}
];

/* ============ 6. AUDIO / TOAST / NOTIF ============ */
let actx=null, toastT=null;
const initAudio = () => { try { if(!actx) actx=new(window.AudioContext||window.webkitAudioContext)(); if(actx.state==='suspended') actx.resume(); } catch(e){} };
const beep = () => { try { initAudio(); if(!actx) return; const n=actx.currentTime; [0,.2,.4].forEach((dl,i)=>{ const o=actx.createOscillator(), g=actx.createGain(); o.type='sine'; o.frequency.value=i===2?880:660; g.gain.setValueAtTime(1e-4,n+dl); g.gain.exponentialRampToValueAtTime(.25,n+dl+.02); g.gain.exponentialRampToValueAtTime(1e-4,n+dl+.18); o.connect(g); g.connect(actx.destination); o.start(n+dl); o.stop(n+dl+.2); }); } catch(e){} };
const toast = m => { let el=$('toast'); if(!el){ el=document.createElement('div'); el.id='toast'; el.className='toast'; document.body.appendChild(el); } el.textContent=m; el.classList.add('show'); clearTimeout(toastT); toastT=setTimeout(()=>el.classList.remove('show'),4500); };
const notify = m => { try { if('Notification' in window && Notification.permission==='granted') new Notification('γνῶσις',{body:m}); } catch(e){} };
const askNotify = () => { try { if('Notification' in window && Notification.permission==='default') Notification.requestPermission(); } catch(e){} };

/* ============ 7. TIMER ============ */
const focusMin = () => {
  const s=subjects.find(x=>x.id===T.subId);
  return s && +s.targetMinutes>0 ? Math.ceil(+s.targetMinutes/Math.max(1,settings.sessions)) : (settings.focus||25);
};
const recalcT = () => {
  const f=focusMin();
  T.d = {focus:f*60, short:settings.short*60, long:settings.long*60};
  T.cycleTotal = settings.sessions;
  if(!T.run){ T.total=T.d[T.mode]; T.rem=T.total; }
  updateTDOM();
};
const tick = () => { if(!T.run) return; T.rem=Math.max(0,Math.round((T.endAt-Date.now())/1000)); updateTDOM(); if(T.rem<=0) finishT(); };
const toggleT = () => {
  if(T.run){ T.rem=Math.max(0,Math.round((T.endAt-Date.now())/1000)); T.run=false; clearInterval(timerInt); updateTDOM(); return; }
  initAudio(); askNotify();
  if(T.rem<=0) T.rem=T.total;
  T.run=true; T.endAt=Date.now()+T.rem*1000;
  clearInterval(timerInt); timerInt=setInterval(tick,250); tick();
};
const resetT = () => { T.run=false; T.endAt=null; clearInterval(timerInt); T.total=T.d[T.mode]; T.rem=T.total; updateTDOM(); };
const setMode = m => { T.run=false; T.endAt=null; clearInterval(timerInt); T.mode=m; T.total=T.d[m]; T.rem=T.total; render(); };
const stopCycle = () => { T.run=false; clearInterval(timerInt); T.mode='focus'; T.cycleDone=0; T.total=T.d.focus; T.rem=T.total; render(); };
const skipT = () => {
  T.run=false; clearInterval(timerInt);
  if(T.mode==='focus'){ T.cycleDone++; T.mode = T.cycleDone>=T.cycleTotal?'long':'short'; }
  else if(T.mode==='short') T.mode='focus';
  else { T.mode='focus'; T.cycleDone=0; }
  T.total=T.d[T.mode]; T.rem=T.total; render();
};
const finishT = async () => {
  T.run=false; clearInterval(timerInt); T.rem=0; updateTDOM(); beep();
  const wasF = T.mode==='focus', wasT = T.total;
  if(wasF && user){
    T.cycleDone++;
    try {
      await addDoc(collection(db,'users',user.uid,'sessions'), {subjectId:T.subId||null, minutes:Math.round(wasT/60), date:new Date().toISOString()});
      await addXP(XP.focus, 'Focus session');
    } catch(e){}
  }
  let msg='';
  if(wasF){
    if(T.cycleDone>=T.cycleTotal){ T.mode='long'; msg=`Cycle complete 🎉 — ${T.cycleDone}/${T.cycleTotal}`; }
    else { T.mode='short'; msg=`Session ${T.cycleDone}/${T.cycleTotal} done ✓`; }
  } else if(T.mode==='short'){ T.mode='focus'; msg='Break over — back to focus.'; }
  else { T.mode='focus'; T.cycleDone=0; msg='Long break over — new cycle.'; }
  T.total=T.d[T.mode]; T.rem=T.total;
  render(); toast(msg); notify(msg);
  if(settings.autoStart) setTimeout(()=>{ if(!T.run) toggleT(); }, 1000);
};
const updateTDOM = () => {
  const d=$('timerDisplay'); if(d) d.textContent=fmtSec(T.rem);
  const C=2*Math.PI*86, r=T.total?T.rem/T.total:1;
  const ring=$('timerRingFg'); if(ring) ring.style.strokeDashoffset=String(-(1-r)*C);
  const dot=$('timerRingDot'); if(dot) dot.setAttribute('transform',`rotate(${(1-r)*360} 100 100)`);
  const b=$('timerStartBtn'); if(b) b.textContent=T.run?'Pause':'Start';
  const l=$('timerModeLabel'); if(l) l.textContent={focus:'Focus',short:'Short break',long:'Long break'}[T.mode];
  const cy=$('timerCycle');
  if(cy){
    if(T.mode==='focus') cy.textContent=`Session ${Math.min(T.cycleDone+1,T.cycleTotal)} / ${T.cycleTotal}`;
    else if(T.mode==='short') cy.textContent=`Break — ${T.cycleDone} / ${T.cycleTotal} done`;
    else cy.textContent='Long break — cycle complete';
  }
  document.title = T.run ? `${fmtSec(T.rem)} — ${{focus:'Focus',short:'Break',long:'Long break'}[T.mode]}` : 'γνῶσις — GNOSIS';
  updateDeep();
};

/* ============ 8. DEEP FOCUS ============ */
const openDeep = () => {
  let df=$('deepFocus');
  if(!df){
    df=document.createElement('div'); df.id='deepFocus'; df.className='deep-focus';
    df.innerHTML=`<div class="df-inner"><div class="df-brand">γνῶσις</div><div class="df-ring-wrap"><svg class="df-ring" viewBox="0 0 240 240"><defs><linearGradient id="dfRingGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#6B1A1A"/><stop offset="100%" stop-color="#C94A4A"/></linearGradient></defs><circle class="df-ring-bg" cx="120" cy="120" r="104"/><circle class="df-ring-fg" id="dfRingFg" cx="120" cy="120" r="104" stroke-dasharray="653.45" stroke-dashoffset="0"/></svg><div class="df-center"><div class="df-time" id="dfTime">25:00</div><div class="df-mode" id="dfMode">Focus</div><div class="df-cycle" id="dfCycle"></div></div></div><div class="df-controls"><button class="df-btn df-primary" id="dfToggle">Start</button><button class="df-btn" id="dfReset">Reset</button><button class="df-btn df-exit" id="dfExit">Exit</button></div></div>`;
    document.body.appendChild(df);
    df.addEventListener('click', e => {
      if(e.target.id==='dfToggle') toggleT();
      else if(e.target.id==='dfReset') resetT();
      else if(e.target.id==='dfExit') closeDeep();
    });
  }
  df.hidden=false; updateDeep();
  try { document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); } catch(e){}
};
const closeDeep = () => {
  const df=$('deepFocus'); if(df) df.hidden=true;
  try { document.fullscreenElement && document.exitFullscreen && document.exitFullscreen(); } catch(e){}
};
const updateDeep = () => {
  const df=$('deepFocus'); if(!df||df.hidden) return;
  const C=2*Math.PI*104, r=T.total?T.rem/T.total:1;
  const fg=$('dfRingFg'); if(fg) fg.style.strokeDashoffset=String(-(1-r)*C);
  const t=$('dfTime'); if(t) t.textContent=fmtSec(T.rem);
  const m=$('dfMode'); if(m) m.textContent={focus:'Focus',short:'Short break',long:'Long break'}[T.mode];
  const c=$('dfCycle');
  if(c){
    if(T.mode==='focus') c.textContent=`Session ${Math.min(T.cycleDone+1,T.cycleTotal)} / ${T.cycleTotal}`;
    else if(T.mode==='short') c.textContent=`Break — ${T.cycleDone} / ${T.cycleTotal}`;
    else c.textContent='Long break — complete';
  }
  const b=$('dfToggle'); if(b) b.textContent=T.run?'Pause':'Start';
};

/* ============ 9. AUTH ============ */
onAuthStateChanged(auth, u => {
  if(!u){ window.location.href='login.html'; return; }
  user=u;
  const e=$('userEmail'); if(e) e.textContent = u.displayName||u.email||'User';
  injectLevel(); injectTheme();
  startListeners(u.uid); render();
});
$('logoutBtn').onclick = async () => { await signOut(auth); window.location.href='login.html'; };
$('accountBtn').onclick = () => go('settings');
document.querySelectorAll('.nav-item').forEach(b => b.onclick = () => go(b.dataset.view));
const go = v => {
  view=v;
  if(v==='review'){ reviewIdx=0; reviewFlip=false; }
  document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active', b.dataset.view===v));
  $('viewTitle').textContent = VT[v]||'Overview';
  render();
};

/* ============ 10. FIRESTORE ============ */
const startListeners = uid => {
  onSnapshot(collection(db,'users',uid,'tasks'), s => { tasks=s.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||'')); render(); checkRem(); });
  onSnapshot(collection(db,'users',uid,'subjects'), s => { subjects=s.docs.map(d=>({id:d.id,...d.data()})); recalcT(); render(); });
  onSnapshot(collection(db,'users',uid,'sessions'), s => { sessions=s.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(b.date||'').localeCompare(a.date||'')); render(); });
  onSnapshot(collection(db,'users',uid,'notes'), s => { notes=s.docs.map(d=>({id:d.id,...d.data()})); render(); });
  onSnapshot(doc(db,'users',uid,'settings','timer'), s => {
    settings = s.exists() ? {focus:+s.data().focus||25, short:+s.data().short||5, long:+s.data().long||15, sessions:+s.data().sessions||4, dailyGoal:+s.data().dailyGoal||3, autoStart:!!s.data().autoStart} : {...DEF};
    recalcT(); render();
  });
  onSnapshot(doc(db,'users',uid,'settings','gamification'), s => { xp=s.exists()?(+s.data().xp||0):0; updateLevel(); render(); });
};

/* ============ 11. THEME / LEVEL ============ */
const getTheme = () => localStorage.getItem('gnosis-theme') || 'dark';
const setTheme = t => { localStorage.setItem('gnosis-theme', t); document.documentElement.setAttribute('data-theme', t); const b=$('themeBtn'); if(b) b.textContent=t==='dark'?'☀':'☾'; };
setTheme(getTheme());
document.documentElement.lang='en'; document.documentElement.dir='ltr';
const toggleTheme = () => setTheme(getTheme()==='dark'?'light':'dark');

const updateLevel = () => {
  const n=$('levelNum'); if(!n) return;
  const i=lvl(xp);
  n.textContent=i.level;
  const f=$('xpFill'); if(f) f.style.width=`${Math.min(100,i.progress*100)}%`;
  const t=$('xpText'); if(t) t.textContent=`${i.inL} / ${i.forN} XP`;
};
const injectLevel = () => {
  if($('levelWidget')) return;
  const ub=document.querySelector('.user-box'); if(!ub) return;
  const d=document.createElement('div'); d.className='level-widget'; d.id='levelWidget';
  d.innerHTML=`<div class="level-head"><span class="level-tag">LV</span><span class="level-num" id="levelNum">1</span></div><div class="xp-bar"><div class="xp-fill" id="xpFill"></div></div><div class="xp-text" id="xpText">0 / 100 XP</div>`;
  ub.insertBefore(d, ub.firstChild);
  updateLevel();
};
const injectTheme = () => {
  const a=document.querySelector('.user-actions'); if(!a||$('themeBtn')) return;
  const b=document.createElement('button'); b.id='themeBtn'; b.className='btn-icon'; b.title='Theme';
  b.textContent=getTheme()==='dark'?'☀':'☾'; b.onclick=toggleTheme;
  a.appendChild(b);
};
const addXP = async (amt, reason) => {
  if(!user || amt<=0) return;
  try { await setDoc(doc(db,'users',user.uid,'settings','gamification'), {xp:(xp||0)+amt, updatedAt:new Date().toISOString()}, {merge:true}); if(reason) toast(`+${amt} XP — ${reason}`); } catch(e){}
};

/* ============ 12. RECURRING / REMINDERS ============ */
const checkRem = () => {
  const due = tasks.filter(t=>!t.done && t.due===today());
  if(!due.length) return;
  const k='gnosis-rem-'+today();
  if(sessionStorage.getItem(k)) return;
  sessionStorage.setItem(k,'1');
  if('Notification' in window && Notification.permission==='granted') new Notification('γνῶσις',{body:`${due.length} task(s) due today`});
};
const createNext = async t => {
  const base = t.due ? new Date(t.due+'T00:00:00') : new Date();
  if(t.recurrence==='daily') base.setDate(base.getDate()+1);
  else if(t.recurrence==='weekly') base.setDate(base.getDate()+7);
  else if(t.recurrence==='monthly') base.setMonth(base.getMonth()+1);
  const ndue = ymd(base);
  try { await addDoc(collection(db,'users',user.uid,'tasks'), {title:t.title, description:t.description||'', priority:t.priority||'med', subjectId:t.subjectId||null, due:ndue, done:false, subtasks:(t.subtasks||[]).map(s=>({...s,done:false})), recurrence:t.recurrence, xpAwarded:false, createdAt:new Date().toISOString()}); toast(`Recurring: "${t.title}" → ${ndue}`); } catch(e){}
};
const remBanner = () => {
  const t=tasks.filter(x=>!x.done && x.due===today());
  const m=tasks.filter(x=>!x.done && x.due===tom());
  if(!t.length && !m.length) return '';
  return `<div class="panel" style="border-color:rgba(201,74,74,.5);background:rgba(201,74,74,.08)"><div style="display:flex;flex-direction:column;gap:8px;font-size:13px">${t.length?`<div>🔔 <b>${t.length}</b> task(s) due <b>today</b></div>`:''}${m.length?`<div>📅 <b>${m.length}</b> task(s) due tomorrow</div>`:''}</div></div>`;
};

/* ============ 13. FILTERS ============ */
const matchTask = t => {
  if(tFilter.search && !(t.title||'').toLowerCase().includes(tFilter.search.toLowerCase())) return false;
  if(tFilter.priority && (t.priority||'med')!==tFilter.priority) return false;
  if(tFilter.subjectId && t.subjectId!==tFilter.subjectId) return false;
  return true;
};
const visNotes = () => {
  let l=notes.slice();
  if(nFilter.subjectId) l=l.filter(n=>n.subjectId===nFilter.subjectId);
  if(nFilter.sort==='newest') l.sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''));
  else if(nFilter.sort==='oldest') l.sort((a,b)=>(a.createdAt||'').localeCompare(b.createdAt||''));
  else l.sort((a,b)=>{ if(!!b.pinned!==!!a.pinned) return (b.pinned?1:0)-(a.pinned?1:0); return (b.createdAt||'').localeCompare(a.createdAt||''); });
  return l;
};
const filtSess = () => {
  let l=sessions.slice();
  if(sFilter.subjectId) l=l.filter(s=>s.subjectId===sFilter.subjectId);
  if(sFilter.date) l=l.filter(s=>(s.date||'').slice(0,10)===sFilter.date);
  return l;
};

/* ============ 14. FLASHCARDS / SRS ============ */
const dueCards = () => notes.filter(n => n.isCard && (!n.srsDue || new Date(n.srsDue).getTime()<=Date.now()));
const allCards = () => notes.filter(n => n.isCard);
const rateCard = async rate => {
  const due = dueCards();
  const card = due[reviewIdx];
  if(!card || !user) return;
  const oldL = card.srsLevel || 0;
  let newL;
  if(rate===0) newL=0;
  else if(rate===1) newL=Math.max(0, oldL);
  else newL=Math.min(5, oldL+1);
  const nextDue = new Date(Date.now() + SRS_DAYS[newL]*86400000).toISOString();
  try {
    await updateDoc(doc(db,'users',user.uid,'notes',card.id), {isCard:true, srsLevel:newL, srsDue:nextDue, srsReviewed:(card.srsReviewed||0)+1});
    reviewFlip=false;
    if(reviewIdx >= dueCards().length) reviewIdx=0;
    render();
  } catch(e){}
};
const toggleCard = async id => {
  const n = notes.find(x=>x.id===id);
  if(!n || !user) return;
  try {
    await updateDoc(doc(db,'users',user.uid,'notes',id), {isCard:!n.isCard, srsLevel:n.isCard?undefined:0, srsDue:n.isCard?undefined:new Date().toISOString()});
    toast(n.isCard?'Card removed':'Card added ✓');
  } catch(e){}
};

/* ============ 15. RENDER ============ */
const render = () => {
  if(document.activeElement && document.activeElement.id==='planText') return;
  const c=$('content'); if(!c) return;
  const views = {
    dashboard: viewDash, tasks: viewTasks, organizer: viewOrg,
    pomodoro: viewPomo, center: viewLib, insights: viewInsights,
    review: viewReview, settings: viewSettings
  };
  c.innerHTML = (views[view] || viewDash)();
  updateTDOM();
  initPickers();
};

/* ============ 16. DATE PICKERS ============ */
const initPickers = () => {
  if(typeof flatpickr==='undefined') return;
  document.querySelectorAll('[data-datepicker]').forEach(el=>{
    if(el._flatpickr) return;
    flatpickr(el, {dateFormat:'Y-m-d', allowInput:true, disableMobile:true});
  });
};

/* ============ 17. SHARED UI ============ */
const timerPanel = () => {
  const C=2*Math.PI*86, r=T.total?T.rem/T.total:1, off=-(1-r)*C, ang=(1-r)*360;
  const opts = subjects.map(s=>{ const lbl=s.targetMinutes?`${s.name} — ${s.targetMinutes}m`:s.name; return `<option value="${s.id}" ${s.id===T.subId?'selected':''}>${esc(lbl)}</option>`; }).join('');
  const sub = subjects.find(s=>s.id===T.subId);
  const plan_ = (sub && +sub.targetMinutes>0) ? `Plan: ${sub.targetMinutes}m · ${settings.sessions} × ${focusMin()}m per session` : `No subject target — using ${settings.focus}m`;
  return `<div class="panel timer-panel"><div class="panel-head"><h2>Focus Timer</h2><div class="mode-tabs"><button class="mode-tab ${T.mode==='focus'?'active':''}" data-action="timer-mode" data-mode="focus">Focus</button><button class="mode-tab ${T.mode==='short'?'active':''}" data-action="timer-mode" data-mode="short">Short Break</button><button class="mode-tab ${T.mode==='long'?'active':''}" data-action="timer-mode" data-mode="long">Long Break</button></div></div><div class="timer-body"><div class="timer-ring-wrap"><svg class="timer-ring" viewBox="0 0 200 200"><defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#6B1A1A"/><stop offset="100%" stop-color="#C94A4A"/></linearGradient></defs><circle class="timer-ring-bg" cx="100" cy="100" r="86"/><circle class="timer-ring-fg" id="timerRingFg" cx="100" cy="100" r="86" stroke-dasharray="${C}" stroke-dashoffset="${off}"/><circle id="timerRingDot" cx="186" cy="100" r="5" fill="#C94A4A" transform="rotate(${ang} 100 100)"/></svg><div class="timer-center"><div class="timer-time" id="timerDisplay">${fmtSec(T.rem)}</div><div class="timer-label" id="timerModeLabel"></div><div class="timer-cycle" id="timerCycle"></div></div></div><div class="timer-side"><div class="field"><label>Subject (optional)</label><select class="select" id="timerSubject"><option value="">No subject</option>${opts}</select></div><div class="timer-plan">${plan_}</div><div class="timer-controls"><button class="btn btn-primary" id="timerStartBtn" data-action="timer-toggle">${T.run?'Pause':'Start'}</button><button class="btn" data-action="timer-reset">Reset</button><button class="btn" data-action="timer-skip">Skip</button><button class="btn" data-action="timer-stop">Stop cycle</button><button class="btn" data-action="timer-deep">🧘 Deep Focus</button></div></div></div></div>`;
};

const timerSettingsPanel = () => `<div class="panel"><div class="panel-head"><h2>Timer settings</h2></div><form data-form="timer-settings"><div class="form-row"><div class="field"><label>Short break</label><input class="input" type="text" inputmode="numeric" dir="ltr" name="short" value="${nd(settings.short)}" required/></div><div class="field"><label>Long break</label><input class="input" type="text" inputmode="numeric" dir="ltr" name="long" value="${nd(settings.long)}" required/></div><div class="field"><label>Sessions / cycle</label><input class="input" type="text" inputmode="numeric" dir="ltr" name="sessions" value="${nd(settings.sessions)}" required/></div><div class="field"><label>Daily goal</label><input class="input" type="text" inputmode="numeric" dir="ltr" name="dailyGoal" value="${nd(settings.dailyGoal)}" required/></div><button class="btn btn-primary" type="submit">Save</button></div><div style="margin-top:14px;display:flex;align-items:center;gap:10px"><input type="checkbox" id="autoStartCheck" name="autoStart" ${settings.autoStart?'checked':''}/><label for="autoStartCheck" style="font-size:13px;color:var(--muted);cursor:pointer">Auto-start next phase</label></div></form><div class="timer-plan" style="margin-top:12px">Focus per session = <b>Subject Target ÷ Sessions</b>.</div></div>`;

const planPanel = () => {
  const endTime = plan.length ? (() => { const l=plan[plan.length-1]; const e=new Date(l.start.getTime()+l.minutes*60000); return `${String(e.getHours()).padStart(2,'0')}:${String(e.getMinutes()).padStart(2,'0')}`; })() : '';
  return `<div class="panel plan-panel"><div class="panel-head"><h2>Smart Plan</h2></div><p style="font-size:12.5px;color:var(--muted);margin-bottom:10px;line-height:1.6">Write what's on you today, one per line, with minutes. Example: <b style="color:var(--text)">Math chapter 3 — 60</b>.</p><textarea class="input" id="planText" rows="4" placeholder="Math — 60&#10;Physics — 90&#10;English — 30">${esc(planText)}</textarea><div style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap"><button class="btn btn-primary" data-action="plan-generate">Generate plan</button><button class="btn" data-action="plan-apply" ${plan.length?'':'disabled'}>Create tasks</button><button class="btn" data-action="plan-clear">Clear</button></div>${plan.length?`<div class="plan-summary"><span><b>${plan.filter(s=>s.type==='focus').length}</b> focus sessions</span><span><b>${plan.reduce((a,s)=>a+s.minutes,0)}</b> min total</span><span>Ends ~<b>${endTime}</b></span></div><div class="plan-preview">${plan.map(s=>`<div class="plan-row ${s.type}"><span class="plan-time">${fmtT(s.start)}</span><span class="plan-badge">${s.type==='focus'?'Focus':s.label}</span><span class="plan-title">${s.type==='focus'?esc(s.title):'—'}</span><span class="plan-dur">${s.minutes}m</span></div>`).join('')}</div>`:''}</div>`;
};

const taskItem = t => {
  const s=subjects.find(x=>x.id===t.subjectId);
  const due=t.due?fmtDue(t.due):'';
  const stc=t.subtasks?.length?`✓ ${t.subtasks.filter(x=>x.done).length}/${t.subtasks.length}`:'';
  const rec=t.recurrence&&t.recurrence!=='none'?`<span class="badge">🔁 ${t.recurrence}</span>`:'';
  return `<li class="task-item ${t.done?'done':''}"><button class="task-check" data-action="toggle-task" data-id="${t.id}">${t.done?'✓':''}</button><div class="task-body"><div class="task-title">${esc(t.title)}</div>${t.description?`<div class="task-desc">${esc(t.description)}</div>`:''}<div class="task-meta"><span class="badge prio-${t.priority||'med'}">${prio(t.priority)}</span>${s?`<span class="badge" style="color:${s.color};border-color:${s.color}55">${esc(s.name)}</span>`:''}${due?`<span class="badge">📅 ${due}</span>`:''}${stc?`<span class="badge">${stc}</span>`:''}${rec}</div></div><button class="btn-icon" data-action="edit-task" data-id="${t.id}">✎</button><button class="btn-icon" data-action="delete-task" data-id="${t.id}">🗑️</button></li>`;
};

const sessItem = s => {
  const sub=subjects.find(x=>x.id===s.subjectId);
  return `<li class="session-item"><div class="session-min">${s.minutes}m</div><div style="flex:1;min-width:0"><div class="task-title">${sub?esc(sub.name):'General session'}</div><div class="session-time">${fmtT(s.date)} • ${fmtD(s.date)}</div></div><button class="btn-icon" data-action="edit-session" data-id="${s.id}">✎</button><button class="btn-icon" data-action="delete-session" data-id="${s.id}">🗑️</button></li>`;
};

const noteCard = n => {
  const sub=subjects.find(s=>s.id===n.subjectId);
  return `<div class="note-card ${n.pinned?'pinned':''}"><div class="note-title">${n.pinned?'<span class="pin-badge">📌</span>':''}${esc(n.title)}</div>${n.content?`<div class="note-body">${esc(n.content)}</div>`:''}<div class="note-foot"><div style="display:flex;gap:6px;flex-wrap:wrap">${n.tag?`<span class="badge">${esc(n.tag)}</span>`:''}${sub?`<span class="badge" style="color:${sub.color};border-color:${sub.color}55">${esc(sub.name)}</span>`:''}</div><div style="display:flex;gap:6px;align-items:center">${n.url?`<a class="note-link" href="${esc(n.url)}" target="_blank" rel="noopener">Open ↗</a>`:''}<button class="btn-icon" data-action="toggle-card" data-id="${n.id}" title="${n.isCard?'Remove flashcard':'Make flashcard'}">${n.isCard?'🗂️':'🃏'}</button><button class="btn-icon" data-action="edit-note" data-id="${n.id}">✎</button><button class="btn-icon" data-action="delete-note" data-id="${n.id}">🗑️</button></div></div></div>`;
};

/* ============ 18. VIEWS ============ */
const weeklyPanel = () => {
  const d=weekly(), max=Math.max(...d.map(x=>x.mins),1);
  const st=streak(), tc=sessions.filter(s=>(s.date||'').slice(0,10)===today()).length;
  const goal=settings.dailyGoal||3, pct=Math.min(100,(tc/goal)*100);
  return `<div class="panel"><div class="panel-head"><h2>This week</h2></div><div class="progress-panel"><div class="chart-bars">${d.map(x=>{ const h=x.mins?Math.max(3,Math.round((x.mins/max)*130)):3; return `<div class="chart-col"><div class="chart-val">${x.mins}</div><div class="chart-bar" style="height:${h}px"></div><div class="chart-label">${x.label}</div></div>`; }).join('')}</div><div class="goals-side"><div class="goal-item"><div class="goal-label">Streak</div><div class="goal-value">🔥 ${st} ${st===1?'day':'days'}</div></div><div class="goal-item"><div class="goal-label">Daily goal</div><div class="goal-value">${tc} / ${goal}</div><div class="goal-bar"><div class="goal-fill" style="width:${pct}%"></div></div></div></div></div></div>`;
};

const monthlyPanel = () => {
  const now=new Date(), mk=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
  const ms=sessions.filter(s=>(s.date||'').slice(0,7)===mk);
  const mins=ms.reduce((a,s)=>a+(+s.minutes||0),0);
  const days=new Set(ms.map(s=>(s.date||'').slice(0,10))).size;
  const byDay={}; ms.forEach(s=>{ const k=(s.date||'').slice(0,10); byDay[k]=(byDay[k]||0)+(+s.minutes||0); });
  const best=Object.entries(byDay).sort((a,b)=>b[1]-a[1])[0];
  const bestStr=best?`${new Date(best[0]).toLocaleDateString('en-US',{month:'short',day:'numeric'})} · ${best[1]}m`:'—';
  const name=now.toLocaleDateString('en-US',{month:'long',year:'numeric'});
  return `<div class="panel"><div class="panel-head"><h2>${name}</h2></div><div class="stats-grid" style="margin-bottom:0"><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${ms.length}</div><div class="stat-label">Sessions</div></div><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${mins}m</div><div class="stat-label">Total minutes</div></div><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${days}</div><div class="stat-label">Days studied</div></div><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value" style="font-size:18px">${bestStr}</div><div class="stat-label">Best day</div></div></div></div>`;
};

const achPanel = () => {
  const ok=BADGES.filter(b=>b.check()).length;
  return `<div class="panel"><div class="panel-head"><h2>Achievements</h2><span style="font-size:12px;color:var(--muted)">${ok}/${BADGES.length}</span></div><div class="ach-grid">${BADGES.map(b=>{ const o=b.check(); return `<div class="ach-item ${o?'':'locked'}"><div class="ach-icon">${o?b.icon:'🔒'}</div><div class="ach-info"><div class="ach-name">${b.name}</div><div class="ach-desc">${b.desc}</div></div></div>`; }).join('')}</div></div>`;
};

const weeklyPlanPanel = () => {
  const days = [];
  const td = new Date();
  for(let i=0;i<7;i++){ const d=new Date(td); d.setDate(td.getDate()+i); days.push({key:ymd(d), label:i===0?'Today':d.toLocaleDateString('en-US',{weekday:'short'}), tasks:[]}); }
  const active = tasks.filter(t=>!t.done);
  const unsched = [];
  active.forEach(t=>{ if(t.due){ const slot=days.find(d=>d.key===t.due); if(slot) slot.tasks.push(t); else if(t.due<days[0].key) days[0].tasks.push(t); else unsched.push(t); } else unsched.push(t); });
  const targets=[3,2,3,2,3,2,1];
  unsched.forEach((t,i)=>{ for(let k=0;k<7;k++){ const idx=(i+k)%7; if(days[idx].tasks.length<targets[idx]){ days[idx].tasks.push(t); return; } } days[i%7].tasks.push(t); });
  return `<div class="panel"><div class="panel-head"><h2>This week's plan</h2><button class="btn" data-action="export-pdf">⬇ PDF</button></div><div class="week-plan">${days.map(d=>`<div class="week-day ${d.key===today()?'today':''}"><div class="week-day-name">${d.label}</div><div class="week-day-count">${d.tasks.length} task${d.tasks.length===1?'':'s'}</div>${d.tasks.slice(0,3).map(t=>`<div class="week-task p-${t.priority||'med'}">${esc(t.title)}</div>`).join('')}${d.tasks.length>3?`<div class="week-day-count">+${d.tasks.length-3} more</div>`:''}</div>`).join('')}</div></div>`;
};

const viewDash = () => {
  const tS=sessions.filter(s=>(s.date||'').slice(0,10)===today());
  const tM=tS.reduce((a,s)=>a+(+s.minutes||0),0);
  const act=tasks.filter(t=>!t.done).slice(0,5), rec=sessions.slice(0,5);
  const done=tasks.filter(t=>t.done).length;
  return `<div class="welcome-panel"><div><div class="welcome-title">${greet()} 👋</div><div class="welcome-sub">Ready to get something done today?</div></div><button class="btn btn-primary" data-action="go-view" data-view="pomodoro">Start focus session</button></div>${remBanner()}${timerPanel()}<div class="stats-grid"><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${done}/${tasks.length}</div><div class="stat-label">Tasks completed</div></div><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${tS.length}</div><div class="stat-label">Sessions today</div></div><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${tM}m</div><div class="stat-label">Focus minutes</div></div><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${subjects.length}</div><div class="stat-label">Subjects</div></div></div>${weeklyPanel()}${monthlyPanel()}${achPanel()}<div class="panel"><div class="panel-head"><h2>Active tasks</h2><button class="btn" data-action="go-view" data-view="tasks">Show all</button></div>${act.length?`<ul class="task-list">${act.map(taskItem).join('')}</ul>`:`<div class="empty">No active tasks.</div>`}</div><div class="panel"><div class="panel-head"><h2>Recent sessions</h2></div>${rec.length?`<ul class="session-list">${rec.map(sessItem).join('')}</ul>`:`<div class="empty">No sessions yet.</div>`}</div>`;
};

const viewTasks = () => {
  const a=tasks.filter(t=>!t.done&&matchTask(t)), d=tasks.filter(t=>t.done&&matchTask(t));
  const so=subjects.map(s=>`<option value="${s.id}" ${tFilter.subjectId===s.id?'selected':''}>${esc(s.name)}</option>`).join('');
  return `<div class="panel"><div class="panel-head"><h2>New task</h2></div><form class="add-form" data-form="task"><input class="input" name="title" placeholder="What do you want to get done?" required/><select class="select" name="priority"><option value="low">Low</option><option value="med" selected>Medium</option><option value="high">High</option></select><select class="select" name="subjectId"><option value="">No subject</option>${subjects.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select><input class="input" type="text" name="due" placeholder="Pick a date..." lang="en" dir="ltr" data-datepicker/><button class="btn btn-primary" type="submit">Add</button></form></div>${weeklyPlanPanel()}<div class="panel"><div class="panel-head"><h2>Filter</h2></div><div class="filter-bar"><input class="input" id="taskSearch" placeholder="Search tasks..." value="${esc(tFilter.search)}"/><select class="select" id="taskPriorityFilter"><option value="">All priorities</option><option value="high" ${tFilter.priority==='high'?'selected':''}>High</option><option value="med" ${tFilter.priority==='med'?'selected':''}>Medium</option><option value="low" ${tFilter.priority==='low'?'selected':''}>Low</option></select><select class="select" id="taskSubjectFilter"><option value="">All subjects</option>${so}</select></div></div><div class="panel"><div class="panel-head"><h2>In progress (${a.length})</h2></div>${a.length?`<ul class="task-list">${a.map(taskItem).join('')}</ul>`:`<div class="empty">No matching tasks.</div>`}</div>${d.length?`<div class="panel"><div class="panel-head"><h2>Completed (${d.length})</h2></div><ul class="task-list">${d.map(taskItem).join('')}</ul></div>`:''}`;
};

const viewOrg = () => {
  const cards=subjects.map(s=>{ const st=subStat(s.id); const t=s.targetMinutes?` • target ${s.targetMinutes}m`:''; return `<div class="subject-card" style="--c:${s.color||'#C94A4A'}"><div class="subject-dot"></div><div class="subject-info"><div class="subject-name">${esc(s.name)}</div><div class="subject-meta">${st.min}m • ${st.n} sessions${t}</div></div><button class="btn-icon" data-action="edit-subject" data-id="${s.id}">✎</button><button class="btn-icon" data-action="delete-subject" data-id="${s.id}">🗑️</button></div>`; }).join('');
  const opt=subjects.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('');
  const sf=subjects.map(s=>`<option value="${s.id}" ${sFilter.subjectId===s.id?'selected':''}>${esc(s.name)}</option>`).join('');
  const f=filtSess();
  return `<div class="panel"><div class="panel-head"><h2>Subjects</h2></div>${subjects.length?`<div class="subject-grid">${cards}</div>`:`<div class="empty">No subjects yet.</div>`}</div><div class="panel"><div class="panel-head"><h2>Add subject</h2></div><form class="form-row" data-form="subject"><div class="field"><label>Subject name</label><input class="input" name="name" placeholder="e.g. Mathematics" required/></div><div class="field" style="flex:0 0 130px"><label>Target (min)</label><input class="input" type="text" inputmode="numeric" dir="ltr" name="targetMinutes" placeholder="60"/></div><div class="field" style="flex:0 0 auto"><label>Color</label><input class="color-input" type="color" name="color" value="#C94A4A"/></div><button class="btn btn-primary" type="submit">Add subject</button></form></div><div class="panel"><div class="panel-head"><h2>Log study session</h2></div><form class="form-row" data-form="session"><div class="field"><label>Subject</label><select class="select" name="subjectId" required><option value="">Select a subject...</option>${opt}</select></div><div class="field" style="flex:0 0 140px"><label>Minutes</label><input class="input" type="text" inputmode="numeric" dir="ltr" name="minutes" value="${nd(focusMin())}" required/></div><button class="btn btn-primary" type="submit">Log session</button></form></div><div class="panel"><div class="panel-head"><h2>Session history (${f.length}/${sessions.length})</h2></div><div class="filter-bar"><select class="select" id="sessSubjectFilter"><option value="">All subjects</option>${sf}</select><input class="input" type="text" id="sessDateFilter" value="${esc(sFilter.date)}" placeholder="Filter by date..." lang="en" dir="ltr" data-datepicker/></div>${f.length?`<ul class="session-list">${f.slice(0,25).map(sessItem).join('')}</ul>`:`<div class="empty">No matching sessions.</div>`}</div>`;
};

const viewPomo = () => {
  const tS=sessions.filter(s=>(s.date||'').slice(0,10)===today());
  const tM=tS.reduce((a,s)=>a+(+s.minutes||0),0);
  return `${timerPanel()}${planPanel()}${timerSettingsPanel()}<div class="stats-grid"><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${tS.length}</div><div class="stat-label">Sessions today</div></div><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${tM}m</div><div class="stat-label">Focus today</div></div><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${sessions.length}</div><div class="stat-label">Total sessions</div></div></div>`;
};

const viewLib = () => {
  const so=subjects.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('');
  const sf=subjects.map(s=>`<option value="${s.id}" ${nFilter.subjectId===s.id?'selected':''}>${esc(s.name)}</option>`).join('');
  const v=visNotes();
  return `<div class="panel"><div class="panel-head"><h2>Add note</h2></div><form class="form-row" data-form="note" style="flex-direction:column;align-items:stretch"><div class="form-row"><div class="field"><label>Title</label><input class="input" name="title" placeholder="e.g. Newton's First Law" required/></div><div class="field"><label>Tag</label><input class="input" name="tag" placeholder="physics, math..."/></div><div class="field"><label>Subject</label><select class="select" name="subjectId"><option value="">No subject</option>${so}</select></div></div><div class="field"><label>Link</label><input class="input" name="url" placeholder="https://..."/></div><div class="field"><label>Content</label><textarea class="input" name="content" rows="3" placeholder="Write your note..."></textarea></div><button class="btn btn-primary" type="submit" style="align-self:flex-start">Add note</button></form></div><div class="panel"><div class="panel-head"><h2>Library (${v.length}/${notes.length})</h2></div><div class="filter-bar"><select class="select" id="noteSubjectFilter"><option value="">All subjects</option>${sf}</select><select class="select" id="noteSortSelect"><option value="pinned" ${nFilter.sort==='pinned'?'selected':''}>Pinned first</option><option value="newest" ${nFilter.sort==='newest'?'selected':''}>Newest</option><option value="oldest" ${nFilter.sort==='oldest'?'selected':''}>Oldest</option></select></div>${v.length?`<div class="note-grid">${v.map(noteCard).join('')}</div>`:`<div class="empty">No notes found.</div>`}</div>`;
};

const viewInsights = () => {
  const cells = [];
  const td = new Date();
  const start = new Date(td); start.setDate(start.getDate()-364);
  const map = {};
  sessions.forEach(s=>{ const k=(s.date||'').slice(0,10); map[k]=(map[k]||0)+(+s.minutes||0); });
  for(let i=0;i<365;i++){ const d=new Date(start); d.setDate(start.getDate()+i); const k=ymd(d), m=map[k]||0; const lv=m===0?0:m<30?1:m<60?2:m<120?3:m<240?4:5; cells.push({key:k, min:m, lvl:lv}); }

  const hours = Array(24).fill(0);
  sessions.forEach(s=>{ try{ hours[new Date(s.date).getHours()] += (+s.minutes||0); } catch(e){} });
  const maxH = Math.max(...hours,1);
  const peakH = hours.indexOf(Math.max(...hours));

  const strengths = subjects.map(s=>{
    const list = sessions.filter(x=>x.subjectId===s.id);
    const totalMin = list.reduce((a,x)=>a+(+x.minutes||0),0);
    const recentCut = Date.now()-7*86400000;
    const recent = list.filter(x=>new Date(x.date).getTime()>recentCut).length;
    const score = Math.min(100, Math.round(totalMin*0.5 + list.length*2 + recent*5));
    let lbl='weak', txt='Weak';
    if(score>=85){ lbl='master'; txt='Master'; }
    else if(score>=60){ lbl='strong'; txt='Strong'; }
    else if(score>=30){ lbl='medium'; txt='Medium'; }
    return {sub:s, score, lbl, txt, totalMin, count:list.length, recent};
  }).sort((a,b)=>b.score-a.score);

  const totalSessions = sessions.length;
  const totalMinutes = sessions.reduce((a,s)=>a+(+s.minutes||0),0);

  return `<div class="stats-grid"><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${totalSessions}</div><div class="stat-label">Total sessions</div></div><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${totalMinutes}m</div><div class="stat-label">Total minutes</div></div><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${streak()}</div><div class="stat-label">Current streak</div></div><div class="stat-card"><div class="stat-icon">◈</div><div class="stat-value">${peakH>=0 && hours[peakH]>0 ? `${peakH}:00` : '—'}</div><div class="stat-label">Peak hour</div></div></div><div class="panel"><div class="panel-head"><h2>Year heatmap</h2><span style="font-size:11px;color:var(--muted)">Last 365 days</span></div><div class="heatmap-wrap"><div class="heatmap">${cells.map(c=>`<div class="heatmap-day l${c.lvl}" title="${c.key}: ${c.min}m"></div>`).join('')}</div></div><div class="heatmap-legend"><span>Less</span><span class="box" style="background:var(--border)"></span><span class="box l1" style="background:#3B1414"></span><span class="box l2" style="background:#6B1A1A"></span><span class="box l3" style="background:#A02A2A"></span><span class="box l4" style="background:#C94A4A"></span><span class="box l5" style="background:#E57070"></span><span>More</span></div></div><div class="panel"><div class="panel-head"><h2>Best time to focus</h2><span style="font-size:11px;color:var(--muted)">Minutes by hour</span></div><div class="time-chart">${hours.map((m,i)=>{ const h=m?Math.max(2,Math.round((m/maxH)*100)):0; const peak=i===peakH&&m>0; return `<div class="time-col ${peak?'peak':''}"><div class="time-bar" style="height:${h}%"></div>${i%3===0?`<div class="time-lbl">${i}</div>`:'<div class="time-lbl">·</div>'}</div>`; }).join('')}</div></div><div class="panel"><div class="panel-head"><h2>Subject strength</h2></div>${strengths.length?`<div class="strength-grid">${strengths.map(st=>`<div class="strength-card"><div class="strength-head"><div class="strength-name" style="color:${st.sub.color};border-left:3px solid ${st.sub.color};padding-left:8px">${esc(st.sub.name)}</div><div class="strength-score">${st.score}</div></div><div class="strength-bar"><div class="strength-fill ${st.lbl}" style="width:${st.score}%"></div></div><div class="strength-label">${st.txt}</div><div class="strength-meta">${st.totalMin}m · ${st.count} sessions · ${st.recent} this week</div></div>`).join('')}</div>`:`<div class="empty">Add subjects to see strength scores.</div>`}</div><div class="panel"><div class="panel-head"><h2>Export</h2></div><button class="btn btn-primary" data-action="export-pdf">⬇ Export report as PDF</button></div>`;
};

const viewReview = () => {
  const cards = allCards();
  const due = dueCards();
  const cur = due[reviewIdx];
  if(!cur){
    return `<div class="panel"><div class="panel-head"><h2>Review</h2></div><div class="fc-stats"><span><b>${cards.length}</b> total cards</span><span><b>${due.length}</b> due now</span></div><div class="fc-empty">${cards.length?'🎉 All caught up!':'No flashcards yet. Convert notes to flashcards from Library.'}</div><div style="text-align:center;margin-top:14px"><button class="btn btn-primary" data-action="go-view" data-view="center">Go to Library</button></div></div>${renderCardsMgr()}`;
  }
  return `<div class="panel"><div class="panel-head"><h2>Review</h2><span style="font-size:11px;color:var(--muted)">${due.length} due</span></div><div class="fc-stats"><span>Card <b>${reviewIdx+1}</b> / <b>${due.length}</b></span><span>Level <b>${cur.srsLevel||0}</b></span><span><b>${cards.length}</b> total</span></div><div class="flashcard ${reviewFlip?'flipped':''}" data-action="flip-card"><div class="flashcard-inner"><div class="flashcard-face front"><div class="label">Question</div><div class="text">${esc(cur.title)}</div></div><div class="flashcard-face back"><div class="label">Answer</div><div class="text">${esc(cur.content||'(no answer)')}</div></div></div></div>${reviewFlip?`<div class="flashcard-controls"><button class="flashcard-btn forgot" data-action="rate-card" data-rate="0">Forgot</button><button class="flashcard-btn hard" data-action="rate-card" data-rate="1">Hard</button><button class="flashcard-btn easy" data-action="rate-card" data-rate="2">Easy</button></div>`:`<div style="text-align:center;margin-top:16px;color:var(--muted);font-size:13px">Click card to reveal answer</div>`}</div>${renderCardsMgr()}`;
};

const renderCardsMgr = () => {
  const cards = allCards();
  return `<div class="panel"><div class="panel-head"><h2>All cards (${cards.length})</h2></div>${cards.length?`<ul class="task-list">${cards.map(c=>`<li class="task-item"><div class="task-body"><div class="task-title">${esc(c.title)}</div><div class="task-meta"><span class="badge">Lvl ${c.srsLevel||0}</span>${c.srsDue?`<span class="badge">Due ${fmtD(c.srsDue)}</span>`:''}</div></div><button class="btn-icon" data-action="delete-note" data-id="${c.id}">🗑️</button></li>`).join('')}</ul>`:`<div class="empty">No flashcards yet.</div>`}</div>`;
};

const viewSettings = () => {
  const theme=getTheme();
  return `<div class="panel"><div class="panel-head"><h2>Account</h2></div><div class="settings-form"><div class="field"><label>Display name</label><div style="display:flex;gap:8px"><input class="input" id="displayNameInput" value="${esc(user.displayName||'')}" placeholder="Your name"/><button class="btn btn-primary" id="saveNameBtn">Save</button></div></div><div class="field"><label>Email</label><div style="font-size:13px;color:var(--muted)">${esc(user.email||'')}</div></div></div></div><div class="panel"><div class="panel-head"><h2>Password</h2></div><div class="settings-form"><button class="btn" id="resetPwBtn">Send password reset email</button><div class="field"><label>Change password</label><input class="input" id="currentPwInput" type="password" placeholder="Current password"/><input class="input" id="newPwInput" type="password" placeholder="New password (min 6 chars)"/><button class="btn btn-primary" id="changePwBtn">Change password</button></div></div></div><div class="panel"><div class="panel-head"><h2>Appearance</h2></div><div style="display:flex;gap:10px"><button class="btn ${theme==='dark'?'btn-primary':''}" data-action="set-theme" data-theme="dark">🌙 Dark</button><button class="btn ${theme==='light'?'btn-primary':''}" data-action="set-theme" data-theme="light">☀ Light</button></div></div><div class="panel"><div class="panel-head"><h2>Keyboard shortcuts</h2></div><div style="font-size:13px;color:var(--muted);line-height:2"><div><b style="color:var(--text)">Space</b> — Start / Pause timer</div><div><b style="color:var(--text)">1 / 2 / 3</b> — Focus / Short / Long</div><div><b style="color:var(--text)">D</b> — Deep Focus</div><div><b style="color:var(--text)">Esc</b> — Exit fullscreen / close modal</div></div></div><div class="panel"><div class="panel-head"><h2>Data</h2></div><div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn" data-action="export">⬇ Export JSON</button><button class="btn" data-action="import">⬆ Import JSON</button><button class="btn btn-primary" data-action="export-pdf">⬇ Export PDF Report</button></div></div><div class="panel" style="border-color:rgba(239,68,68,.3)"><div class="panel-head"><h2 style="color:#fca5a5">Danger zone</h2></div><button class="btn" id="deleteAccountBtn" style="border-color:rgba(239,68,68,.5);color:#fca5a5">Delete account & all data</button></div>`;
};

/* ============ 19. MODALS ============ */
const openTaskModal = id => {
  const t=tasks.find(x=>x.id===id); if(!t) return;
  subtasks=(t.subtasks||[]).map(s=>({...s}));
  const so=subjects.map(s=>`<option value="${s.id}" ${s.id===t.subjectId?'selected':''}>${esc(s.name)}</option>`).join('');
  const rec=t.recurrence||'none';
  $('modalCard').innerHTML=`<div class="modal-head"><h2>Edit task</h2><button class="btn-icon" data-action="close-modal">✕</button></div><form id="editTaskForm" class="settings-form" data-task-id="${t.id}"><div class="field"><label>Title</label><input class="input" name="title" value="${esc(t.title)}" required/></div><div class="field"><label>Description</label><textarea class="input" name="description" rows="2">${esc(t.description||'')}</textarea></div><div class="form-row"><div class="field"><label>Priority</label><select class="select" name="priority"><option value="low" ${t.priority==='low'?'selected':''}>Low</option><option value="med" ${t.priority==='med'||!t.priority?'selected':''}>Medium</option><option value="high" ${t.priority==='high'?'selected':''}>High</option></select></div><div class="field"><label>Subject</label><select class="select" name="subjectId"><option value="">No subject</option>${so}</select></div><div class="field"><label>Due date</label><input class="input" type="text" name="due" value="${esc(t.due||'')}" placeholder="Pick a date..." lang="en" dir="ltr" data-datepicker/></div><div class="field"><label>Recurrence</label><select class="select" name="recurrence"><option value="none" ${rec==='none'?'selected':''}>None</option><option value="daily" ${rec==='daily'?'selected':''}>Daily</option><option value="weekly" ${rec==='weekly'?'selected':''}>Weekly</option><option value="monthly" ${rec==='monthly'?'selected':''}>Monthly</option></select></div></div><div class="field"><label>Subtasks</label><div id="subtasksList" class="subtasks-list"></div><div class="subtask-add"><input class="input" id="newSubtaskInput" placeholder="Add a step..."/><button class="btn" type="button" id="addSubtaskBtn">Add</button></div></div><div class="modal-actions"><button type="button" class="btn" data-action="close-modal">Cancel</button><button type="submit" class="btn btn-primary">Save changes</button></div></form>`;
  renderSubs(); $('modal').hidden=false;
};

const renderSubs = () => {
  const c=$('subtasksList'); if(!c) return;
  c.innerHTML = subtasks.length ? subtasks.map((st,i)=>`<div class="subtask-item"><button type="button" class="subtask-check ${st.done?'done':''}" data-subtask-toggle="${i}">${st.done?'✓':''}</button><span class="subtask-text ${st.done?'done':''}">${esc(st.text)}</span><button type="button" class="btn-icon" data-subtask-del="${i}">✕</button></div>`).join('') : `<div class="empty" style="padding:8px;font-size:12px">No subtasks yet</div>`;
};

const openNoteModal = id => {
  const n=notes.find(x=>x.id===id); if(!n) return;
  const so=subjects.map(s=>`<option value="${s.id}" ${s.id===n.subjectId?'selected':''}>${esc(s.name)}</option>`).join('');
  $('modalCard').innerHTML=`<div class="modal-head"><h2>Edit note</h2><button class="btn-icon" data-action="close-modal">✕</button></div><form id="editNoteForm" class="settings-form" data-note-id="${n.id}"><div class="field"><label>Title</label><input class="input" name="title" value="${esc(n.title)}" required/></div><div class="form-row"><div class="field"><label>Tag</label><input class="input" name="tag" value="${esc(n.tag||'')}"/></div><div class="field"><label>Subject</label><select class="select" name="subjectId"><option value="">No subject</option>${so}</select></div></div><div class="field"><label>Link</label><input class="input" name="url" value="${esc(n.url||'')}"/></div><div class="field"><label>Content</label><textarea class="input" name="content" rows="4">${esc(n.content||'')}</textarea></div><label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer"><input type="checkbox" name="pinned" ${n.pinned?'checked':''}/> Pin to top</label><div class="modal-actions"><button type="button" class="btn" data-action="close-modal">Cancel</button><button type="submit" class="btn btn-primary">Save changes</button></div></form>`;
  $('modal').hidden=false;
};

const openSubModal = id => {
  const s=subjects.find(x=>x.id===id); if(!s) return;
  $('modalCard').innerHTML=`<div class="modal-head"><h2>Edit subject</h2><button class="btn-icon" data-action="close-modal">✕</button></div><form id="editSubjectForm" class="settings-form" data-subject-id="${s.id}"><div class="field"><label>Name</label><input class="input" name="name" value="${esc(s.name)}" required/></div><div class="form-row"><div class="field"><label>Target (min)</label><input class="input" type="text" inputmode="numeric" dir="ltr" name="targetMinutes" value="${s.targetMinutes||''}"/></div><div class="field" style="flex:0 0 auto"><label>Color</label><input class="color-input" type="color" name="color" value="${s.color||'#C94A4A'}"/></div></div><div class="modal-actions"><button type="button" class="btn" data-action="close-modal">Cancel</button><button type="submit" class="btn btn-primary">Save</button></div></form>`;
  $('modal').hidden=false;
};

const openSessModal = id => {
  const s=sessions.find(x=>x.id===id); if(!s) return;
  const so=subjects.map(sub=>`<option value="${sub.id}" ${sub.id===s.subjectId?'selected':''}>${esc(sub.name)}</option>`).join('');
  $('modalCard').innerHTML=`<div class="modal-head"><h2>Edit session</h2><button class="btn-icon" data-action="close-modal">✕</button></div><form id="editSessionForm" class="settings-form" data-session-id="${s.id}"><div class="field"><label>Subject</label><select class="select" name="subjectId"><option value="">No subject</option>${so}</select></div><div class="field"><label>Minutes</label><input class="input" type="text" inputmode="numeric" dir="ltr" name="minutes" value="${s.minutes}" required/></div><div class="modal-actions"><button type="button" class="btn" data-action="close-modal">Cancel</button><button type="submit" class="btn btn-primary">Save</button></div></form>`;
  $('modal').hidden=false;
};

/* ============ 20. PLAN HANDLERS ============ */
const planGen = () => {
  const ta=$('planText'); if(ta) planText=ta.value;
  const items = parsePlan(planText);
  if(!items.length){ toast('Write at least one item'); return; }
  plan = buildPlan(items, settings);
  render();
  toast(`Plan: ${plan.filter(s=>s.type==='focus').length} focus sessions`);
};
const planApply = async () => {
  if(!plan.length || !user) return;
  const items = parsePlan(planText);
  toast(`Creating ${items.length} task(s)...`);
  try {
    for(const it of items){
      const sub = subjects.find(s => s.name.toLowerCase() === it.title.toLowerCase());
      await addDoc(collection(db,'users',user.uid,'tasks'), {title:it.title, description:it.minutes?`${it.minutes} min`:'', priority:'med', subjectId:sub?sub.id:null, due:today(), done:false, subtasks:[], recurrence:'none', xpAwarded:false, createdAt:new Date().toISOString()});
    }
    toast(`✓ Created ${items.length} task(s)`);
    plan=[]; planText=''; render();
  } catch(err){ alert('Error: '+err.message); }
};
const planClear = () => { planText=''; plan=[]; render(); };

/* ============ 21. EVENTS ============ */
const contentEl = $('content');
contentEl.addEventListener('click', async e => {
  const el = e.target.closest('[data-action]');
  if(el){
    const a=el.dataset.action, id=el.dataset.id;
    const actions = {
      'toggle-task':()=>toggleTask(id), 'edit-task':()=>openTaskModal(id), 'delete-task':()=>deleteTask(id),
      'edit-note':()=>openNoteModal(id), 'delete-note':()=>deleteNote(id),
      'edit-subject':()=>openSubModal(id), 'delete-subject':()=>deleteSubject(id),
      'edit-session':()=>openSessModal(id), 'delete-session':()=>deleteSession(id),
      'go-view':()=>go(el.dataset.view), 'timer-toggle':toggleT, 'timer-reset':resetT,
      'timer-skip':skipT, 'timer-mode':()=>setMode(el.dataset.mode), 'timer-stop':stopCycle,
      'timer-deep':openDeep, 'set-theme':()=>{ setTheme(el.dataset.theme); render(); },
      'export':exportData, 'import':()=>$('importFile').click(),
      'plan-generate':planGen, 'plan-apply':planApply, 'plan-clear':planClear,
      'export-pdf':()=>window.print(),
      'flip-card':()=>{ reviewFlip=!reviewFlip; render(); },
      'rate-card':()=>rateCard(Number(el.dataset.rate)),
      'toggle-card':()=>toggleCard(id)
    };
    if(actions[a]) return actions[a]();
    return;
  }
  const t = e.target;
  if(t.id==='saveNameBtn'){ try { const name=$('displayNameInput').value.trim(); await updateProfile(user,{displayName:name}); $('userEmail').textContent=name||user.email; toast('Name saved ✓'); } catch(err){ alert(err.message); } }
  else if(t.id==='resetPwBtn'){ try { await sendPasswordResetEmail(auth,user.email); toast('Reset link sent'); } catch(err){ alert(err.message); } }
  else if(t.id==='changePwBtn'){
    const cur=$('currentPwInput').value, np=$('newPwInput').value;
    if(!cur||np.length<6){ alert('Fill both, 6+ chars'); return; }
    try { await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email,cur)); await updatePassword(user,np); toast('Password changed ✓'); $('currentPwInput').value=''; $('newPwInput').value=''; } catch(err){ alert(err.message); }
  }
  else if(t.id==='deleteAccountBtn'){
    if(!confirm('Delete account and ALL data?')) return;
    const pwd=prompt('Enter password:'); if(!pwd) return;
    try { await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email,pwd)); } catch{ alert('Wrong password'); return; }
    try {
      for(const col of ['tasks','subjects','sessions','notes']){ const snap=await getDocs(collection(db,'users',user.uid,col)); const b=writeBatch(db); snap.docs.forEach(d=>b.delete(d.ref)); await b.commit(); }
      await deleteDoc(doc(db,'users',user.uid,'settings','timer')).catch(()=>{});
      await deleteDoc(doc(db,'users',user.uid,'settings','gamification')).catch(()=>{});
      await deleteUser(user); window.location.href='login.html';
    } catch(err){ alert(err.message); }
  }
});

contentEl.addEventListener('change', e => {
  const id = e.target.id;
  if(id==='timerSubject'){ T.subId=e.target.value||''; recalcT(); render(); }
  if(id==='taskPriorityFilter'){ tFilter.priority=e.target.value; render(); }
  if(id==='taskSubjectFilter'){ tFilter.subjectId=e.target.value; render(); }
  if(id==='noteSubjectFilter'){ nFilter.subjectId=e.target.value; render(); }
  if(id==='noteSortSelect'){ nFilter.sort=e.target.value; render(); }
  if(id==='sessSubjectFilter'){ sFilter.subjectId=e.target.value; render(); }
  if(id==='sessDateFilter'){ sFilter.date=e.target.value; render(); }
});

contentEl.addEventListener('input', e => {
  if(e.target.matches('input[inputmode="numeric"]')){ const c=nd(e.target.value); if(c!==e.target.value) e.target.value=c; }
  if(e.target.id==='taskSearch'){ tFilter.search=e.target.value; render(); }
  if(e.target.id==='planText') planText = e.target.value;
});

contentEl.addEventListener('submit', async e => {
  e.preventDefault();
  const f=e.target, t=f.dataset.form, fd=new FormData(f); if(!user) return;
  const submitMap = {
    task: async () => { const ti=(fd.get('title')||'').toString().trim(); if(!ti) return; await addDoc(collection(db,'users',user.uid,'tasks'), {title:ti, description:'', priority:fd.get('priority')||'med', subjectId:fd.get('subjectId')||null, due:fd.get('due')||null, done:false, subtasks:[], recurrence:'none', xpAwarded:false, createdAt:new Date().toISOString()}); f.reset(); },
    subject: async () => { const n=(fd.get('name')||'').toString().trim(); if(!n) return; const tm=parseInt(nd(fd.get('targetMinutes')),10)||0; await addDoc(collection(db,'users',user.uid,'subjects'), {name:n, color:fd.get('color')||'#C94A4A', targetMinutes:tm>0?tm:null, createdAt:new Date().toISOString()}); f.reset(); f.querySelector('input[name="color"]').value='#C94A4A'; },
    session: async () => { const sid=fd.get('subjectId'), m=parseInt(nd(fd.get('minutes')),10); if(!sid||!m||m<=0) return; await addDoc(collection(db,'users',user.uid,'sessions'), {subjectId:sid, minutes:m, date:new Date().toISOString()}); await addXP(XP.manual, 'Session logged'); f.reset(); f.querySelector('input[name="minutes"]').value=String(focusMin()); },
    'timer-settings': async () => { const short=Math.min(60,Math.max(1,parseInt(nd(fd.get('short')),10)||5)); const long=Math.min(90,Math.max(1,parseInt(nd(fd.get('long')),10)||15)); const sessions=Math.min(12,Math.max(1,parseInt(nd(fd.get('sessions')),10)||4)); const dailyGoal=Math.min(50,Math.max(1,parseInt(nd(fd.get('dailyGoal')),10)||3)); const autoStart=fd.get('autoStart')==='on'; const ns={focus:settings.focus||25, short, long, sessions, dailyGoal, autoStart}; await setDoc(doc(db,'users',user.uid,'settings','timer'), ns); settings=ns; recalcT(); render(); },
    note: async () => { const ti=(fd.get('title')||'').toString().trim(); if(!ti) return; await addDoc(collection(db,'users',user.uid,'notes'), {title:ti, content:(fd.get('content')||'').toString().trim(), tag:(fd.get('tag')||'').toString().trim(), url:(fd.get('url')||'').toString().trim(), subjectId:fd.get('subjectId')||null, pinned:false, createdAt:new Date().toISOString()}); await addXP(XP.note, 'Note added'); f.reset(); }
  };
  if(submitMap[t]){ try { await submitMap[t](); } catch(err){ alert('Error: '+err.message); } }
});

/* ============ 22. MODAL EVENTS ============ */
$('modalCard').addEventListener('click', e => {
  const t = e.target;
  if(t.id==='addSubtaskBtn'){ const inp=$('newSubtaskInput'), txt=inp.value.trim(); if(!txt) return; subtasks.push({id:Math.random().toString(36).slice(2,8), text:txt, done:false}); inp.value=''; renderSubs(); return; }
  const ti=t.dataset.subtaskToggle;
  if(ti!==undefined){ subtasks[+ti].done=!subtasks[+ti].done; renderSubs(); return; }
  const di=t.dataset.subtaskDel;
  if(di!==undefined){ subtasks.splice(+di,1); renderSubs(); return; }
  if(t.closest('[data-action="close-modal"]')) $('modal').hidden=true;
});

$('modalCard').addEventListener('submit', async e => {
  e.preventDefault(); if(!user) return;
  const id=e.target.id, fd=new FormData(e.target);
  const idMap = {
    editTaskForm: async () => { const taskId=e.target.dataset.taskId, title=(fd.get('title')||'').toString().trim(); if(!title) return; await updateDoc(doc(db,'users',user.uid,'tasks',taskId), {title, description:(fd.get('description')||'').toString().trim(), priority:fd.get('priority')||'med', subjectId:fd.get('subjectId')||null, due:fd.get('due')||null, subtasks, recurrence:fd.get('recurrence')||'none'}); },
    editNoteForm: async () => { const noteId=e.target.dataset.noteId, title=(fd.get('title')||'').toString().trim(); if(!title) return; await updateDoc(doc(db,'users',user.uid,'notes',noteId), {title, content:(fd.get('content')||'').toString().trim(), tag:(fd.get('tag')||'').toString().trim(), url:(fd.get('url')||'').toString().trim(), subjectId:fd.get('subjectId')||null, pinned:fd.get('pinned')==='on'}); },
    editSubjectForm: async () => { const sid=e.target.dataset.subjectId, name=(fd.get('name')||'').toString().trim(); if(!name) return; const tm=parseInt(nd(fd.get('targetMinutes')),10)||0; await updateDoc(doc(db,'users',user.uid,'subjects',sid), {name, color:fd.get('color')||'#C94A4A', targetMinutes:tm>0?tm:null}); },
    editSessionForm: async () => { const sid=e.target.dataset.sessionId, m=parseInt(nd(fd.get('minutes')),10); if(!m||m<=0) return; await updateDoc(doc(db,'users',user.uid,'sessions',sid), {subjectId:fd.get('subjectId')||null, minutes:m}); }
  };
  if(idMap[id]){ try { await idMap[id](); $('modal').hidden=true; } catch(err){ alert('Error: '+err.message); } }
});

/* ============ 23. GLOBAL EVENTS ============ */
document.addEventListener('click', e => { if(e.target.closest('[data-action="close-modal"]')) $('modal').hidden=true; });
document.addEventListener('keydown', e => {
  const tag=(document.activeElement?.tagName||'').toLowerCase();
  if(tag==='input'||tag==='textarea'||tag==='select') return;
  const df=$('deepFocus'), inDF=df&&!df.hidden;
  if(e.key==='Escape'){ if(inDF){ closeDeep(); return; } if(!$('modal').hidden){ $('modal').hidden=true; } return; }
  if(view==='pomodoro' || inDF){
    if(e.key===' '){ e.preventDefault(); toggleT(); }
    else if(e.key==='1') setMode('focus');
    else if(e.key==='2') setMode('short');
    else if(e.key==='3') setMode('long');
    else if(e.key==='d'||e.key==='D') openDeep();
  }
});
document.addEventListener('fullscreenchange', () => { if(!document.fullscreenElement){ const df=$('deepFocus'); if(df&&!df.hidden) df.hidden=true; } });

/* ============ 24. ROW ACTIONS ============ */
const toggleTask = async id => {
  const t=tasks.find(x=>x.id===id); if(!t||!user) return;
  try { const was=t.done; await updateDoc(doc(db,'users',user.uid,'tasks',id), {done:!t.done}); if(!was){ if(t.recurrence && t.recurrence!=='none') await createNext(t); if(!t.xpAwarded){ await addXP(XP.task, 'Task completed'); await updateDoc(doc(db,'users',user.uid,'tasks',id), {xpAwarded:true}); } } } catch(e){}
};
const deleteTask = async id => { if(!user) return; try{ await deleteDoc(doc(db,'users',user.uid,'tasks',id)); }catch(e){} };
const deleteSubject = async id => { if(!user) return; if(!confirm('Delete this subject?')) return; try{ await deleteDoc(doc(db,'users',user.uid,'subjects',id)); }catch(e){} };
const deleteSession = async id => { if(!user) return; try{ await deleteDoc(doc(db,'users',user.uid,'sessions',id)); }catch(e){} };
const deleteNote = async id => { if(!user) return; try{ await deleteDoc(doc(db,'users',user.uid,'notes',id)); }catch(e){} };

/* ============ 25. EXPORT / IMPORT ============ */
const exportData = () => {
  if(!user) return;
  const data = {subjects, tasks, sessions, notes, settings, xp, exportedAt:new Date().toISOString()};
  const blob = new Blob([JSON.stringify(data,null,2)], {type:'application/json'});
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href=url; a.download=`gnosis-backup-${today()}.json`; a.click(); URL.revokeObjectURL(url);
};
$('exportBtn').addEventListener('click', exportData);
$('importBtn').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async e => {
  const file=e.target.files[0]; e.target.value=''; if(!file||!user) return;
  try {
    const data=JSON.parse(await file.text());
    if(!confirm('Import will ADD entries. Continue?')) return;
    const uid=user.uid, b=writeBatch(db);
    (data.subjects||[]).forEach(s=>b.set(doc(collection(db,'users',uid,'subjects')), {name:s.name||'Untitled', color:s.color||'#C94A4A', targetMinutes:s.targetMinutes||null, createdAt:s.createdAt||new Date().toISOString()}));
    (data.tasks||[]).forEach(t=>b.set(doc(collection(db,'users',uid,'tasks')), {title:t.title||'Untitled', description:t.description||'', priority:t.priority||'med', subjectId:t.subjectId||null, due:t.due||null, done:!!t.done, subtasks:Array.isArray(t.subtasks)?t.subtasks:[], recurrence:t.recurrence||'none', xpAwarded:!!t.xpAwarded, createdAt:t.createdAt||new Date().toISOString()}));
    (data.sessions||[]).forEach(s=>b.set(doc(collection(db,'users',uid,'sessions')), {subjectId:s.subjectId||null, minutes:Number(s.minutes)||0, date:s.date||new Date().toISOString()}));
    (data.notes||[]).forEach(n=>b.set(doc(collection(db,'users',uid,'notes')), {title:n.title||'Untitled', content:n.content||'', tag:n.tag||'', url:n.url||'', pinned:!!n.pinned, isCard:!!n.isCard, subjectId:n.subjectId||null, createdAt:n.createdAt||new Date().toISOString()}));
    await b.commit();
    toast('Imported ✓');
  } catch(err){ alert('Import failed: '+err.message); }
});

/* ============ 26. BOOT ============ */
render();