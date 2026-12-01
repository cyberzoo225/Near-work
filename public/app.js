import {languages} from './i18n.js';
import {policy, policyKeys, previewCopy} from './policies.js';

const $ = selector => document.querySelector(selector);
const icons = {
  pin:'<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  search:'<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
  spark:'<path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>'
};
const icon = key => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[key]+'</svg>';
document.querySelectorAll('[data-icon]').forEach(el => el.innerHTML=icon(el.dataset.icon));
let lang = localStorage.getItem('nearwork-language') || 'en';
if (!languages[lang]) lang = 'en';
let account = null;
let pro = false;
let locationQuery = '';
let keyword = '';
let page = 0;
let serial = 0;
let dialogMode = '';
let noticeTimer;
const policyLabels = Object.fromEntries(Object.entries(policy).map(([code,[labels]])=>[
  code,Object.fromEntries(policyKeys.map((key,index)=>[key,labels.split('|')[index]]))
]));
const t = key => previewCopy[lang][key] || policyLabels[lang][key] || languages[lang][key] || languages[lang].failed;
const number = value => new Intl.NumberFormat(lang).format(value);
const searchForm = $('#search');
const dialog = $('#dialog');
const body = $('#dialogBody');
const policyDialog = $('#policyDialog');

async function api(path, options) {
  const response = await fetch('/api/'+path,options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'failed');
  return result;
}
const post = (path, fields) => api(path,{method:'POST',...fields});
function toast(key) {
  clearTimeout(noticeTimer);
  const notice = $('#notice');
  notice.textContent = t(key);
  notice.hidden = false;
  noticeTimer = setTimeout(()=>notice.hidden=true,4500);
}
function updateAccount() {
  $('#session').textContent = t(account?'account':'signin');
  $('#checkout').textContent = t(pro?'manage':'upgrade');
}
function localize() {
  document.documentElement.lang=lang;
  document.documentElement.dir=lang==='ar'?'rtl':'ltr';
  $('#language').value=lang;
  document.querySelectorAll('[data-t]').forEach(el=>el.textContent=t(el.dataset.t));
  document.querySelectorAll('[data-ph]').forEach(el=>{
    el.placeholder=t(el.dataset.ph);
    el.setAttribute('aria-label',t(el.dataset.ph));
  });
  const closeLabel=({en:'Close',ar:'إغلاق',de:'Schließen',it:'Chiudi',cs:'Zavřít'})[lang];
  $('#close').setAttribute('aria-label',closeLabel);
  $('#closePolicy').setAttribute('aria-label',closeLabel);
  $('#aboutCopy').textContent=policy[lang][1];
  updateAccount();
}
function node(tag, text, className) {
  const el=document.createElement(tag);
  if (text) el.textContent=text;
  if (className) el.className=className;
  return el;
}
function state(key, glyph) {
  const el=node('div',null,'state');
  if (glyph) {
    const graphic=node('i');
    graphic.innerHTML=icon(glyph);
    el.append(graphic);
  }
  el.append(node('p',t(key)));
  return el;
}
function candidateCard(candidate) {
  const card=node('article',null,'candidate');
  card.append(node('strong',candidate.name||candidate.job_title||t('candidate')),node('p',candidate.location),node('p',t('skills')+' · '+candidate.skills));
  if (!candidate.id) return card;
  if (candidate.job_title) card.append(node('p',candidate.job_title));
  card.append(node('p',candidate.details));
  const links=node('div',null,'hero-actions');
  const cv=node('a',t('download'));
  cv.href='/api/cv/'+encodeURIComponent(candidate.id);
  const email=node('a',t('contact'));
  email.href='mailto:'+encodeURIComponent(candidate.email).replace('%40','@');
  links.append(cv,email);
  if (candidate.phone) {
    const phone=node('a',candidate.phone);
    phone.dir='ltr';
    phone.href='tel:'+candidate.phone;
    links.append(phone);
  }
  card.append(links);
  return card;
}
async function refreshAreas() {
  try {
    const {areas} = await api('areas');
    $('#areas').replaceChildren(...areas.map(area=>{
      const option=node('option');
      option.value=area;
      return option;
    }));
  } catch {}
}
async function search() {
  const current=++serial;
  const output=$('#resultsBody');
  $('#resultLocation').textContent=locationQuery||t('all');
  $('#count').textContent=t('loading');
  output.replaceChildren();
  try {
    const query = new URLSearchParams({location:locationQuery,keyword,page,[pro?'details':'preview']:'1'});
    const {count,visible,candidates}=await api('search?'+query);
    if (current!==serial) return;
    $('#count').textContent=number(count)+' · '+t('candidates');
    if (!count) {
      output.append(state('empty','search'));
      return;
    }
    output.append(...candidates.map(candidateCard));
    if (!pro) output.append(state('locked','lock'));
    if (visible>20) {
      const pagination=node('div',null,'state');
      const previous=node('button','‹','outline');
      const next=node('button','›','outline');
      previous.setAttribute('aria-label',({en:'Previous page',ar:'الصفحة السابقة',de:'Vorherige Seite',it:'Pagina precedente',cs:'Předchozí stránka'})[lang]);
      next.setAttribute('aria-label',({en:'Next page',ar:'الصفحة التالية',de:'Nächste Seite',it:'Pagina successiva',cs:'Další stránka'})[lang]);
      previous.disabled=page===0;
      next.disabled=(page+1)*20>=visible;
      previous.onclick=()=>{page--;search();};
      next.onclick=()=>{page++;search();};
      pagination.append(previous,node('span',number(page+1)+' / '+number(Math.ceil(visible/20))),next);
      output.append(pagination);
    }
  } catch (error) {
    if (current!==serial) return;
    if (error.message==='denied') {
      pro=false;
      updateAccount();
      page=0;
      search();
      return;
    }
    $('#count').textContent='—';
    output.replaceChildren(state(error.message));
  }
}
function field(form, name, label, options={}) {
  const wrapper=node('label',t(label));
  const input=node(options.multiline?'textarea':'input');
  input.name=name;
  if (!options.multiline) input.type=options.type||'text';
  input.required=options.required!==false;
  if (options.max) input.maxLength=options.max;
  if (options.min) input.minLength=options.min;
  if (options.accept) input.accept=options.accept;
  if (options.placeholder) input.placeholder=t(options.placeholder);
  if (options.autocomplete) input.autocomplete=options.autocomplete;
  wrapper.append(input);
  form.append(wrapper);
  return input;
}
function policyButton(key) {
  const button=node('button',t(key),'text-button');
  button.type='button';
  button.onclick=()=>openPolicy(key);
  return button;
}
function openPolicy(key) {
  $('#policyTitle').textContent=t(key);
  const sections=key==='terms'?policy[lang].slice(2,4):policy[lang].slice(4);
  $('#policyBody').replaceChildren(...sections.map(paragraph=>node('p',paragraph)));
  if (key==='privacy') $('#policyBody').append(node('p',t('previewConsent')));
  if (!policyDialog.open) policyDialog.showModal();
}
function checkbox(form, name, label, required=true) {
  const consent=node('label',null,'consent');
  const check=node('input');
  check.type='checkbox';
  check.name=name;
  check.required=required;
  consent.append(check,node('span',t(label)));
  form.append(consent);
  return check;
}
function open(mode) {
  if (account && ['join','candidate','employer','signin'].includes(mode)) mode='account';
  dialogMode=mode;
  $('#dialogTitle').textContent=t(mode);
  body.replaceChildren();
  const form=node('form',null,'stack');
  body.append(form);
  if (mode==='join') {
    for (const role of ['candidate','employer']) {
      const option=node('button',t(role),role==='candidate'?'primary':'outline');
      option.type='button';
      option.onclick=()=>open(role);
      form.append(option);
    }
  } else if (mode==='account') {
    form.append(node('strong',account.name),node('p',t(account.role)+(account.company?' · '+account.company:'')));
    if (pro) form.append(node('p',t('active')));
    if (account.role==='candidate') {
      const job=field(form,'jobTitle','jobTitle',{max:100,required:false});
      job.value=account.jobTitle||'';
      const skills=field(form,'skills','skills',{max:350});
      skills.value=account.skills||'';
      const enabled=checkbox(form,'preview','previewConsent',false);
      enabled.checked=account.publicPreview;
      const save=node('button',t('savePreview'),'primary');
      form.append(save);
      form.onsubmit=async event=>{
        event.preventDefault();
        save.disabled=true;
        try {
          await post('preview',{headers:{'Content-Type':'application/json'},body:JSON.stringify({
            jobTitle:job.value,skills:skills.value,enabled:enabled.checked
          })});
          await loadAccount();
          dialog.close();
          toast('previewSaved');
        } catch (error) { toast(error.message); }
        finally { save.disabled=false; }
      };
    }
    const logout=node('button',t('signout'),'outline');
    logout.type='button';
    logout.onclick=async()=>{
      try {
        await post('logout');
        account=null;
        pro=false;
        dialog.close();
        updateAccount();
        search();
      } catch (err) { toast(err.message); }
    };
    form.append(logout);
  } else {
    const signingIn=mode==='signin';
    if (!signingIn) field(form,'name','name',{max:120,autocomplete:'name'});
    if (mode==='employer') field(form,'company','company',{max:140,autocomplete:'organization'});
    field(form,'email','email',{type:'email',max:254,autocomplete:'email'});
    const password=field(form,'password','password',{type:'password',max:128,min:signingIn?0:12,autocomplete:signingIn?'current-password':'new-password'});
    if (!signingIn) {
      password.title=t('help');
      const phone=field(form,'phone','phone',{type:'tel',max:48,autocomplete:'tel'});
      phone.dir='ltr';
      field(form,'location','locationph',{max:120,placeholder:'locationph'}).setAttribute('list','areas');
    }
    if (mode==='employer') field(form,'website','website',{type:'url',max:250,required:false});
    if (mode==='candidate') {
      field(form,'jobTitle','jobTitle',{max:100,required:false});
      field(form,'skills','skills',{max:350});
      field(form,'details','details',{max:2000,multiline:true});
      field(form,'cv','cv',{type:'file',accept:'.pdf,application/pdf'});
      checkbox(form,'consent','consent');
      checkbox(form,'preview','previewConsent',false);
    }
    if (!signingIn) {
      const links=node('div',null,'policy-links');
      links.append(policyButton('terms'),policyButton('privacy'));
      form.append(links);
      checkbox(form,'terms','termsConsent');
    }
    const error=node('p',null,'error');
    error.setAttribute('role','alert');
    const submit=node('button',t(signingIn?'signin':'register'),'primary');
    form.append(error,submit);
    form.onsubmit=async event=>{
      event.preventDefault();
      error.textContent='';
      submit.disabled=true;
      try {
        const data=new FormData(form);
        if (signingIn) {
          await post('login',{headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(data))});
        } else {
          if (data.get('cv')?.size>5*1024*1024) throw new Error('file');
          data.set('role',mode);
          await post('register',{body:data});
        }
        await loadAccount();
        dialog.close();
        toast(signingIn?'signedin':'saved');
        refreshAreas();
      } catch (err) {
        error.textContent=t(err.message);
      } finally { submit.disabled=false; }
    };
  }
  if (!dialog.open) dialog.showModal();
}
async function loadAccount() {
  ({account,pro}=await api('me'));
  updateAccount();
  await search();
}
$('#language').onchange=event=>{
  lang=event.target.value;
  localStorage.setItem('nearwork-language',lang);
  localize();
  if (dialog.open) open(dialogMode);
  search();
};
document.querySelectorAll('[data-open]').forEach(el=>el.onclick=()=>open(el.dataset.open));
$('#session').onclick=()=>open(account?'account':'signin');
$('#close').onclick=()=>dialog.close();
$('#closePolicy').onclick=()=>policyDialog.close();
document.querySelectorAll('[data-policy]').forEach(button=>button.onclick=()=>openPolicy(button.dataset.policy));
searchForm.onsubmit=event=>{
  event.preventDefault();
  locationQuery=searchForm.elements.location.value.trim();
  keyword=searchForm.elements.keyword.value.trim();
  page=0;
  search();
};
$('#checkout').onclick=async event=>{
  if (account?.role!=='employer') {
    if (!account) open('employer');
    toast('required');
    return;
  }
  const button=event.currentTarget;
  button.disabled=true;
  try {
    const result=await post(pro?'portal':'checkout');
    window.location.assign(result.url);
  } catch (error) { toast(error.message); }
  finally {button.disabled=false;}
};

function drawMap() {
  const canvas=$('#map');
  const {width,height}=canvas.getBoundingClientRect();
  if (!width || !height) return;
  const scale=Math.min(devicePixelRatio,2);
  canvas.width=width*scale;
  canvas.height=height*scale;
  const ctx=canvas.getContext('2d');
  ctx.scale(canvas.width/550,canvas.height/370);
  ctx.fillStyle='#e5eee1';
  ctx.fillRect(0,0,550,370);
  ctx.save();
  ctx.translate(273,178);
  ctx.rotate(-.34);
  ctx.fillStyle='#d0e5d0';
  for (const [x,y,w,h] of [[-270,-230,184,115],[114,-210,170,110],[-210,60,100,150],[102,92,160,130]]) {
    ctx.beginPath();ctx.roundRect(x,y,w,h,16);ctx.fill();
  }
  for (let x=-380;x<=380;x+=39) {
    ctx.beginPath();ctx.moveTo(x,-280);ctx.bezierCurveTo(x+38,-130,x-34,110,x+45,270);
    ctx.strokeStyle='#f9fbf5';ctx.lineWidth=x%3===0?6:3;ctx.stroke();
  }
  for (let y=-290;y<=290;y+=34) {
    ctx.beginPath();ctx.moveTo(-400,y);ctx.bezierCurveTo(-180,y+27,120,y-27,400,y+23);
    ctx.strokeStyle='#f9fbf5';ctx.lineWidth=y%3===0?6:3;ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath();ctx.moveTo(430,-30);ctx.bezierCurveTo(287,68,487,135,437,205);ctx.bezierCurveTo(400,258,298,261,350,397);
  ctx.strokeStyle='#b7d9d5';ctx.lineWidth=27;ctx.stroke();
  for (const [x,y] of [[118,86],[188,227],[363,103],[459,285],[324,276],[482,84]]) {
    ctx.beginPath();ctx.arc(x,y,7,0,Math.PI*2);ctx.fillStyle='#32795c';ctx.fill();
    ctx.strokeStyle='#f0f8ed';ctx.lineWidth=2;ctx.stroke();
  }
}
new ResizeObserver(drawMap).observe($('.map'));
localize();
refreshAreas();
loadAccount().catch(()=>search());
if (new URLSearchParams(window.location.search).has('billing')) {
  history.replaceState(null,'',window.location.pathname+window.location.hash);
}

