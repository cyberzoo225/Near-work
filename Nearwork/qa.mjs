import assert from 'node:assert/strict';
import {localEnvironment} from './local.mjs';
const {default:worker}=await import('./dist/server/index.js');
const env=await localEnvironment('data/qa-'+Date.now());
const origin='http://localhost:3000';
const call=(path,{cookie,body,method='GET',headers={}}={})=>worker.fetch(new Request(origin+path,{method,body,headers:{Origin:origin,...(cookie?{Cookie:cookie}:{}),...headers}}),env);
const subscribe=(path,cookie)=>call(path,{method:'POST',cookie});
async function register(fields) {
  const body=new FormData();
  for (const [k,v] of Object.entries(fields)) body.set(k,v);
  const response=await call('/api/register',{method:'POST',body});
  assert.equal(response.status,200,await response.clone().text());
  return response.headers.get('set-cookie').split(';')[0];
}
const shared={name:'Test candidate',password:'qa-password-12345',location:'Prague, Czechia',phone:'+420 ٧٧٧ ١٢٣ ٤٥٦',terms:'on'};
const invalid=new FormData();
for(const [key,value] of Object.entries({...shared,role:'employer',company:'QA',email:'invalid@example.test',phone:'123'})) invalid.set(key,value);
const rejected=await call('/api/register',{method:'POST',body:invalid});
assert.equal(rejected.status,400);
assert.deepEqual(await rejected.json(),{error:'phoneError'});
invalid.set('phone','+420123456789');
invalid.delete('terms');
const missingTerms=await call('/api/register',{method:'POST',body:invalid});
assert.deepEqual(await missingTerms.json(),{error:'termsError'});
const candidate=await register({...shared,role:'candidate',email:'candidate@example.test',skills:'TypeScript',details:'Backend engineer',consent:'on',cv:new File(['%PDF-1.7 QA fixture'],'resume.pdf')});
const employer=await register({...shared,role:'employer',name:'Test employer',email:'employer@example.test',company:'Example'});
const previewSettings=(cookie,enabled)=>call('/api/preview',{method:'POST',cookie,
  headers:{'Content-Type':'application/json'},body:JSON.stringify({jobTitle:'Backend Engineer',skills:'TypeScript',enabled})});
const previews=async query=>(await call('/api/search?preview=1&'+query)).json();
assert.deepEqual(await previews('location=prague'),{count:1,visible:0,candidates:[]});
assert.equal((await previewSettings(employer,true)).status,403);
assert.equal((await previewSettings(candidate,true)).status,200);
const expectedPreview={count:1,visible:1,candidates:[{location:'Prague, Czechia',skills:'TypeScript',job_title:'Backend Engineer'}]};
assert.deepEqual(await previews('location=prague&keyword=TYPESCRIPT'),expectedPreview);
assert.deepEqual(await previews('location=prague&keyword=backend'),expectedPreview);
assert.deepEqual(await previews('location=prague&keyword=finance'),{count:0,visible:0,candidates:[]});
assert.equal((await previewSettings(candidate,false)).status,200);
assert.deepEqual(await previews('location=prague&keyword=backend'),{count:0,visible:0,candidates:[]});
const result=await call('/api/search?location=Prague%2C%20Czechia');
assert.deepEqual(await result.json(),{count:1});
assert.deepEqual(await (await call('/api/search?location=Prague%2C%20Germany')).json(),{count:0});
assert.equal((await call('/api/search?details=1',{cookie:employer})).status,403);
assert.equal((await subscribe('/api/checkout',candidate)).status,403);
assert.equal((await subscribe('/api/checkout',employer)).status,503);
const login=await call('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'employer@example.test',password:shared.password})});
assert.equal(login.status,200);
const {id}=await env.DB.prepare("SELECT id FROM accounts WHERE role='employer'").bind().first();
let active=false;
env.STRIPE_SECRET_KEY='local-fake-key';
globalThis.fetch=async (url,options)=>{
  const path=new URL(url).pathname;
  if(path==='/v1/customers') return Response.json({id:'cus_qa'});
  if(path==='/v1/subscriptions') return Response.json({data:active?[{metadata:{nearwork_account:id},items:{data:[{quantity:1,price:{currency:'usd',unit_amount:4999,recurring:{interval:'month',interval_count:3}}}]}}]:[]});
  if(path==='/v1/checkout/sessions' && options.method==='POST') {
    assert.equal(options.body.get('line_items[0][price_data][unit_amount]'),'4999');
    assert.equal(options.body.get('line_items[0][price_data][recurring][interval_count]'),'3');
    return Response.json({url:'https://checkout.stripe.com/test'});
  }
  if(path==='/v1/checkout/sessions') return Response.json({data:[]});
  if(path==='/v1/billing_portal/sessions') return Response.json({url:'https://billing.stripe.com/test'});
  throw Error(path);
};
assert.equal((await subscribe('/api/checkout',employer)).status,200);
active=true;
const unlocked=await call('/api/search?details=1',{cookie:employer});
assert.equal(unlocked.status,200);
const [profile]=(await unlocked.json()).candidates;
assert.equal(profile.email,'candidate@example.test');
assert.equal(profile.phone,'+420777123456');
assert.equal((await call('/api/cv/'+profile.id)).status,403);
assert.match(await (await call('/api/cv/'+profile.id,{cookie:employer})).text(),/^%PDF-/);
assert.equal((await subscribe('/api/portal',employer)).status,200);
active=false;
assert.equal((await call('/api/cv/'+profile.id,{cookie:employer})).status,403);
assert.equal((await subscribe('/api/logout',employer)).status,200);
assert.deepEqual(await (await call('/api/me',{cookie:employer})).json(),{account:null,pro:false});
console.log('PASS: both registrations, authentication, location counts, Pro checkout pricing, access and revocation, CV download, billing portal and sign-out');

