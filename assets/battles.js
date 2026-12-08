import {icons,fauna,glyph,symbol} from './battle-icons.js?v=20261207-6';
import {terrain} from './battle-terrain.js?v=20261207-6';
const safe=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uuid=()=>crypto.randomUUID(),copy=structuredClone;
const phases={draft:'Подготовка',open:'Приём приказов',locked:'Решение ведущего',finished:'Завершено'};
const button=(id,name,style='')=>'<button type="button" class="'+style+'" id="'+id+'">'+name+'</button>';
const option=(id,label,sel)=>'<option value="'+safe(id)+'" '+(sel===id?'selected':'')+'>'+safe(label)+'</option>';
const clamp=(a,l,h)=>Math.max(l,Math.min(h,a));
const gridSelect=k=>'<select aria-label="Сетка" id="grid">'+[['hex','Гексы'],['square','Квадраты'],['none','Без сетки']].map(([v,l])=>option(v,l,k)).join('')+'</select>';
const col=s=>/^#[a-f0-9]{6}$/i.test(s)?s:'#9b6847';
export function openBattles({rpc,session,states,army,api,refresh}){
 const admin=session.role==='admin',me=session.stateId;
 const host=document.createElement('dialog');
 host.style.cssText='width:100vw;height:100dvh;max-width:none;max-height:none;padding:0;border:0;background:var(--ink);color:var(--gold);margin:0;overflow:hidden';
 const root=host.attachShadow?document.createElement('div'):null;
 host.append(root);const dom=root.attachShadow({mode:'open'});
 dom.innerHTML='<link rel="stylesheet" href="./assets/battles.css?v=20261208-1"><main></main><output hidden></output>';
 document.body.append(host);host.showModal();
 const $=id=>dom.getElementById(id),main=dom.querySelector('main'),notice=dom.querySelector('output');
 let r=null,board=null,maps=null,cleanup=()=>{},timer,alive=true,gen=0,dirty=false,busy=false,roomUI=null;
 const country=id=>states.find(s=>s.id===id),name=id=>country(id)?.name||id||'Ведущий';
 function message(s){notice.textContent=s;notice.hidden=false;clearTimeout(timer);timer=setTimeout(()=>notice.hidden=true,4500)}
 function fail(e){if(!alive)return;if(e.res?.denied||e.res?.auth){destroy();refresh();return}message(e.message)}
 function on(id,fn,event='onclick'){if($(id))$(id)[event]=async e=>{try{await fn(e)}catch(err){fail(err)}}}
 function reset(){for(const d of dom.querySelectorAll('dialog.picker'))d.remove();gen++;cleanup();cleanup=()=>{};roomUI=null;dirty=false;main.innerHTML='';notice.hidden=true}
 function destroy(){if(!alive)return;alive=false;reset();clearTimeout(timer);host.close();host.remove()}
 function leave(){return !dirty||confirm('Закрыть без сохранения изменений?')}
 host.oncancel=e=>{e.preventDefault();if(leave())destroy()};
 function header(title,extra=''){
  main.innerHTML='<header>'+button('back','‹ '+(r?'Все бои':'К миру'))+'<h2>'+safe(title)+'</h2>'+extra+button('close','×','close')+'</header>';
  on('back',()=>{if(leave())return r?home():destroy()});on('close',()=>{if(leave())destroy()})
 }
 function popup(title,html,compact=false){
  const d=document.createElement('dialog');
  d.className='picker'+(compact?' compact':'');
  d.setAttribute('aria-label',title);
  d.innerHTML='<header><h2>'+safe(title)+'</h2><button aria-label="Закрыть" type="button">×</button></header><section>'+html+'</section>';
  dom.append(d);
  d.querySelector('header button').onclick=()=>d.close();
  d.onclose=()=>d.remove();
  d.showModal();
  return d
 }
 function chooseSymbol(selected,color,accept,beasts=false){
  const entries=beasts?fauna:icons;
  const html=[...new Set(entries.map(i=>i.group))].map(group=>
    '<h3>'+group+'</h3><div class="glyphGrid">'+entries.filter(i=>i.group===group).map(i=>
      '<button type="button" data-symbol="'+i.id+'" aria-pressed="'+(selected===i.id)+'"><span style="background:'+col(color)+'">'+glyph(i)+'</span>'+i.title+'</button>').join('')+'</div>').join('');
  const d=popup(beasts?'Бестиарий · Мегафауна':'Символ отряда',html+
    (beasts?'<p class="muted">Выберите существо для добавления.</p>':button('autoSymbol','По названию и типу')));
  for(const b of d.querySelectorAll('[data-symbol]'))b.onclick=()=>{d.close();d.remove();accept(entries.find(i=>i.id===b.dataset.symbol))};
  if(!beasts)$('autoSymbol').onclick=()=>{d.close();accept(null)}
 }
 function removeRoom(room){
  const d=popup('Удалить завершённый бой?', '<h3>'+safe(room.title)+'</h3><p>Все приказы, расстановки и история этого боя будут удалены безвозвратно. Статистики стран не изменятся.</p><div class="row">'+button('cancelDelete','Отмена')+button('confirmDelete','Удалить бой','danger')+'</div><p role="alert"></p>',true);
  const cancel=d.querySelector('#cancelDelete'),ok=d.querySelector('#confirmDelete');
  cancel.focus();cancel.onclick=()=>d.close();
  ok.onclick=async()=>{
   ok.disabled=true;
   try{await rpc('deleteFinished',{id:room.id,rev:room.rev});d.close();if(alive){refresh();await home();message('Бой удалён')}}
   catch(e){ok.disabled=false;d.querySelector('[role=alert]').textContent=e.message}
  }
 }
 async function home(){
  reset();r=null;const n=gen;header('Сражения',admin?button('new','+ Создать бой','gold'):'');
  on('new',catalog);
  const {rooms}=await rpc('list');if(n!==gen)return;
  if(!rooms.length&&!admin){destroy();refresh();return}
  main.insertAdjacentHTML('beforeend','<section class="list"><h1>Военные действия</h1><p>Карта мира · Хроника государств</p><div class="rooms">'+
   (rooms.map(x=>'<div class="roomCard"><button data-room="'+x.id+'"><small>'+phases[x.phase]+'</small><strong>'+safe(x.title)+'</strong><span>'+(x.round?'Раунд '+x.round:'Расстановка')+'　→</span></button>'+(admin&&x.phase==='finished'?'<button type="button" class="danger deleteRoom" data-delete="'+x.id+'">Удалить бой</button>':'')+'</div>').join('')||'<p>Здесь появятся созданные вами сражения.</p>')+'</div></section>');
  for(const el of dom.querySelectorAll('[data-delete]'))el.onclick=()=>removeRoom(rooms.find(x=>x.id===el.dataset.delete));
  for(const el of dom.querySelectorAll('[data-room]'))el.onclick=()=>enter(el.dataset.room).catch(fail)
 }
 async function catalog(){
  reset();const n=gen;header('Выбор местности');maps??=(await rpc('catalog')).maps;if(n!==gen)return;
  main.insertAdjacentHTML('beforeend','<section class="list"><h1>Атлас полей</h1><p>'+(maps.length===1?'Пробный бой':maps.length+' карт')+' · 144 × 90 клеток · Вид сверху</p><div id="biomes" class="tools"></div><div class="fields" id="fields"></div></section>');
  const biomes=[...new Set(maps.map(x=>x.region))];
  function choose(region){
   $('biomes').innerHTML=biomes.map((x,i)=>button('biome'+i,x,x===region?'gold':'')).join('');
   biomes.forEach((x,i)=>on('biome'+i,()=>choose(x)));
   $('fields').replaceChildren();
   for(const f of maps.filter(x=>x.region===region)){
    const el=document.createElement('button');el.append(terrain(f,320),document.createTextNode(f.name));$('fields').append(el);
    el.onclick=async()=>{
     const title=prompt('Название сражения',f.name)?.trim();if(!title||busy)return;
     try{busy=true;const a=await rpc('create',{board:{title,map:f.id,grid:'hex',members:[],units:[],marks:[]}});if(n===gen){refresh();await enter(a.id)}}catch(e){fail(e)}finally{busy=false}
    }
   }
  }
  if(!biomes.length)return message('Нет доступных полей');
  choose(biomes.includes('Тайга')?'Тайга':biomes[0])
 }
 async function enter(id){
  const n=gen;
  const data=await rpc('read',{id});if(!alive||n!==gen)return;
  reset();r=data;board=copy(r.board);
  header(board.title,'<span id="phase">'+phases[r.phase]+' · '+(r.round?'Раунд '+r.round:'144 × 90')+'</span>'+button('update','Обновить'));
  on('update',()=>{if(leave())return enter(id)});
  main.insertAdjacentHTML('beforeend','<article><section class="stage"><canvas id="map"></canvas><div class="tools float">'+button('less','−')+button('fit','Всё поле')+button('more','+')+gridSelect(board.grid)+button('hide','Панель')+'</div><span id="coords"></span></section><aside><div id="actions"></div><div id="body"></div><div id="details"></div></aside></article>');
  const draft=r.phase==='draft',locked=r.phase==='locked',edit=admin&&(draft||locked),orders=!admin&&r.phase==='open';
  const tab=gen,current=()=>alive&&gen===tab;
  const mine=r.orders.find(o=>o.country===me)||{moves:[],text:'',version:0,sent:0};
  const moves=copy(mine.moves),visible=new Set(r.orders.map(o=>o.country)),undo=[];
  let forming=false,placing=false,anchor=null;
  let mode='pick',active='',drag=null,selected=new Set(),shownGrid=board.grid;
  const ctx=$('map').getContext('2d'),cv=ctx.canvas,area=cv.parentElement;
  let scale=1,ox=0,oy=0,fitScale=1,dpr=1,frame,checkTimer,orderVersion=mine.version;
  const low=terrain(r.field,1440),tiles=new Map(),thumbs=new Map();
  function snapshot(){undo.push(copy(edit?board:moves));if(undo.length>35)undo.shift();dirty=true}
  function draw(){if(current()&&!frame)frame=requestAnimationFrame(()=>{frame=0;if(current())paint()})}
  function tile(x,y){
   const key=x+'_'+y;if(tiles.has(key))return tiles.get(key);
   tiles.set(key,null);
   setTimeout(async()=>{
    if(!current())return;let img;
    if(r.tiles)try{
     const reply=await fetch(api,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({action:'battle',op:'tile',id,key,token:session.token})});
     if(reply.status===403){const a=await reply.json();if(a.denied&&current()){destroy();refresh()}return}
     if(reply.headers.get('content-type')?.includes('image/webp'))img=await createImageBitmap(await reply.blob())
    }catch{}
    if(current()){if(tiles.size>32)tiles.delete(tiles.keys().next().value);tiles.set(key,img||terrain(r.field,5760,[x,y]));draw()}
   },15+tiles.size*15)
  }
  function view(){
   dpr=Math.min(2,devicePixelRatio||1);cv.width=area.clientWidth*dpr;cv.height=area.clientHeight*dpr;
   fitScale=Math.max(.1,Math.min(area.clientWidth/144,area.clientHeight/90));scale=fitScale;
   ox=(area.clientWidth-144*scale)/2;oy=(area.clientHeight-90*scale)/2;draw()
  }
  function zoom(f,x=area.clientWidth/2,y=area.clientHeight/2){
   const k=clamp(scale*f,fitScale,fitScale*12)/scale;ox=x-(x-ox)*k;oy=y-(y-oy)*k;scale*=k;draw()
  }
  const pos=e=>{const a=cv.getBoundingClientRect();return {x:(e.clientX-a.left-ox)/scale,y:(e.clientY-a.top-oy)/scale}};
  const inside=p=>p.x>=0&&p.x<=144&&p.y>=0&&p.y<=90;
  const mid=()=>({x:clamp((area.clientWidth/2-ox)/scale,1,143),y:clamp((area.clientHeight/2-oy)/scale,1,89)});
  const radius=()=>clamp(14/scale,.67,2.6);
  const displayed=u=>!admin&&moves.find(m=>m.id===u.id)||u;
  const hit=p=>[...board.units].reverse().find(u=>Math.hypot(displayed(u).x-p.x,displayed(u).y-p.y)<radius()*1.4);
  function grid(){
   if(shownGrid==='none')return;
   ctx.beginPath();
   if(shownGrid==='square'){
    for(let i=0;i<=144;i++){ctx.moveTo(i,0);ctx.lineTo(i,90)}
    for(let j=0;j<=90;j++){ctx.moveTo(0,j);ctx.lineTo(144,j)}
   }else{
    const h=1/Math.sqrt(3);
    for(let j=-1;j<=105;j++)for(let i=-1;i<145;i++){
     let x=i+.5+(j%2?.5:0),y=h+j*1.5*h;
     ctx.moveTo(x-.5,y+h/2);ctx.lineTo(x-.5,y-h/2);ctx.lineTo(x,y-h);ctx.lineTo(x+.5,y-h/2)
    }
   }
   ctx.strokeStyle='rgba(19,25,18,.32)';ctx.lineWidth=Math.max(.018,.6/scale);ctx.stroke()
  }
  function arrow(a,b,c){
   const d=radius();ctx.save();ctx.strokeStyle=c;ctx.lineCap='round';ctx.lineWidth=d*.21;
   ctx.shadowColor='#171915';ctx.shadowBlur=2;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
   ctx.translate(b.x,b.y);ctx.rotate(Math.atan2(b.y-a.y,b.x-a.x));
   ctx.beginPath();ctx.moveTo(-d,-.53*d);ctx.lineTo(0,0);ctx.lineTo(-d,.53*d);ctx.stroke();ctx.restore()
  }
  function token(u,p,ghost=false){
   const lord=u.kind==='lord',size=radius()*(lord?1.18:1);
   ctx.save();ctx.translate(p.x,p.y);ctx.scale(size,size);
   if(ghost)ctx.globalAlpha=.62;
   ctx.shadowColor='#16170e';ctx.shadowBlur=4;
   if(selected.has(u.id)){ctx.strokeStyle='#fff1a7';ctx.lineWidth=.14;ctx.beginPath();ctx.arc(0,0,1.55,0,7);ctx.stroke()}
   ctx.fillStyle=u.color;ctx.strokeStyle='#ffebba';ctx.lineWidth=.095;
   ctx.beginPath();if(lord)ctx.arc(0,0,1.05,0,7);else ctx.roundRect(-1,-1,2,2,.12);ctx.fill();ctx.stroke();ctx.shadowBlur=0;
   if(u.portrait){
    let pic=thumbs.get(u.portrait);
    if(!pic){pic=new Image();thumbs.set(u.portrait,pic);pic.onload=draw;pic.src=u.portrait}
    if(pic.naturalWidth){ctx.save();ctx.clip();ctx.drawImage(pic,-1,-1,2,2);ctx.restore()}
   }else{
    const mark=symbol(u);
    ctx.save();ctx.translate(-.76,-.88);ctx.scale(.0475,.0475);
    ctx.strokeStyle='#000000ad';ctx.lineWidth=1.45;ctx.lineJoin='round';ctx.stroke(mark.shape);
    ctx.fillStyle='#fff6d9';ctx.fill(mark.shape,'evenodd');ctx.restore()
   }
   const label=u.kind==='unit'?String(u.count):u.name.slice(0,22);
   ctx.font='bold .8px Arial';ctx.textAlign='center';const w=ctx.measureText(label).width+.45;
   ctx.fillStyle='#000000ed';ctx.fillRect(-w/2,.56,w,1);ctx.fillStyle='#FFD700';ctx.fillText(label,0,1.32);ctx.restore()
  }
  function paint(){
   ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,cv.width,cv.height);ctx.save();ctx.translate(ox,oy);ctx.scale(scale,scale);ctx.beginPath();ctx.rect(0,0,144,90);ctx.clip();
   ctx.drawImage(low,0,0,144,90);
   if(scale>12)for(let x=0;x<6;x++)for(let y=0;y<4;y++){
    if((x+1)*24*scale+ox<0||(y+1)*22.5*scale+oy<0||x*24*scale+ox>area.clientWidth||y*22.5*scale+oy>area.clientHeight)continue;
    const pic=tile(x,y);if(pic)ctx.drawImage(pic,x*24,y*22.5,24,22.5)
   }
   for(const m of board.marks){
    if(m.kind==='arrow'){arrow(m,m.to,'#ffe297');continue}
    if(m.kind==='label'){ctx.font='bold 1.65px Georgia';ctx.textAlign='center';ctx.lineWidth=.29;ctx.strokeStyle='#212014';ctx.strokeText(m.text,m.x,m.y);ctx.fillStyle='#ffebbd';ctx.fillText(m.text,m.x,m.y);continue}
    const color={tree:'#23452c',water:'#286276',rock:'#60594a',mud:'#75522c',grass:'#a1ae51',acid:'#c0dd21'}[m.kind];
    const g=ctx.createRadialGradient(m.x,m.y,.25,m.x,m.y,2);
    g.addColorStop(0,color);g.addColorStop(.74,color+'ee');g.addColorStop(1,color+'00');ctx.fillStyle=g;ctx.fillRect(m.x-2,m.y-2,4,4);
    if(m.kind==='tree'||m.kind==='rock'){ctx.fillStyle=m.kind==='tree'?'#51733f':'#a29278';for(let j=0;j<9;j++){ctx.beginPath();ctx.arc(m.x+Math.sin(j*7)*.91,m.y+Math.cos(j*5)*.92,.31,0,7);ctx.fill()}}
   }
   grid();
   if(drag?.type==='arrow')arrow(drag.start,drag.end,'#ffef8c');
   for(const o of admin?r.orders.filter(o=>visible.has(o.country)):[{moves}]){
    for(const m of o.moves){const u=board.units.find(u=>u.id===m.id);if(u){arrow(u,m,admin?u.color:'#fff099');token(u,m,true)}}
   }
   for(const u of board.units)token(u,u);
   if(forming&&anchor){
    ctx.beginPath();ctx.arc(anchor.x,anchor.y,1.9*radius(),0,2*Math.PI);
    ctx.strokeStyle='#ffe097';ctx.lineWidth=2/scale;ctx.stroke()
   }
   if(drag?.type==='box'){const a=drag.start,b=drag.end;ctx.strokeStyle='#fff';ctx.lineWidth=1/scale;ctx.fillStyle='#ffef9629';ctx.fillRect(a.x,a.y,b.x-a.x,b.y-a.y);ctx.strokeRect(a.x,a.y,b.x-a.x,b.y-a.y)}
   ctx.restore()
  }
  function showUnit(u){
   active=u?.id||'';const panel=$('details');panel.innerHTML='';if(!u)return;
   panel.innerHTML='<h3>'+safe(u.name)+'</h3><small>'+safe(name(u.owner))+' · '+u.count+'</small>'+
    (u.armyId?'<p>'+safe(u.armyName)+'</p>'+(canMove(u)?button('selectArmy','Выделить армию'):''):'')+
    (edit?'<button id="unitIcon" class="iconChoice" type="button"></button><label>Название<input maxlength="90" id="unitName" value="'+safe(u.name)+'"></label><label>Принадлежность<select id="owner">'+ownerOptions(u.owner)+'</select></label><div class="row"><label>Численность<input type="number" id="count" min="1" max="10000000" value="'+u.count+'"></label><label>Цвет<input type="color" id="color" value="'+u.color+'"></label></div><label>Портрет<input id="portrait" type="file" accept="image/png,image/jpeg,image/webp"></label><div class="row">'+button('apply','Применить','gold')+button('delete','Убрать')+'</div>'+ (u.portrait?button('removePortrait','Убрать портрет'):'')+(u.count>1?button('split','Разделить отряд'):''):orders&&u.owner===me?button('cancelMove','Отменить перемещение'):'');
   function iconLabel(){
    const i=symbol(u);
    $('unitIcon').innerHTML='<i style="background:'+col(u.color)+'">'+glyph(i)+'</i><span><small>Символ'+(u.portrait?' под портретом':'')+'</small>'+i.title+'</span><b>›</b>'
   }
   if(edit)iconLabel();
   on('unitIcon',()=>chooseSymbol(symbol(u).id,u.color,i=>{
    snapshot();if(i)u.icon=i.id;else delete u.icon;
    iconLabel();roster();draw();if(u.portrait)message('Чтобы увидеть символ, уберите портрет')
   }));
   on('selectArmy',()=>{
    selected=new Set(board.units.filter(v=>v.armyId===u.armyId&&canMove(v)).map(v=>v.id));
    message('Выбрано фишек · '+selected.size);draw()
   });
   on('apply',()=>{
    const count=+$('count').value,n=$('unitName').value.trim();
    if(!Number.isInteger(count)||count<1||count>1e7||!n)return message('Проверьте название и численность');
    snapshot();Object.assign(u,{name:n,count,color:$('color').value,owner:$('owner').value});showUnit(u);draw();roster()
   });
   on('portrait',async e=>{
    const f=e.target.files[0];if(!f)return;
    const pic=await createImageBitmap(f);if(!current()||!board.units.includes(u))return;
    const a=document.createElement('canvas');a.width=a.height=192;
    const size=Math.min(pic.width,pic.height);
    a.getContext('2d').drawImage(pic,(pic.width-size)/2,(pic.height-size)/2,size,size,0,0,192,192);pic.close();
    snapshot();u.portrait=a.toDataURL('image/jpeg',.86);draw();showUnit(u)
   },'onchange');
   on('removePortrait',()=>{snapshot();delete u.portrait;draw();showUnit(u)});
   on('delete',()=>{snapshot();board.units=board.units.filter(x=>x!==u);selected.clear();showUnit();draw();roster()});
   on('split',()=>{
    const count=+prompt('Сколько выделить из '+u.count+'?',Math.floor(u.count/2));
    if(!Number.isInteger(count)||count<1||count>=u.count)return;
    snapshot();u.count-=count;board.units.push({...u,id:uuid(),count,x:u.x>139?u.x-4:u.x+4});showUnit(u);draw();roster()
   });
   on('cancelMove',()=>{const i=moves.findIndex(m=>m.id===u.id);if(i>=0){snapshot();moves.splice(i,1);draw()}});
   if(edit)panel.scrollIntoView({block:'nearest'})
  }
  const canMove=u=>edit||(orders&&u.owner===me);
  function mark(p){
   if(!inside(p))return;
   if(mode==='erase'){
    const i=board.marks.findLastIndex(m=>Math.hypot(m.x-p.x,m.y-p.y)<2.4);if(i>=0)board.marks.splice(i,1)
   }else if(board.marks.length<3000)board.marks.push({...p,kind:mode});
   draw()
  }
  cv.onpointerdown=e=>{
   if(drag)return;const p=pos(e),u=hit(p);
   if(placing&&inside(p)&&e.button===0){
    placing=false;anchor=p;
    $('placeArmy').textContent='Позиция · '+Math.round(p.x)+' / '+Math.round(p.y);
    cv.style.cursor='';draw();return
   }
   cv.setPointerCapture(e.pointerId);
   drag={type:'pan',start:p,end:p,px:e.clientX,py:e.clientY,ox,oy,ptr:e.pointerId,u};
   if(e.button!==0||!inside(p))return;
   if(edit&&mode!=='pick'){
    if(mode==='label'){
     const v=prompt('Подпись на карте');if(v?.trim()){snapshot();board.marks.push({...p,kind:mode,text:v.slice(0,80)});draw()}drag=null
    }else if(mode==='arrow')drag.type='arrow';
    else{drag.type='paint';snapshot();mark(p)}
   }else if((e.shiftKey||$('multi')?.checked)&&!u&&(edit||orders)){drag.type='box'}
   else if(u&&canMove(u)){
    if(e.shiftKey||($('multi')?.checked&&!selected.has(u.id))){
     if(selected.has(u.id))selected.delete(u.id);else selected.add(u.id);drag=null;draw();return
    }
    if(!selected.has(u.id))selected=new Set([u.id]);
    drag.type='move';drag.items=board.units.filter(o=>selected.has(o.id)&&canMove(o)).map(o=>({o,x:displayed(o).x,y:displayed(o).y}));draw()
   }
  };
  cv.onpointermove=e=>{
   const p=pos(e),d=drag,u=hit(p);
   $('coords').textContent=inside(p)?(u?u.name+' · '+name(u.owner)+' · '+u.count:'X '+Math.floor(p.x+1)+'   Y '+Math.floor(p.y+1)):'';
   if(!d||e.pointerId!==d.ptr)return;
   if(!d.moved&&Math.hypot(e.clientX-d.px,e.clientY-d.py)<4)return;
   if(d.type==='move'&&!d.moved)snapshot();
   d.moved=true;
   if(d.type==='pan'){ox=clamp(d.ox+e.clientX-d.px,30-144*scale,area.clientWidth-30);oy=clamp(d.oy+e.clientY-d.py,30-90*scale,area.clientHeight-30)}
   if(d.type==='move'){
    let dx=p.x-d.start.x,dy=p.y-d.start.y;
    const s=d.items;
    dx=clamp(dx,-Math.min(...s.map(i=>i.x)),144-Math.max(...s.map(i=>i.x)));
    dy=clamp(dy,-Math.min(...s.map(i=>i.y)),90-Math.max(...s.map(i=>i.y)));
    for(const {o,x,y} of s){
     let m=edit?o:moves.find(q=>q.id===o.id);
     if(!m){m={id:o.id};moves.push(m)}
     m.x=x+dx;m.y=y+dy
    }
   }
   if(d.type==='paint'&&Math.hypot(d.end.x-p.x,d.end.y-p.y)<.75)return;
   if(d.type==='paint')mark(p);d.end=p;draw()
  };
  cv.onpointerup=cv.onpointercancel=e=>{
   const d=drag;if(!d||e.pointerId!==d.ptr)return;drag=null;
   if(d.type==='box'){
    const a=d.start,b=d.end;
    selected=new Set(board.units.filter(u=>{const p=displayed(u);return canMove(u)&&(p.x-a.x)*(p.x-b.x)<=0&&(p.y-a.y)*(p.y-b.y)<=0}).map(u=>u.id))
   }else if(d.type==='arrow'&&inside(d.end)&&d.moved){snapshot();board.marks.push({...d.start,kind:'arrow',to:d.end})}
   else if(!d.moved&&mode==='pick'){if(!d.u)selected.clear();showUnit(d.u)}
   draw()
  };
  cv.onwheel=e=>{e.preventDefault();if(drag)return;const a=cv.getBoundingClientRect();zoom(Math.exp(-e.deltaY*.0015),e.clientX-a.left,e.clientY-a.top)};
  on('fit',view);on('more',()=>zoom(1.4));on('less',()=>zoom(.714));
  on('hide',()=>{main.querySelector('article').classList.toggle('collapsed')});
  on('grid',e=>{shownGrid=e.target.value;if(edit){snapshot();board.grid=shownGrid}draw()},'onchange');
  function ownerOptions(value){
   return option('','Ведущий',value)+[...new Set([...board.members.map(m=>m.id),...board.units.map(u=>u.owner).filter(Boolean)])].map(id=>option(id,name(id),value)).join('')
  }
  async function action(op,args={}){
   if(busy||!current())return;
   if(forming&&op!=='reinforce')return message('Сначала разместите армию или отмените её добавление');
   busy=true;
   try{await rpc(op,{id,rev:r.rev,...args});if(!current())return;dirty=false;refresh();if(op==='finish')await home();else await enter(id)}finally{busy=false}
  }
  function addUnit(kind,owner,title,count,source,extra={}){
   if(board.units.length>=600)return message('На поле помещается до 600 фишек');
   const p=mid(),i=board.units.length%16;
   const u={...p,x:clamp(p.x+(i%4-1.5)*3.8,2,142),y:clamp(p.y+(Math.floor(i/4)-1.5)*4,2,88),id:uuid(),owner,kind,count,name:title,color:owner?col(country(owner)?.color):'#8b5130'};
   Object.assign(u,extra);if(source)u.source=source;
   snapshot();board.units.push(u);selected=new Set([u.id]);roster();draw();showUnit(u)
  }
  let syncAmounts;
  function roster(){
   syncAmounts?.();
   if(!$('units'))return;
   $('units').innerHTML=board.units.map((u,i)=>'<button id="unit'+i+'"><i style="background:'+col(u.color)+'">'+glyph(symbol(u))+'</i>'+(u.armyName?safe(u.armyName)+' · ':'')+safe(u.name)+' <b>'+u.count+'</b></button>').join('');
   board.units.forEach((u,i)=>on('unit'+i,()=>{const p=displayed(u);scale=Math.max(scale,20);ox=area.clientWidth/2-p.x*scale;oy=area.clientHeight/2-p.y*scale;selected=new Set([u.id]);draw();showUnit(u)}))
  }
  function members(){
   $('countries').innerHTML=states.map((s,i)=>{
    const m=board.members.find(x=>x.id===s.id);
    return '<div class="member"><label><input id="member'+i+'" type="checkbox" '+(m?'checked':'')+'>'+safe(s.name)+'</label><input id="team'+i+'" placeholder="Сторона" maxlength="64" value="'+safe(m?.team)+'"></div>'
   }).join('');
   function changed(){
    const members=states.flatMap((s,i)=>$('member'+i).checked?[{id:s.id,team:$('team'+i).value.trim()}]:[]);
    if(draft){board.members=members;dirty=true;$('force').innerHTML=ownerOptions($('force').value);$('imported').replaceChildren();$('sources').replaceChildren()}
    return members
   }
   if(draft)$('countries').oninput=()=>{
    changed();
    if(forming){
     const owner=$('armyOwner'),value=owner.value;
     owner.innerHTML=option('','Ведущий')+board.members.map(m=>option(m.id,name(m.id))).join('');
     owner.value=board.members.some(m=>m.id===value)?value:'';
     if(owner.value!==value)$('armyColor').value='#8b5130'
    }
   };
   on('grant',()=>{if(dirty)return message('Завершите правку поля перед сменой доступа.');return action('access',{members:changed()})})
  }
  function requests(){
   if(!$('requests'))return;
   $('requests').innerHTML=board.members.map((m,i)=>{
    const o=r.orders.find(x=>x.country===m.id);
    return '<section class="order"><strong>'+safe(name(m.id))+'</strong> <small>'+safe(m.team)+'</small>'+(o?
      '<p>'+safe(o.text||'Приказ без текста')+'</p><label class="check"><input type="checkbox" id="vis'+i+'" '+(visible.has(m.id)?'checked':'')+'>Стрелки · '+o.moves.length+'</label>'+(locked&&o.moves.length?button('accept'+i,'Принять позиции'):''):'<p class="muted">Ожидается приказ</p>')+'</section>'
   }).join('');
   board.members.forEach((m,i)=>{
    on('vis'+i,e=>{if(e.target.checked)visible.add(m.id);else visible.delete(m.id);draw()},'onchange');
    on('accept'+i,()=>{snapshot();for(const q of r.orders.find(x=>x.country===m.id).moves){
     const u=board.units.find(x=>x.id===q.id&&x.owner===m.id);if(u){u.x=q.x;u.y=q.y}
    }visible.delete(m.id);requests();draw()})
   })
  }
  function armyEditor(){
   const panel=$('armyForm');
   if(forming){panel.querySelector('input').focus();return}
   forming=true;
   panel.hidden=false;
   $('newArmy').hidden=true;
   const initial=$('force')?.value??board.members[0]?.id??'';
   const colors=id=>id?col(country(id)?.color):'#8b5130';
   const choices=()=>option('','Ведущий')+board.members.map(m=>option(m.id,name(m.id))).join('');
   panel.innerHTML='<h3>Новая армия</h3>'+
    '<label>Название армии<input id="armyName" maxlength="64" placeholder="Например, Графская дружина"></label>'+
    '<div class="row"><label>Управление<select id="armyOwner">'+choices()+'</select></label>'+
    '<label class="swatch">Цвет<input type="color" id="armyColor"></label></div>'+
    '<small>Новой стране сначала дайте доступ в разделе «Участники и стороны».</small>'+
    '<label>Командир<input id="armyLord" maxlength="90" placeholder="Необязательно"></label>'+
    '<div id="armyRows"></div>'+button('anotherRow','+ Ещё отряд')+button('armyFauna','+ Мегафауна')+
    '<p id="armyTotal"></p>'+button('placeArmy','Указать место на карте')+
    '<p class="muted">'+(draft?'После расстановки сохраните бой.':locked?'Армия появится у игроков при публикации раунда.':'После добавления все участники сразу увидят армию. Приказы сохранятся.')+'</p>'+
    '<div class="row">'+button('discardArmy','Отмена')+button('putArmy',edit?'Разместить':'Ввести в бой','gold')+'</div>';
   const owner=$('armyOwner'),rows=$('armyRows');
   owner.value=board.members.some(m=>m.id===initial)?initial:'';
   $('armyColor').value=colors(owner.value);
   owner.onchange=()=>$('armyColor').value=colors(owner.value);
   function close(){
    forming=false;placing=false;anchor=null;cv.style.cursor='';panel.hidden=true;
    panel.replaceChildren();$('newArmy').hidden=false;draw()
   }
   function count(){
    const items=[...rows.children],total=items.reduce((n,row)=>n+Number(row.querySelector('input[type=number]').value),0);
    $('armyTotal').textContent='Отрядов · '+items.length+'    Бойцов · '+total.toLocaleString('ru-RU');
   }
   function row(){
    if(rows.children.length>=600)return;
    const el=document.createElement('div');el.className='armyRow';
    el.innerHTML='<input aria-label="Название отряда" maxlength="90" placeholder="Название отряда">'+
     '<input aria-label="Численность отряда" type="number" value="25" min="1" max="10000000">'+
     '<button type="button" aria-label="Удалить отряд">×</button>';
    el.querySelector('button').onclick=()=>{el.remove();count()};
    const pick=document.createElement('button'),label=el.querySelector('input');
    pick.type='button';pick.className='rowIcon';pick.setAttribute('aria-label','Символ отряда');
    const update=()=>{
     const i=symbol({name:label.value,icon:el.dataset.icon});
     pick.innerHTML=glyph(i);pick.title=i.title
    };
    pick.onclick=()=>chooseSymbol(el.dataset.icon,$('armyColor').value,i=>{
     el.dataset.icon=i?.id||'';update()
    });
    label.oninput=update;el.prepend(pick);update();
    rows.append(el);count();return el
   }
   rows.oninput=count;row();
   on('anotherRow',()=>row()?.querySelector('input').focus());
   on('armyFauna',()=>chooseSymbol(null,$('armyColor').value,i=>{
    const first=rows.firstElementChild;
    const el=rows.children.length===1&&!first.dataset.kind&&!first.dataset.icon&&!first.querySelector('input').value&&first.querySelector('input[type=number]').value==='25'?first:row();
    if(!el)return;
    el.dataset.icon=i.id;el.dataset.kind='beast';
    const label=el.querySelector('input');label.value=i.title;label.oninput();
    const amount=el.querySelector('input[type=number]');amount.value=1;amount.readOnly=true;count()
   },true));
   on('discardArmy',close);
   on('placeArmy',()=>{
    placing=!placing;cv.style.cursor=placing?'crosshair':'';
    $('placeArmy').textContent=placing?'Нажмите на поле…':'Указать место на карте';
   });
   on('putArmy',async()=>{
    if(busy)return;
    const armyName=$('armyName').value.trim(),lord=$('armyLord').value.trim();
    if(!armyName){$('armyName').focus();return message('Введите название армии')}
    const ownerId=owner.value;
    if(ownerId&&!board.members.some(m=>m.id===ownerId))return message('Сначала добавьте страну в участники боя');
    const group={armyId:uuid(),armyName,owner:ownerId,color:$('armyColor').value};
    const units=[];
    if(lord)units.push({...group,id:uuid(),name:lord,kind:'lord',count:1});
    for(const [i,el] of [...rows.children].entries()){
     const [label,amount]=el.querySelectorAll('input');
     if(!amount.value||!amount.checkValidity()){amount.focus();return message('Проверьте численность отряда')}
     units.push({...group,id:uuid(),name:label.value.trim()||armyName+' '+(i+1),kind:el.dataset.kind||'unit',icon:el.dataset.icon||undefined,count:Number(amount.value)})
    }
    if(!units.length)return message('Добавьте отряд или командира');
    if(board.units.length+units.length>600)return message('На поле помещается до 600 фишек');
    // Pick the closest unused slots on a regular lattice, including near the edges.
    const p=anchor||mid(),slots=[];
    for(let x=2;x<=142;x+=4)for(let y=3;y<=87;y+=4){
     if(board.units.every(u=>(u.x-x)**2+(u.y-y)**2>=14))slots.push({x,y})
    }
    const dist=q=>(p.x-q.x)**2+(p.y-q.y)**2;
    slots.sort((a,b)=>dist(a)-dist(b));
    if(slots.length<units.length)return message('Для этой армии не хватает свободного места');
    units.forEach((u,i)=>Object.assign(u,slots[i]));
    if(edit){
     snapshot();board.units.push(...units);selected=new Set(units.map(u=>u.id));
     mode='pick';$('tool').value='pick';close();showUnit();roster();draw();
     message('Армия выделена. Перетащите любую её фишку для перемещения всей группы.')
    }else{
     await action('reinforce',{units});
     if(alive)message('Армия добавлена. Приём приказов продолжается.')
    }
   });
   $('armyName').focus();panel.scrollIntoView({block:'nearest'})
  }
  function controls(){
   $('actions').innerHTML='<h3>'+safe(r.field.name)+'</h3><small>'+safe(r.field.region)+' · 144 × 90</small>'+
   (r.verdict?'<div class="verdict"><strong>Решение ведущего</strong><p>'+safe(r.verdict)+'</p></div>':'')+
   (admin?draft?'<div class="row">'+button('keep','Сохранить')+button('start','Начать бой','gold')+'</div>':
    locked?'<label>Итог раунда<textarea id="verdict" maxlength="8000" rows="3"></textarea></label>'+button('publish','Опубликовать раунд','gold')+button('unlock','Открыть приём снова'):
    r.phase==='open'?button('lock','Закрыть приём приказов','gold'):'<p>Архив сражения</p>':
    '<p>'+safe(name(me))+' · '+safe(board.members.find(m=>m.id===me)?.team)+'</p>'+
    (orders?'<p class="muted">Тяните свои фишки. Стрелки и текст видны только вам до отправки ведущему.</p>':'<p>Приём закрыт. Ведущий подводит итоги.</p>')+
    '<label>Ваш приказ<textarea rows="4" maxlength="8000" id="orderText" '+(orders?'':'readonly')+'>'+safe(mine.text)+'</textarea></label><small id="sent">'+(mine.sent?'Передан ведущему':'Личный черновик')+'</small>'+
    (orders?'<div class="row">'+button('saveDraft',mine.sent?'Отозвать':'В черновик')+button('submit','Отправить','gold')+'</div>':''))+
   (edit||orders?'<div class="row"><label class="check"><input type="checkbox" id="multi">Группа</label>'+button('undo','↶ Отменить')+'</div>':'');
   $('body').innerHTML=
    (admin&&r.phase!=='finished'?button('newArmy','+ Армия')+'<div id="armyForm" hidden></div>':'')+
    (admin&&r.phase!=='finished'?'<details '+(draft?'open':'')+'><summary>Участники и стороны</summary><div id="countries"></div>'+(draft?'':button('grant','Применить доступ'))+'</details>':'')+
    (admin&&!draft&&r.phase!=='finished'?'<details open><summary>Приказы сторон</summary><div id="requests"></div></details>':'')+
    (edit?'<details open><summary>Расстановка</summary><select aria-label="Страна" id="force">'+ownerOptions(board.members[0]?.id)+'</select>'+button('army','Загрузить армию')+'<div id="sources" class="tools"></div><div id="imported"></div><div class="tools">'+button('unit','+ Отряд')+button('lord','+ Командир')+button('beast','+ Существо')+button('bestiary','Бестиарий · Мегафауна')+'</div></details><details><summary>Местность и разметка</summary><select id="tool">'+Object.entries({pick:'Перемещение',tree:'Лес',rock:'Скалы',water:'Вода',mud:'Болото',grass:'Трава',acid:'Кислота',label:'Подпись',arrow:'Стрелка',erase:'Стереть правку'}).map(([k,v])=>option(k,v)).join('')+'</select></details>':'')+
    '<details><summary>Отряды на поле</summary><div id="units"></div></details>'+
    (admin&&r.phase!=='finished'?'<details><summary>История и завершение</summary>'+button('history','Снимки раундов')+'<div id="snapshots"></div>'+button('finish','Завершить бой','danger')+'</details>':'');
   if($('countries'))members();roster();requests();
   on('newArmy',()=>armyEditor());
   on('tool',e=>mode=e.target.value,'onchange');
   on('keep',()=>action('draft',{board}));
   on('start',()=>action('start',{board}));
   on('lock',()=>action('lock'));
   on('unlock',()=>leave()&&action('unlock'));
   on('publish',()=>action('publish',{board,verdict:$('verdict').value}));
   on('verdict',()=>dirty=true,'oninput');
   on('finish',()=>{if(dirty)return message('Сначала сохраните изменения или опубликуйте итог.');if(confirm('Завершить бой и убрать его у участников?'))return action('finish')});
   on('history',async()=>{
    const {history}=await rpc('history',{id});if(!current())return;
    $('snapshots').innerHTML=history.map(h=>button('snap'+h.rev,'Раунд '+h.round+' · версия '+h.rev)).join('');
    history.forEach(h=>on('snap'+h.rev,()=>confirm('Вернуть расстановку и заново открыть приём приказов? Текущие права останутся.')&&action('restore',{source:h.rev})))
   });
   on('orderText',()=>dirty=true,'oninput');
   async function send(sent){
    if(busy)return;busy=true;
    const text=$('orderText').value,stamp=JSON.stringify(moves);
    try{
     const result=await rpc('order',{id,rev:r.rev,version:orderVersion,sent,text,moves});
     if(!current())return;orderVersion=result.version;
     dirty=text!==$('orderText').value||stamp!==JSON.stringify(moves);
     $('sent').textContent=sent?'Передан ведущему':'Сохранён личный черновик';
     $('saveDraft').textContent=sent?'Отозвать':'В черновик';message($('sent').textContent)
    }finally{busy=false}
   }
   on('submit',()=>send(true));on('saveDraft',()=>send(false));
   on('undo',()=>{
    if(!undo.length)return;
    if(edit){const members=board.members;board=undo.pop();board.members=members;shownGrid=$('grid').value=board.grid}
    else moves.splice(0,moves.length,...undo.pop());
    dirty=true;selected.clear();showUnit();draw();roster()
   });
   for(const kind of ['lord','unit','beast'])on(kind,()=>{
    const label=prompt('Название или имя')?.trim();if(!label)return;
    const n=kind==='unit'?Number(prompt('Численность','25')):1;
    if(Number.isInteger(n)&&n>0&&n<=1e7)addUnit(kind,$('force').value,label.slice(0,90),n)
   });
   on('bestiary',()=>{
    const owner=$('force').value;
    chooseSymbol(null,owner?country(owner)?.color:'#8b5130',i=>addUnit('beast',owner,i.title,1,null,{icon:i.id}),true)
   });
   on('force',()=>{syncAmounts=null;$('sources').replaceChildren();$('imported').replaceChildren()},'onchange');
   on('army',async()=>{
    const owner=$('force').value;if(!owner)return message('Сначала выберите страну');
    syncAmounts=null;$('sources').replaceChildren();$('imported').textContent='Читаю статистику…';
    let a;try{a=await army(owner)}catch(e){if(current())$('imported').replaceChildren();throw e}
    if(!current()||owner!==$('force').value)return;
    const list=a.army.troops.filter(u=>u.count>0);$('sources').replaceChildren();
    const sourceKey=u=>owner+':'+(u.sheet==='Некромантия'?'necro:':'')+u.row;
    const available=u=>u.count-board.units.filter(x=>x.source===sourceKey(u)).reduce((n,x)=>n+x.count,0);
    const refreshAmounts=()=>list.forEach((u,i)=>{
     const free=Math.max(0,available(u)),input=$('amount'+i);
     if(!input)return;
     if(input.max!==String(free)){input.max=free;input.value=free}
     input.disabled=$('troop'+i).disabled=!free;
     $('remain'+i).textContent='Доступно '+free+' из '+u.count
    });
    $('imported').innerHTML=list.map((u,i)=>(!i||(u.sheet||'Армия')!==(list[i-1].sheet||'Армия')?'<h3>'+safe(u.sheet||'Армия')+'</h3>':'')+'<div class="importRow"><strong>'+safe(u.name||u.type)+(u.type&&u.type!==u.name?'<small>'+safe(u.type)+'</small>':'')+'</strong><small>'+safe(u.region)+' · '+safe(u.state)+'</small><small id="remain'+i+'"></small><div class="row"><input id="amount'+i+'" aria-label="Взять из отряда" type="number" min="1">'+button('troop'+i,'Добавить')+'</div></div>').join('')||'<p>Войск нет</p>';
    const sheets=a.sheets||[...new Set(list.map(u=>u.sheet||'Армия'))];
    if(sheets.includes('Некромантия')){
     for(const sheet of sheets){
      const entries=list.filter(u=>(u.sheet||'Армия')===sheet);
      const b=document.createElement('button');
      b.textContent=sheet+' · '+entries.length;b.disabled=!entries.length;
      b.onclick=()=>{
       const first=$('amount'+list.indexOf(entries[0])).closest('.importRow').previousElementSibling;
       first.scrollIntoView({block:'nearest'});$('imported').scrollTop=first.offsetTop-$('imported').offsetTop
      };
      $('sources').append(b)
     }
    }
    syncAmounts=refreshAmounts;refreshAmounts();
    list.forEach((u,i)=>on('troop'+i,()=>{
     const key=sourceKey(u);
     const free=u.count-board.units.filter(x=>x.source===key).reduce((n,x)=>n+x.count,0);
     if(free<=0)return message('Весь отряд уже на поле');
     const count=Number($('amount'+i).value);
     if(!Number.isInteger(count)||count<=0||count>free)return message('Укажите численность от 1 до '+free);
     addUnit('unit',owner,(u.name||u.type||'Отряд').slice(0,90),count,key,{type:u.type||'',category:u.category||''});
     refreshAmounts()
    }))
   })
  }
  async function poll(){
   if(!current())return;
   try{
    const data=await rpc('read',{id,known:r.rev});if(!current())return;
    if(data.rev!==r.rev){
     // New armies never modify existing positions. Keep even unsent local moves and text.
     if(orders&&data.phase==='open'&&data.round===r.round&&data.board.units.length>board.units.length&&
        JSON.stringify({...data.board,units:data.board.units.slice(0,board.units.length)})===JSON.stringify(board)){
      board.units=data.board.units;r.rev=data.rev;roster();draw();message('На поле появилась новая армия')
     }else if((!dirty&&!forming)||!admin&&data.phase==='locked'){await enter(id);return}
     else $('phase').textContent='Данные изменились · обновите бой'
    }else if(!admin&&!busy&&(data.orders[0]?.version??0)>orderVersion){
     if(!dirty&&!drag){await enter(id);return}
     $('phase').textContent='Приказ изменён в другой вкладке · сохраните текст перед обновлением'
    }else if(admin&&JSON.stringify(data.orders)!==JSON.stringify(r.orders)){
     for(const o of data.orders)if(!r.orders.some(v=>v.country===o.country))visible.add(o.country);
     r.orders=data.orders;requests();draw()
    }
   }catch(e){fail(e)}
   if(current())checkTimer=setTimeout(poll,5000)
  }
  const observer=new ResizeObserver(view);observer.observe(area);
  cleanup=()=>{observer.disconnect();clearTimeout(checkTimer);cancelAnimationFrame(frame);for(const img of tiles.values())img?.close?.()};
  controls();view();checkTimer=setTimeout(poll,5000)
 }
 home().catch(fail);
 return {destroy}
}
