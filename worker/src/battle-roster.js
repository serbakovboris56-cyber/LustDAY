// Battle import is read-only. Keep source row numbers stable for partial deployments.
import { parseArmy } from './army.js';

export async function battleRoster(get) {
  const meta = await get('?fields=sheets(properties(title))');
  const titles = meta.sheets.map(s => s.properties.title);
  const sources = [
    {title:'Армия', range:'C15:O64'},
    {title:'Некромантия', range:'B16:K45'}
  ].filter(s => titles.includes(s.title));
  if (!sources.length) throw Error('Не найдены листы «Армия» и «Некромантия».');
  const query = sources.map(s=>'ranges='+encodeURIComponent("'"+s.title+"'!"+s.range)).join('&');
  const data = await get('/values:batchGet?'+query+'&valueRenderOption=UNFORMATTED_VALUE');
  const troops = sources.flatMap(({title},i)=>{
    const rows=data.valueRanges[i].values||[];
    if(title==='Армия'){
      return parseArmy([rows]).army.troops.map(({name,type,row,count,region,state})=>({name,type,row,count,region,state,sheet:title}));
    }
    return rows.slice(0,30).map(([name,type,count,region,state,,,,,category],j)=>({
      row:16+j,name:String(name||type||'').trim(),type:String(type||''),count:Number(count),
      region:String(region||''),state:String(state||''),category:String(category||''),sheet:title
    }));
  }).filter(u=>(u.name||u.type)&&Number.isInteger(u.count)&&u.count>0);
  return {ok:true,army:{troops},sheets:sources.map(s=>s.title)};
}
