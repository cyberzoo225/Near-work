import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {DatabaseSync} from 'node:sqlite';
import {mkdir, readFile, writeFile, unlink} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import './build.mjs';
const {default:worker} = await import('./dist/server/index.js');

export async function localEnvironment(directory='data') {
  await mkdir(directory+'/cvs',{recursive:true});
  const database = new DatabaseSync(directory+'/nearwork.sqlite');
  database.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  const journal=JSON.parse(await readFile('drizzle/meta/_journal.json','utf8'));
  const migrations=await Promise.all(journal.entries.map(async ({tag})=>({
    tag, sql:await readFile('drizzle/'+tag+'.sql','utf8')
  })));
  database.exec('BEGIN IMMEDIATE');
  try {
    const legacy=database.prepare("SELECT name FROM sqlite_master WHERE name='accounts'").get();
    database.exec('CREATE TABLE IF NOT EXISTS local_migrations (tag TEXT PRIMARY KEY)');
    const applied=database.prepare('SELECT tag FROM local_migrations WHERE tag=?');
    const record=database.prepare('INSERT OR IGNORE INTO local_migrations VALUES (?)');
    if (legacy) record.run('0000_nearwork');
    for (const {tag,sql} of migrations) {
      if (applied.get(tag)) continue;
      database.exec(sql);
      record.run(tag);
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
  return {
    STRIPE_SECRET_KEY:process.env.STRIPE_SECRET_KEY,
    PUBLIC_URL:process.env.PUBLIC_URL,
    DB:{prepare(sql) {
      const statement=database.prepare(sql);
      return {bind(...values) {
        return {run:()=>statement.run(...values),first:()=>statement.get(...values),all:()=>({results:statement.all(...values)})};
      }};
    }},
    BUCKET:{
      put:(key,bytes)=>writeFile(directory+'/cvs/'+key,new Uint8Array(bytes)),
      delete:key=>unlink(directory+'/cvs/'+key),
      async get(key) {
        try { return {body:await readFile(directory+'/cvs/'+key)}; }
        catch (error) { if (error.code!=='ENOENT') throw error; return null; }
      }
    }
  };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const port=Number(process.env.PORT||3000);
  const origin='http://localhost:'+port;
  const env=await localEnvironment();
  const server=createServer(async (req,res)=>{
    try {
      const body=['GET','HEAD'].includes(req.method)?undefined:Readable.toWeb(req);
      const headers=new Headers(req.headers);
      headers.delete('CF-Connecting-IP');
      const request=new Request(origin+(req.url.startsWith('/')?req.url:'/'),{method:req.method,headers,body,duplex:'half'});
      const response=await worker.fetch(request,env);
      res.writeHead(response.status,Object.fromEntries(response.headers));
      if (response.body) Readable.fromWeb(response.body).pipe(res);
      else res.end();
    } catch {
      res.writeHead(500).end();
    }
  });
  server.listen(port,'127.0.0.1',()=>console.log('Local: '+origin));
}
