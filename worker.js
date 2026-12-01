const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const digest = async value => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
const fail = (status, code) => { throw Object.assign(new Error(code), {status}); };
const json = (value, headers = {}) => Response.json(value, {headers:{'Cache-Control':'no-store',...headers}});
const text = (value, max) => typeof value === 'string' ? value.trim().slice(0,max) : '';
const areaKey = location => location.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
  .split(/[,،]/).map(part => part.trim().replace(/\s+/g,' ')).join(',');
const maxCv = 5 * 1024 * 1024;
const sessionSeconds = 60 * 60 * 24 * 14;
const termsVersion = '2026-11-19';
async function boundedRequest(request, max, code) {
  if (!request.body || Number(request.headers.get('Content-Length')) > max) fail(413,code);
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const {value,done}=await reader.read();
    if (done) break;
    size+=value.byteLength;
    if (size>max) {
      await reader.cancel();
      fail(413,code);
    }
    chunks.push(value);
  }
  return new Response(new Blob(chunks),{headers:{'Content-Type':request.headers.get('Content-Type') || 'application/octet-stream'}});
}
async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:encoder.encode(salt),iterations:100000},key,256));
}
function same(a,b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i=0;i<a.length;i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
const cookie = (token, age, url) => `nearwork=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${url.protocol === 'https:' ? '; Secure' : ''}`;
async function session(db, user, url) {
  const token = random();
  await db.prepare('DELETE FROM sessions WHERE expires <= ?').bind(Date.now()).run();
  await db.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(await digest(token),user.id,Date.now()+sessionSeconds*1000).run();
  return json({account:publicAccount(user)},{'Set-Cookie':cookie(token,sessionSeconds,url)});
}
function publicAccount(user) {
  if (!user) return null;
  const account={role:user.role,name:user.name,company:user.company};
  if (user.role==='candidate' && user.skills) Object.assign(account,{
    skills:user.skills,location:user.location,jobTitle:user.job_title,publicPreview:!!user.public_preview
  });
  return account;
}
async function stripe(env, path, parameters, idempotency) {
  if (!env.STRIPE_SECRET_KEY) fail(503,'unavailable');
  const headers = {Authorization:'Bearer '+env.STRIPE_SECRET_KEY};
  if (idempotency) headers['Idempotency-Key'] = idempotency;
  let response;
  try {
    response = await fetch('https://api.stripe.com/v1/' + path, {
      method:parameters?'POST':'GET', headers,
      body:parameters?new URLSearchParams(parameters):undefined, signal:AbortSignal.timeout(10000)
    });
  } catch {
    fail(503,'unavailable');
  }
  if (!response.ok) fail(503,'unavailable');
  return response.json();
}
const matchesPlan = item => item.quantity === 1 && item.price?.currency === 'usd' &&
  item.price.unit_amount === 4999 && item.price.recurring?.interval === 'month' && item.price.recurring.interval_count === 3;
async function hasPro(env, user) {
  if (user?.role !== 'employer' || !user.stripe_customer || !env.STRIPE_SECRET_KEY) return false;
  const result = await stripe(env,'subscriptions?status=active&limit=100&customer='+encodeURIComponent(user.stripe_customer));
  return result.data.some(sub => sub.metadata?.nearwork_account === user.id && sub.items?.data.length === 1 && sub.items.data.every(matchesPlan));
}
async function rateLimit(db, identity, max) {
  const now = Date.now();
  await db.prepare('DELETE FROM auth_limits WHERE expires <= ?').bind(now).run();
  const key = await digest(identity);
  const entry = await db.prepare(`INSERT INTO auth_limits VALUES (?,?,1)
    ON CONFLICT(key) DO UPDATE SET attempts = attempts + 1 RETURNING attempts`).bind(key,now+15*60*1000).first();
  if (entry.attempts > max) fail(429,'failed');
}
async function register(request, env, url) {
  const upload=await boundedRequest(request,maxCv+32768,'file');
  let form;
  try { form = await upload.formData(); } catch { fail(400,'invalid'); }
  const db = env.DB;
  const email = text(form.get('email'),254).toLowerCase();
  const password = form.get('password');
  const role = form.get('role');
  const name = text(form.get('name'),120);
  const location = text(form.get('location'),120);
  const area = areaKey(location);
  if (!['candidate','employer'].includes(role) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== 'string' || password.length < 12 || password.length > 128 || !name ||
      !/^[^,]+,[^,]+$/.test(area)) fail(400,'invalid');
  await rateLimit(db,'account:'+email,12);
  const rawPhone = text(form.get('phone'),48);
  const phone = rawPhone.normalize('NFKC')
    .replace(/[٠-٩۰-۹]/g,digit=>String(digit.charCodeAt(0)%16))
    .replace(/[\s.()-]/g,'');
  if (!/^\+?[0-9]{7,15}$/.test(phone)) fail(400,'phoneError');
  if (form.get('terms') !== 'on') fail(400,'termsError');
  const skills = text(form.get('skills'),350);
  const details = text(form.get('details'),2000);
  const company = text(form.get('company'),140);
  const website = text(form.get('website'),250);
  if (role === 'candidate' && (!skills || !details || form.get('consent') !== 'on')) fail(400,'invalid');
  if (role === 'employer' && (!company || (website && !/^https?:\/\//i.test(website)))) fail(400,'invalid');
  if (await db.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first()) fail(409,'exists');
  const id = crypto.randomUUID();
  const salt = random();
  const stored = salt + ':' + await passwordHash(password,salt);
  let cv = null;
  if (role === 'candidate') {
    const file = form.get('cv');
    if (!(file instanceof File) || file.size > maxCv ||
        new TextDecoder().decode(await file.slice(0,5).arrayBuffer()) !== '%PDF-') fail(400,'file');
    cv = id + '.pdf';
    await env.BUCKET.put(cv,await file.arrayBuffer());
  }
  try {
    await db.prepare(`INSERT INTO accounts (id,email,password,role,name,location,area,skills,details,company,website,cv,phone,accepted_terms,job_title,public_preview)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,email,stored,role,name,location,area,
        role==='candidate'?skills:null,role==='candidate'?details:null,role==='employer'?company:null,
        role==='employer'?website:null,cv,phone,termsVersion+' '+new Date().toISOString(),
        role==='candidate'?text(form.get('jobTitle'),100):null,role==='candidate'&&form.get('preview')==='on'?1:0).run();
  } catch (error) {
    if (cv) await env.BUCKET.delete(cv);
    if (await db.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first()) fail(409,'exists');
    throw error;
  }
  return session(db,{id,role,name,company},url);
}
async function route(request,env,url) {
  const path = url.pathname;
  const method = request.method;
  if (method === 'GET' && Object.hasOwn(assets,path)) {
    const type = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html';
    return new Response(assets[path],{headers:{'Content-Type':type+'; charset=utf-8'}});
  }
  if (method === 'POST' && request.headers.get('Origin') !== url.origin) fail(403,'denied');
  const db = env.DB;
  if (method === 'POST' && ['/api/register','/api/login'].includes(path)) {
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    await rateLimit(db,'network:'+ip,60);
  }
  if (method === 'POST' && path === '/api/register') return register(request,env,url);
  if (method === 'POST' && path === '/api/login') {
    let form;
    const submitted=await boundedRequest(request,4096,'invalid');
    try { form = await submitted.json(); } catch { fail(400,'invalid'); }
    const email = text(form?.email,254).toLowerCase();
    const password = form?.password;
    if (!email || typeof password !== 'string' || password.length > 128) fail(401,'bad');
    await rateLimit(db,'account:'+email,12);
    const user = await db.prepare('SELECT * FROM accounts WHERE email = ?').bind(email).first();
    const [salt,expected] = (user?.password || ('0'.repeat(64)+':'+ '0'.repeat(64))).split(':');
    if (!same(await passwordHash(password,salt),expected) || !user) fail(401,'bad');
    return session(db,user,url);
  }
  const token = request.headers.get('Cookie')?.match(/(?:^|;\s*)nearwork=([a-f0-9]{64})(?:;|$)/)?.[1];
  const tokenHash = token ? await digest(token) : null;
  const user = tokenHash ? await db.prepare(`SELECT accounts.* FROM accounts JOIN sessions ON
    sessions.account=accounts.id WHERE sessions.token=? AND sessions.expires>?`).bind(tokenHash,Date.now()).first() : null;
  if (method === 'POST' && path === '/api/logout') {
    if (tokenHash) await db.prepare('DELETE FROM sessions WHERE token=?').bind(tokenHash).run();
    return json({account:null},{'Set-Cookie':cookie('',0,url)});
  }
  if (method === 'GET' && path === '/api/me') {
    const pro = await hasPro(env,user).catch(() => false);
    return json({account:publicAccount(user),pro});
  }
  if (method === 'POST' && path === '/api/preview') {
    if (user?.role!=='candidate') fail(403,'denied');
    const requestBody=await boundedRequest(request,4096,'invalid');
    let settings;
    try { settings=await requestBody.json(); } catch { fail(400,'invalid'); }
    const skills=text(settings?.skills,350);
    if (!skills || typeof settings.enabled!=='boolean') fail(400,'invalid');
    await db.prepare('UPDATE accounts SET public_preview=?, job_title=?, skills=? WHERE id=?')
      .bind(Number(settings.enabled),text(settings.jobTitle,100),skills,user.id).run();
    return json({saved:true});
  }
  if (method === 'GET' && path === '/api/areas') {
    const {results} = await db.prepare(`SELECT MIN(location) AS location FROM accounts WHERE role='candidate'
      GROUP BY area ORDER BY location LIMIT 300`).all();
    return json({areas:results.map(row=>row.location)});
  }
  if (method === 'GET' && path === '/api/search') {
    const area = areaKey(text(url.searchParams.get('location'),120));
    const cityPrefix = area.includes(',') ? null : area+',';
    const keyword=text(url.searchParams.get('keyword'),100).toLowerCase();
    const full=url.searchParams.get('details')==='1';
    if (full && !await hasPro(env,user)) fail(403,'denied');
    const params = [area,area,cityPrefix,cityPrefix,keyword,keyword,keyword];
    const filter = "FROM accounts WHERE role='candidate' AND (?='' OR area=? OR substr(area,1,length(?))=?)"
      + " AND (?='' OR (" + (full?"":"public_preview=1 AND ")
      + "(instr(lower(skills),?)>0 OR instr(lower(job_title),?)>0)))";
    const {count} = await db.prepare('SELECT COUNT(*) AS count '+filter).bind(...params).first();
    if (!full && url.searchParams.get('preview')!=='1') return json({count});
    const page = Math.min(100000,Math.max(0,Number.parseInt(url.searchParams.get('page'),10)||0));
    const columns=full?'id,name,email,phone,location,skills,job_title,details':'location,skills,job_title';
    const {results} = await db.prepare('SELECT '+columns+' '+filter+(full?'':' AND public_preview=1')+' ORDER BY id LIMIT 20 OFFSET ?')
      .bind(...params,page*20).all();
    const visible=full?count:(await db.prepare('SELECT COUNT(*) AS count '+filter+' AND public_preview=1').bind(...params).first()).count;
    return json({count,visible,candidates:results});
  }
  if (method === 'GET' && /^\/api\/cv\/[a-f\d-]{36}$/.test(path)) {
    if (!await hasPro(env,user)) fail(403,'denied');
    const item = await db.prepare("SELECT cv FROM accounts WHERE role='candidate' AND id=?").bind(path.split('/').pop()).first();
    const file = item?.cv && await env.BUCKET.get(item.cv);
    if (!file) fail(404,'failed');
    return new Response(file.body,{headers:{'Content-Type':'application/octet-stream',
      'Content-Disposition':'attachment; filename="candidate-cv.pdf"','Cache-Control':'no-store'}});
  }
  if (method === 'POST' && ['/api/checkout','/api/portal'].includes(path)) {
    if (user?.role !== 'employer') fail(403,'required');
    const base = env.PUBLIC_URL || url.origin;
    if (path === '/api/portal') {
      if (!user.stripe_customer) fail(403,'required');
      const portal = await stripe(env,'billing_portal/sessions',{customer:user.stripe_customer,return_url:base});
      return json({url:portal.url});
    }
    let customer = user.stripe_customer;
    if (!customer) {
      customer = (await stripe(env,'customers',{email:user.email,name:user.company},'nearwork-customer-'+user.id)).id;
      await db.prepare('UPDATE accounts SET stripe_customer=? WHERE id=?').bind(customer,user.id).run();
      user.stripe_customer = customer;
    }
    if (await hasPro(env,user)) {
      const portal = await stripe(env,'billing_portal/sessions',{customer,return_url:base});
      return json({url:portal.url});
    }
    const open = await stripe(env,'checkout/sessions?limit=10&status=open&customer='+encodeURIComponent(customer));
    const existing = open.data.find(entry=>entry.client_reference_id === user.id && entry.mode==='subscription' && entry.url);
    if (existing) return json({url:existing.url});
    const prices = 'line_items[0][price_data]';
    const checkout = await stripe(env,'checkout/sessions',{
      mode:'subscription',customer,client_reference_id:user.id,'payment_method_types[0]':'card',
      'line_items[0][quantity]':'1',[prices+'[currency]']:'usd',[prices+'[unit_amount]']:'4999',
      [prices+'[product_data][name]']:'Nearwork Employer Pro',[prices+'[recurring][interval]']:'month',
      [prices+'[recurring][interval_count]']:'3','subscription_data[metadata][nearwork_account]':user.id,
      success_url:base+'/?billing=complete#talent',cancel_url:base+'/#pricing'
    },'nearwork-checkout-'+user.id+'-'+Math.floor(Date.now()/60000));
    return json({url:checkout.url});
  }
  fail(404,'failed');
}
export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    try {
      const response = await route(request,env,url);
      response.headers.set('X-Content-Type-Options','nosniff');
      response.headers.set('Referrer-Policy','strict-origin-when-cross-origin');
      response.headers.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');
      response.headers.set('X-Frame-Options','DENY');
      if (url.protocol==='https:') response.headers.set('Strict-Transport-Security','max-age=31536000');
      response.headers.set('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
      return response;
    } catch (error) {
      if (!error.status) console.error('Nearwork request failed',error.name,error.message);
      return Response.json({error:error.status?error.message:'failed'},{status:error.status||500,headers:{'Cache-Control':'no-store'}});
    }
  }
};
