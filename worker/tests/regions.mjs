import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
import {MAX_REGIONS, regionLayout, expandRegionRequests} from '../src/regions.js';
import {applyEffects} from '../src/effects.js';

const region = i => ({name: `Земля ${i}`, type: 'Город', estates: [i, 0, 0, 0, 0], loyalty: [50, 50, 50, 50, 50], buildings: ''});
const raw = n => [...Array.from({length: n}, (_, i) => i < 19 ? [region(i).name] : []), ['И Т О Г О   П О   Г О С У Д А Р С Т В У'], ['ВСЕГО', '', 100]];
const server = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const inputsData = new Function('MAX_REGIONS', 'ESTATE_KEYS', 'HttpError', server.match(/function inputsData\([\s\S]*?\n\}/)[0] + ';return inputsData;')(MAX_REGIONS, [0,1,2,3,4], Error);

test('expanded sheet includes nineteenth region, excludes totals and keeps empty slots', () => {
  for (const capacity of [18, 20, 50]) {
    const layout = regionLayout(raw(capacity));
    assert.equal(layout.capacity, capacity);
    assert.equal(layout.rows.length, capacity);
    assert.equal(layout.rows.filter(r => r[0]).length, Math.min(19, capacity));
  }
  assert.throws(() => regionLayout([['Столица']]), /итоговый блок/);
});

test('saving 31 and 50 regions preserves tail, clears removed input rows and never writes formulas or totals', () => {
  for (const n of [19, 31, 50]) {
    const result = inputsData({regions: Array.from({length:n}, (_,i)=>region(i))}, 50);
    assert.deepEqual(result.map(x=>x.range), ["'Регионы'!A4:B53", "'Регионы'!D4:M53", "'Регионы'!R4:R53"]);
    assert.equal(result[0].values[n-1][0], `Земля ${n-1}`);
    assert.equal(result[1].values[n-1][0], n-1);
    assert.equal(result[0].values.length, 50);
    if(n < 50) assert.deepEqual(result[0].values[n], ['', '']);
  }
  assert.throws(()=>inputsData({regions:Array.from({length:51},(_,i)=>region(i))},50), /50/);
  assert.throws(()=>inputsData({regions:Array.from({length:19},(_,i)=>region(i))},18), /Недостаточно/);
});

test('verdict can add region 31 and 50, refuses 51 without silently dropping existing regions', () => {
  for (const count of [30, 49, 50]) {
    const input={regions:Array.from({length:count},(_,i)=>region(i)),regionCapacity:50};
    const out=applyEffects(input,[{kind:'region',name:'Новая земля'}]);
    assert.equal(out.inputs.regions.length,Math.min(count+1,50));
    assert.equal(out.warnings.some(w=>w.includes('не добавлен')),count===50);
    assert.equal(input.regions.length,count);
  }
});

test('editor Add Region permits 19th through 50th rows and blocks only above 50',()=>{
  const source=readFileSync(new URL('../../assets/app.js',import.meta.url),'utf8');
  const body=source.slice(source.indexOf('if (e.target.id === "addRegion")'),source.indexOf('if (e.target.closest("[data-del-region]"))'));
  for(const count of [18,19,30,49,50]){
    let added=0; const msg={textContent:''};
    const rows={children:{length:count},insertAdjacentHTML(){added++}};
    new Function('e','$','statsInputs','regionRowHTML',body)({target:{id:'addRegion'}},s=>s==='#regionRows'?rows:msg,{regionCapacity:20},()=>'<tr></tr>');
    assert.equal(added,count<50?1:0);
  }
});

test('expansion inserts within the summed block and clears copied names, population, loyalty and buildings',()=>{
  const requests=expandRegionRequests(1,20);
  assert.deepEqual(requests[0].insertDimension.range,{sheetId:1,dimension:'ROWS',startIndex:22,endIndex:52});
  assert.equal(requests[1].copyPaste.source.startRowIndex,52);
  assert.deepEqual(requests.slice(2).map(x=>[x.repeatCell.range.startColumnIndex,x.repeatCell.range.endColumnIndex]),[[0,2],[3,13],[17,18]]);
  assert.deepEqual(expandRegionRequests(1,50),[]);
});

test('turn engine distributes population to all 50 regions, excluding totals and estates without growth',()=>{
  const context=vm.createContext({});
  vm.runInContext(readFileSync(new URL('../../engine/Код.gs',import.meta.url),'utf8'),context);
  const data=Array.from({length:50},(_,i)=>[`Земля ${i}`,'Город',110,100,10,0,0,0]);
  data.push(['И Т О Г О   П О   Г О С У Д А Р С Т В У'],['ВСЕГО','',5500,5000,500,0,0,0]);
  const writes=[];
  const reg={getMaxRows:()=>1000,getRange(r,c,n=1,w=1){return {
    getValues:()=>Array.from({length:n},(_,i)=>Array.from({length:w},(_,j)=>data[r-4+i]?.[c-1+j]??'')),
    setValues:vals=>writes.push({row:r,values:Array.from(vals[0])}),
  }}};
  context.distributePopGrowthToRegions(reg,50,[false,true,false,false,false]);
  assert.equal(writes.length,50);
  assert.equal(writes.at(-1).row,53);
  assert.deepEqual(writes.at(-1).values,[101,10,0,0,0]);
  assert.equal(writes.reduce((n,x)=>n+x.values[0]-100,0),50);
});

test('real engine call refuses old engine before mutating expanded states, permits capable engine and legacy states',async()=>{
  const updatedServer=readFileSync(new URL('../src/index.js',import.meta.url),'utf8');
  const code=updatedServer.match(/async function engineCall\([\s\S]*?\n\}/)[0];
  for(const [count,capable] of [[19,false],[50,true],[18,false]]){
    const calls=[];
    const engineCall=new Function('engineConfig','sheetsFetch','regionLayout','HttpError','fetch',code+';return engineCall;')(
      async()=>({url:'https://test.invalid',secret:'test-only'}),
      async()=>({values:[...Array.from({length:50},(_,i)=>i<count?[`Земля ${i}`]:[]),['И Т О Г О   П О   Г О С У Д А Р С Т В У']]}),
      regionLayout,Error,async(url,request)=>{
        const q=JSON.parse(request.body);calls.push(q.action);
        return {text:async()=>JSON.stringify({ok:true,expandedRegions:capable})};
      });
    if(count>18&&!capable){
      await assert.rejects(engineCall({}, {action:'apply',sheetId:'test'}),/ход не применён/);
      assert.deepEqual(calls,['ping']);
    }else{
      assert.equal((await engineCall({}, {action:'apply',sheetId:'test'})).ok,true);
      assert.deepEqual(calls,count>18?['ping','apply']:['apply']);
    }
  }
});
