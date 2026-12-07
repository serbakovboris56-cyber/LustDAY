import {openBattles} from '../../assets/battles.js';
const $=id=>document.getElementById(id);
const states=[{id:'a',name:'Север',color:'#3650ad'},{id:'b',name:'Юг',color:'#b03d37'},{id:'c',name:'Запад',color:'#468561'}];
let session=null;
async function call(body){
 const reply=await fetch('/api',{method:'POST',body:JSON.stringify(body)});
 const result=await reply.json();
 if(!result.ok)throw Object.assign(Error(result.error||'Не удалось выполнить запрос'),{res:result});
 return result;
}
const rpc=(op,data={})=>call({action:'battle',op,...data,token:session.token});
async function refresh(){
 if(!session)return;
 try{
 const {rooms}=await rpc('list');
 $('open').hidden=session.role!=='admin'&&!rooms.length;
 $('status').textContent=session.role==='admin'?'Ведущий':states.find(s=>s.id===session.stateId)?.name;
 }catch(e){$('status').textContent=e.message}
}
$('open').onclick=()=>openBattles({session,rpc,states,api:'/api',refresh,
 army:async id=>({army:{troops:[
  {row:15,count:125,name:states.find(s=>s.id===id)?.name+' · Стража',state:'Учения',region:'Каменистый брод'},
  {row:16,count:80,name:'Дружина',state:'Учения',region:'Лесная поляна'},
  {row:17,count:50,name:'Резерв',state:'Учения',region:'Верховья'},
  {row:16,count:40,name:'Ушебти',type:'Ушебти',sheet:'Некромантия',state:'Учения',region:'Верховья'}
 ]}})});
$('form').onsubmit=async e=>{
 e.preventDefault();
 try{
  session=await call({action:'login',login:$('login').value,password:$('pass').value});
  $('form').reset();$('form').hidden=true;$('logout').hidden=false;
  await refresh();setInterval(refresh,15000);
  if(!$('open').hidden)$('open').click()
 }catch(err){$('status').textContent=err.message}
};
$('logout').onclick=()=>location.reload();
