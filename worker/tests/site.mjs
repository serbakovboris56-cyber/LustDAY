// Изолированный стенд. Запуск из корня репозитория, только loopback.
import {createServer} from 'node:http';
import {readFileSync as read} from 'node:fs';
import {createHash,createHmac} from 'node:crypto';
import {fixture,user} from './db.mjs';
import worker from '../src/index.js';
import {fields} from '../src/fields.js';
const env=fixture();
env.BATTLE_PILOT=process.env.BATTLE_PILOT;
env.sql.exec("CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);INSERT INTO settings VALUES('_token_secret','test-only')");
const data=JSON.parse(read('data/states.json'));
data.states.forEach((x,i)=>{x.id='abc'[i];delete x.ledger});
function token(id){
 const payload=Buffer.from(JSON.stringify({...user(id),exp:Date.now()+3600000})).toString('base64url');
 return payload+'.'+createHmac('sha256',createHash('sha256').update('test-only||vpi-token').digest()).update(payload).digest('base64url')
}
const server=createServer(async(req,res)=>{
 try{
  const u=new URL(req.url,'http://127.0.0.1');
  const send=(value,type='application/json')=>{res.setHeader('Content-Type',type);res.end(type==='application/json'?JSON.stringify(value):value)};
  if(u.pathname==='/session')return send({...user(u.searchParams.get('id')),token:token(u.searchParams.get('id')),demo:false});
  if(u.pathname==='/fields')return send(fields);
  if(u.pathname==='/api'){
   if(req.method==='GET')return send(u.searchParams.get('action')==='public'?data:{type:'FeatureCollection',features:[],marks:[]});
   let s='';req.setEncoding('utf8');for await(const c of req)s+=c;
   const q=JSON.parse(s);
   if(q.action==='private')return send({ok:true,states:[]});
   if(q.action==='adminBattleRoster')return send({ok:true,army:{troops:[{row:15,count:220,name:'Скелеты',state:'В походе',region:'Каменистый брод',sheet:'Армия'},{row:15,count:40,name:'Ушебти',type:'Ушебти',sheet:'Некромантия',region:'Север',state:'В гарнизоне'}]}});
   const reply=await worker.fetch(new Request(u,{method:'POST',body:s}),env,{});
   res.statusCode=reply.status;return send(await reply.json())
  }
  if(u.pathname==='/assets/config.js')return send('window.VPI_CONFIG={apiUrl:"/api"}','text/javascript');
  if(u.pathname==='/')return send(read('index.html'),'text/html; charset=utf-8');
  if(/^\/assets\/[\w-]+\.(css|js|json)$/.test(u.pathname))return send(read('.'+u.pathname),u.pathname.endsWith('css')?'text/css':u.pathname.endsWith('js')?'text/javascript':'text/plain');
  res.writeHead(404);res.end()
 }catch(e){console.error(e);res.writeHead(500);res.end()}
});
server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port));
