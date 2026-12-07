// Isolated pilot only. This entry point has no world routes, scheduled events or Sheets access.
import main from '../src/index.js';
import {html, client, css} from './pilot-assets.js';
const plain=(text,type='text/plain',status=200)=>new Response(text,{status,headers:{'Content-Type':type+'; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'}});
export default {
 async fetch(req,env,ctx){
  const url=new URL(req.url);
  if(req.method==='GET'){
   if(url.pathname==='/')return plain(html,'text/html');
   if(url.pathname==='/assets/battles.css')return plain(css,'text/css');
   if(url.pathname==='/client.js')return plain(client,'text/javascript');
  }
  if(url.pathname!=='/api'||req.method!=='POST')return plain('Недоступно','text/plain',404);
  if(req.headers.get('Origin')&&req.headers.get('Origin')!==url.origin)return plain('Недоступно','text/plain',403);
  if(Number(req.headers.get('content-length'))>1000000)return plain('Слишком большой запрос','text/plain',413);
  let body;
  try{body=await req.clone().json()}catch{return plain('Неверный запрос','text/plain',400)}
  if(!['login','battle'].includes(body?.action))return plain('Недоступно','text/plain',403);
  // Use the isolated D1 for the login limiter, with no bindings to live KV.
  const sql=(q,...a)=>env.DB.prepare(q).bind(...a);
  const KV={
   async get(k){return (await sql('SELECT value FROM pilot_limits WHERE key=? AND expires>?',k,Date.now()).first())?.value},
   put(k,v,o){return sql('INSERT OR REPLACE INTO pilot_limits VALUES (?,?,?)',k,v,Date.now()+o.expirationTtl*1000).run()},
   delete(k){return sql('DELETE FROM pilot_limits WHERE key=?',k).run()}
  };
  const result=await main.fetch(req,{DB:env.DB,KV,ALLOWED_ORIGINS:url.origin,BATTLE_PILOT:'taiga-1'},ctx);
  return plain(await result.text(),'application/json',result.status);
 }
};
