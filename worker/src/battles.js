import { fields } from './fields.js';

const schema=[
 'CREATE TABLE IF NOT EXISTS battles(id TEXT PRIMARY KEY,title TEXT,phase TEXT,rev INTEGER,round INTEGER,epoch TEXT,board TEXT,verdict TEXT,updated INTEGER)',
 'CREATE TABLE IF NOT EXISTS battle_members(id TEXT,country TEXT,PRIMARY KEY(id,country))',
 'CREATE INDEX IF NOT EXISTS battle_access ON battle_members(country,id)',
 'CREATE TABLE IF NOT EXISTS battle_history(id TEXT,rev INTEGER,round INTEGER,phase TEXT,board TEXT,verdict TEXT,PRIMARY KEY(id,rev))',
 'CREATE TABLE IF NOT EXISTS battle_orders(id TEXT,epoch TEXT,country TEXT,version INTEGER,sent INTEGER,payload TEXT,PRIMARY KEY(id,epoch,country))',
 ...['INSERT','UPDATE'].map(event=>`CREATE TRIGGER IF NOT EXISTS battle_${event} AFTER ${event} ON battles BEGIN
 DELETE FROM battle_members WHERE id=NEW.id;
 INSERT INTO battle_members SELECT NEW.id,json_extract(value,'$.id') FROM json_each(NEW.board,'$.members');
 INSERT INTO battle_history VALUES(NEW.id,NEW.rev,NEW.round,NEW.phase,NEW.board,NEW.verdict);
 END`)
];
const initialized=new WeakSet();
const check=(ok,msg='Недопустимые данные боя.')=>{if(!ok)throw new Error(msg)};
const text=(s,n)=>typeof s==='string'&&s.length<=n;
const ident=s=>text(s,96)&&/^[\w-]+$/.test(s);
const color=s=>text(s,7)&&/^#[0-9a-f]{6}$/i.test(s);
const xy=u=>u&&Number.isFinite(u.x)&&Number.isFinite(u.y)&&u.x>=0&&u.x<=144&&u.y>=0&&u.y<=90;
const unique=(a,n)=>Array.isArray(a)&&a.length<=n&&new Set(a.map(x=>x?.id)).size===a.length;
const mapFor=id=>fields.find(f=>f.id===id);
function validate(board){
 check(board&&text(board.title,90)&&board.title.trim()&&mapFor(board.map)&&['hex','square','none'].includes(board.grid));
 check(unique(board.members,80)&&board.members.every(m=>m&&ident(m.id)&&text(m.team,64)));
 check(unique(board.units,600)&&board.units.every(u=>xy(u)&&ident(u.id)&&(u.owner===''||ident(u.owner))&&
  (u.armyId===undefined&&u.armyName===undefined||ident(u.armyId)&&text(u.armyName,64)&&u.armyName.trim())&&
  (u.icon===undefined||ident(u.icon))&&color(u.color)&&text(u.name,90)&&['unit','lord','beast'].includes(u.kind)&&Number.isInteger(u.count)&&u.count>0&&u.count<=1e7&&
  (!u.portrait||text(u.portrait,90000)&&/^data:image\/(jpeg|webp|png);base64,[a-zA-Z0-9+/]+=*$/.test(u.portrait))));
 check(Array.isArray(board.marks)&&board.marks.length<=3000&&board.marks.every(m=>xy(m)&&['water','tree','mud','rock','grass','acid','label','arrow'].includes(m.kind)&&
  (m.kind!=='label'||text(m.text,80))&&(m.kind!=='arrow'||xy(m.to))));
 check(new TextEncoder().encode(JSON.stringify(board)).length<850000,'Поле слишком велико. Уменьшите число портретов или пометок.');
}
const stale='Версия изменилась. Обновите бой перед сохранением.';
const forbidden='Бой недоступен.';
export async function battle(env,t,b){
 const db=env.DB,admin=t.role==='admin',who=admin?'':t.stateId;
 const stmt=(q,...args)=>db.prepare(q).bind(...args);
 const rows=async(...a)=>(await stmt(...a).all()).results;
 const {id,op}=b;
 check(admin||(t.role==='player'&&ident(who)&&await stmt('SELECT id FROM states WHERE id=? AND lower(login)=?',who,t.login).first()),forbidden);
 if(!initialized.has(db)){
  await db.batch(schema.map(q=>db.prepare(q)));initialized.add(db)
 }
 if(op==='list'){
  const rooms=await rows('SELECT id,title,round,phase,rev FROM battles'+(admin?'':" WHERE phase IN ('open','locked') AND id IN (SELECT id FROM battle_members WHERE country=?)")+' ORDER BY updated DESC',...(admin?[]:[who]));
  return {ok:true,rooms}
 }
 const allowed = f => !env.BATTLE_PILOT || f.id === env.BATTLE_PILOT;
 if(op==='catalog'){check(admin,forbidden);return {ok:true,maps:fields.filter(allowed)}}
 const verifyMembers=async board=>{
  validate(board);
  const all=new Set((await rows('SELECT id FROM states')).map(x=>x.id));
  check(board.members.every(m=>all.has(m.id)),'Государство отсутствует в реестре.');
 };
 if(op==='create'){
  check(admin,forbidden);await verifyMembers(b.board);check(allowed(mapFor(b.board.map)),forbidden);
  const uuid=crypto.randomUUID();
  await stmt("INSERT INTO battles VALUES(?,?,'draft',1,0,?,?,'',?)",uuid,b.board.title,crypto.randomUUID(),JSON.stringify(b.board),Date.now()).run();
  return {ok:true,id:uuid}
 }
 check(ident(id),forbidden);
 const r=await stmt("SELECT * FROM battles WHERE id=? AND (?=1 OR (phase IN ('open','locked') AND EXISTS(SELECT 1 FROM battle_members WHERE id=? AND country=?)))",id,+admin,id,who).first();
 check(r,forbidden);
 let {phase,epoch,round,verdict}=r, board=JSON.parse(r.board);
 if(op==='tile'){
  check(env.BATTLE_MAPS&&text(b.key,12)&&/^[0-5]_[0-3]$/.test(b.key),forbidden);
  const obj=await env.BATTLE_MAPS.get('v1/'+board.map+'/'+b.key+'.webp');
  if(!obj)return {ok:true,missing:true};
  return new Response(obj.body,{headers:{'Content-Type':'image/webp','Cache-Control':'private, no-store'}})
 }
 if(op==='read'){
  const orders=(await rows('SELECT country,version,sent,payload FROM battle_orders WHERE id=? AND epoch=? AND '+(admin?'sent=1':'country=?'),id,epoch,...(admin?[]:[who]))).map(({payload,...o})=>({...o,...JSON.parse(payload)}));
  if(b.known===r.rev)return {ok:true,rev:r.rev,orders};
  return {ok:true,id,rev:r.rev,round,phase,board,verdict,orders,field:mapFor(board.map),tiles:!!env.BATTLE_MAPS}
 }
 if(op==='history'){
  check(admin,forbidden);
  return {ok:true,history:await rows("SELECT rev,round,verdict,phase FROM battle_history WHERE id=? AND phase IN ('open','locked') ORDER BY rev DESC",id)}
 }
 check(Number.isInteger(b.rev)&&b.rev===r.rev,stale);
 if(op==='order'){
  check(!admin&&phase==='open',forbidden);
  const own=new Set(board.units.filter(u=>u.owner===who).map(u=>u.id));
  check(unique(b.moves,600)&&b.moves.every(m=>xy(m)&&own.has(m.id))&&text(b.text,8000)&&typeof b.sent==='boolean'&&Number.isInteger(b.version)&&b.version>=0);
  const payload=JSON.stringify({moves:b.moves.map(({id,x,y})=>({id,x,y})),text:b.text});
  const result=await stmt(`INSERT INTO battle_orders(id,epoch,country,version,sent,payload)
   SELECT id,epoch,?,1,?,? FROM battles WHERE id=? AND rev=? AND phase='open'
   AND COALESCE((SELECT version FROM battle_orders WHERE id=? AND epoch=? AND country=?),0)=?
   ON CONFLICT(id,epoch,country) DO UPDATE SET version=version+1,sent=excluded.sent,payload=excluded.payload`,
   who,+b.sent,payload,id,r.rev,id,epoch,who,b.version).run();
  check(result.meta.changes===1,stale);return {ok:true,version:b.version+1}
 }
 check(admin,forbidden);
 if(op==='deleteFinished'){
  check(phase==='finished','Удалить можно только завершённый бой.');
  // D1 executes a batch atomically. Every statement checks the same archived revision.
  const condition="id=? AND EXISTS (SELECT 1 FROM battles WHERE id=? AND rev=? AND phase='finished')";
  const statements=['battle_orders','battle_history','battle_members'].map(table=>
   stmt('DELETE FROM '+table+' WHERE '+condition,id,id,r.rev));
  statements.push(stmt("DELETE FROM battles WHERE id=? AND rev=? AND phase='finished'",id,r.rev));
  const result=await db.batch(statements);
  check(result.at(-1).meta.changes>0,stale);
  return {ok:true,id}
 }
 let remove=[];
 switch(op){
 case 'draft':case 'start':
  check(phase==='draft'&&b.board?.map===board.map);board=b.board;
  if(op==='start'){check(board.members?.length&&board.units?.length,'Добавьте участников и отряды.');phase='open';round=1}
  break;
 case 'reinforce': {
  // Append only. Keep the current round, order versions and membership intact.
  check(phase==='open'&&Array.isArray(b.units)&&b.units.length>0&&b.units.length<=600);
  const first=b.units[0];
  check(first&&ident(first.armyId)&&!board.units.some(u=>u.armyId===first.armyId));
  check(first.owner===''||board.members.some(m=>m.id===first.owner),'Сначала добавьте страну в участники боя.');
  check(b.units.every(u=>u&&u.owner===first.owner&&u.armyId===first.armyId&&u.armyName===first.armyName));
  board.units.push(...b.units);
  break
 }
 case 'access':
  check(['locked','open'].includes(phase)&&Array.isArray(b.members));
  remove=board.members.filter(m=>!b.members.some(n=>n.id===m.id)).map(m=>m.id);
  board.members=b.members;break;
 case 'lock':check(phase==='open');phase='locked';break;
 case 'unlock':check(phase==='locked');phase='open';break;
 case 'publish':
  check(phase==='locked'&&text(b.verdict,8000)&&b.board?.map===board.map);
  board={...b.board,members:board.members};round++;epoch=crypto.randomUUID();phase='open';verdict=b.verdict;break;
 case 'restore':{
  check(Number.isInteger(b.source)&&phase!=='finished');
  const h=await stmt("SELECT * FROM battle_history WHERE id=? AND rev=? AND round>0",id,b.source).first();check(h);
  board={...JSON.parse(h.board),members:board.members};verdict=h.verdict;round=h.round;epoch=crypto.randomUUID();phase='open';break
 }
 case 'finish':check(phase!=='finished');phase='finished';break;
 default:throw Error(forbidden)
 }
 await verifyMembers(board);
 const write=stmt('UPDATE battles SET title=?,phase=?,rev=rev+1,round=?,epoch=?,board=?,verdict=?,updated=? WHERE id=? AND rev=?',board.title,phase,round,epoch,JSON.stringify(board),verdict,Date.now(),id,r.rev);
 // Удалять заявки отозванных стран только при совпадении текущей версии.
 const batch=remove.length?[stmt('DELETE FROM battle_orders WHERE id=? AND epoch=? AND country IN (SELECT value FROM json_each(?)) AND EXISTS(SELECT 1 FROM battles WHERE id=? AND rev=?)',id,epoch,JSON.stringify(remove),id,r.rev),write]:[write];
 const results=await db.batch(batch);
 check(results.at(-1).meta.changes>0,stale);return {ok:true,id,rev:r.rev+1}
}
