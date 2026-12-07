// Все планы рисуются в координатах 144 × 90. Один и тот же участок
// совпадает в миниатюре, на обзорной карте и на стыке соседних тайлов.
const palettes={
 snow:['b2c6d2','f2f7fc','6b8a9d','c6edf6','7698ab','ddeaf6'],
 tundra:['706e55','b9b087','424c36','89884e','334a50','77908a'],
 taiga:['605836','acaa60','152f28','577444','18383b','548581'],
 forest:['777346','b7c875','223e1f','789541','235057','669692'],
 jungle:['435635','9aa751','103424','529447','153d3c','469780'],
 meadow:['829049','d0d675','375826','90ab43','27596b','73ac9f'],
 steppe:['997646','dbbf76','585523','a59c44','35585d','8fafa0'],
 desert:['be864a','f6d799','515431','81913b','236063','65b2a4']
};
const rgb=s=>s.match(/../g).map(n=>parseInt(n,16));
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>x*x*(3-2*x);
function random(seed){
 return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
}
function noise(seed){
 const rnd=random(seed), values=Float32Array.from({length:65536},rnd);
 return (x,y)=>{
  const i=Math.floor(x),j=Math.floor(y),a=smooth(x-i),b=smooth(y-j);
  let n=((i+257*j)&65535);
  return (values[n]*(1-a)+values[(n+1)&65535]*a)*(1-b)+(values[(n+257)&65535]*(1-a)+values[(n+258)&65535]*a)*b
 }
}
const cache=new WeakMap();
function model(field){
 if(cache.has(field))return cache.get(field);
 const {seed,paths,biome}=field;
 const n=noise(seed),rnd=random(seed+91),pal=palettes[biome].map(rgb),objects=[];
 // Растровое поле расстояний до русел и гребней в четвертях клетки.
 const grids={};
 for(const [type,r,...p] of paths){
  const grid=grids[type]??=new Float32Array(580*364);
  for(let k=0;k<p.length-2;k+=2){
   const [x,y,u,v]=p.slice(k,k+4),dx=u-x,dy=v-y;
   for(let j=Math.max(0,Math.floor((Math.min(y,v)-r)*4));j<Math.min(364,(Math.max(y,v)+r)*4+1);j++)
   for(let i=Math.max(0,Math.floor((Math.min(x,u)-r)*4));i<Math.min(580,(Math.max(x,u)+r)*4+1);i++){
    const a=i/4-x,b=j/4-y,f=clamp((a*dx+b*dy)/(dx*dx+dy*dy||1)),idx=j*580+i;
    grid[idx]=Math.max(grid[idx],1-Math.sqrt((a-f*dx)**2+(b-f*dy)**2)/r)
   }
  }
 }
 function layer(g,x,y){
  if(!g)return 0;
  const X=Math.max(0,Math.min(577,x*4)),Y=Math.max(0,Math.min(362,y*4)),a=X|0,b=Y|0,i=b*580+a;
  return (g[i]*(1-X+a)+g[i+1]*(X-a))*(1-Y+b)+(g[i+580]*(1-X+a)+g[i+581]*(X-a))*(Y-b)
 }
 const density=biome==='jungle'?1.6:biome==='tundra'?.48:1;
 for(let j=0;j<95;j++)for(let i=0;i<150;i++){
  let x=i+rnd()-.5,y=j+rnd()-.5;
  const g=layer(grids.t,x,y),r=layer(grids.r,x,y),h=layer(grids.m,x,y),ice=layer(grids.i,x,y);
  if(layer(grids.w,x,y)>.08)continue;
  let kind='',size;
  if(rnd()<r*1.6){kind='stone';size=.45+rnd()*1.48}
  else if(rnd()<density*(g*1.2+.002)){kind='crown';size=(.5+rnd()*.86)*(biome==='tundra'?.61:1)}
  else if(rnd()<h*.6){kind='reed';size=.26+rnd()*.36}
  else if(biome==='snow'&&rnd()<ice){kind='ice';size=.4+rnd()*1.3}
  else if(rnd()<.017){kind='stone';size=.13+rnd()*.27}
  if(kind)objects.push({x,y,kind,size,seed:(rnd()*1e8)|0})
 }
 const m={n,pal,grids,layer,objects};cache.set(field,m);return m
}
function object(c,o,pal,biome){
 const {x,y,size,kind,seed}=o,r=random(seed);
 c.save();c.translate(x,y);c.scale(size,size);
 if(kind==='reed'){
  c.strokeStyle='#705d31';c.lineWidth=.09;c.beginPath();
  for(let i=0;i<9;i++){c.moveTo(0,0);c.lineTo(r()*2-1,-r()*1.5)}c.stroke();c.restore();return
 }
 const tree=kind==='crown',ice=kind==='ice',pine=biome==='taiga';
 const tint=tree&&r()<.13&&['taiga','forest'].includes(biome);
 const dark=tree?(tint?[86,54,24]:pal[2]):ice?[115,150,171]:biome==='desert'?[100,59,36]:[54,51,44];
 const light=tree?(tint?[196,130,47]:pal[3]):ice?[236,246,254]:biome==='desert'?[210,155,102]:[163,153,131];
 const shade=t=>'rgb('+mix(dark,light,clamp(t)).map(Math.round).join(',')+')';
 const v=r()*.32;
 c.fillStyle='#10141251';c.beginPath();c.ellipse(.36,.45,1.13,.92,.68,0,7);c.fill();
 c.rotate(r()*6.28);
 const shape=(x,y,rad,N,lobes)=>{
  c.beginPath();for(let i=0;i<N;i++){
   let a=6.283*i/N,d=rad*(.78+r()*.3)*(lobes&&i%2?.69:1);c.lineTo(x+Math.cos(a)*d,y+Math.sin(a)*d)
  }c.closePath()
 };
 shape(0,0,1,tree?42:8,tree&&pine);
 c.lineWidth=.06;c.strokeStyle=ice?'#526c8999':'#1a190eb0';c.fillStyle=shade(v);c.fill();c.stroke();
 if(tree){
  for(let j=0;j<11;j++){
   let a=j*2.4,d=j<8?.64:.2,xx=Math.sin(a)*d,yy=Math.cos(a)*d;
   shape(xx,yy,.39,16,true);
   c.fillStyle=shade(.15+v+r()*.39+j*.018);c.fill();
   c.fillStyle=shade(.6+v+r()*.24);
   for(let k=0;k<5;k++)c.fillRect(xx+r()*.38-.2,yy+r()*.35-.21,.074,.06)
  }
 }else{
  shape(-.09,-.13,.79,7,false);c.fillStyle=shade(.4+v);c.fill();c.stroke();
  shape(-.18,-.16,.5,5,false);c.fillStyle=shade(.7+v);c.fill()
 }
 c.restore()
}
export function terrain(field,width=1440,tile=null){
 const scale=width/144,sw=tile?width/6:width,sh=tile?width*5/32:width*5/8;
 const x0=tile?tile[0]*24:0,y0=tile?tile[1]*22.5:0;
 const c=document.createElement('canvas');c.width=sw;c.height=sh;
 const ctx=c.getContext('2d'),img=ctx.createImageData(sw,sh),data=img.data;
 const {n,pal,grids:g,layer,objects}=model(field),frozen=field.biome==='snow',salt=field.biome==='desert';
 const [lo,hi,,,deep,shoal]=pal;
 for(let j=0,k=0;j<sh;j++)for(let i=0;i<sw;i++,k+=4){
  const x=x0+i/scale,y=y0+j/scale;
  let a=n(x*.17,y*.17),b=n(x*.59,y*.59),f=n(x*2,y*2),grain=n(x*13,y*13);
  const X=x+(n(x*.23,y*.23)-.5)*3.5+(f-.5)*.7,Y=y+(n(y*.23,x*.23)-.5)*3.5+(b-.5)*.85;
  const wet=layer(g.m,X,Y),water=Math.max(layer(g.w,X,Y),wet*(b*.8+a*.7)-.27);
  const hills=layer(g.h,X,Y),dune=layer(g.d,X,Y),ridge=layer(g.r,X,Y),wood=layer(g.t,X,Y),ice=layer(g.i,X,Y);
  let dark=lo,light=hi,t=clamp(n(x*.059,y*.059)*.49+a*.32+b*.19);
  let value=(grain-.5)*29+(f-.5)*15+(b-.5)*13+(a-.5)*11-wood*40-wet*39-ridge*42;
  if(hills||dune){
   value+=hills*26+Math.sin(dune*7)*23-(hills>0&&hills*6%1<.065?12:0)
  }
  if(ice>.1){dark=salt?[180,154,126]:[121,158,182];light=salt?[253,240,209]:[237,250,255];t=.65+a*.27;value-=Math.abs(n(x*.6,y*.6)-.5)<.021?31:0}
  if(water>.035){
   dark=deep;light=shoal;t=clamp(1-water+a*.19);
   value=(grain-.5)*12+(n(x*1.7,y*9)-.5)*15+(frozen?23:0)+(water<.12?25:0)
  }else if(water>0)value-=25;
  for(let m=0;m<3;m++)data[k+m]=dark[m]+(light[m]-dark[m])*t+value;
  data[k+3]=255
 }
 ctx.putImageData(img,0,0);ctx.setTransform(scale,0,0,scale,-x0*scale,-y0*scale);
 const rnd=random(field.seed+7);
 for(let i=0;i<17000;i++){
  const x=rnd()*144,y=rnd()*90;
  if(x<x0-.5||y<y0-.5||x>x0+sw/scale+.5||y>y0+sh/scale+.5)continue;
  ctx.fillStyle=i%3?'#3328152b':'#fff6bb59';
  ctx.fillRect(x,y,.06+(i%6)*.024,.065);
  if(i%4===0){ctx.fillRect(x+.09,y+.1,.08,.05);ctx.fillRect(x-.06,y+.08,.055,.06)}
 }
 for(const o of objects)if(o.x>x0-4&&o.y>y0-4&&o.x<x0+sw/scale+4&&o.y<y0+sh/scale+4)object(ctx,o,pal,field.biome);
 return c
}
