// From repository root: node worker/tests/build-pilot.mjs <private output folder>
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
const {build}=createRequire(import.meta.url)('esbuild');
const out=resolve(process.argv[2]);
const bundle=async (entry,plugins=[]) => (await build({entryPoints:[entry],bundle:true,format:'esm',target:'es2022',write:false,minify:true,plugins})).outputFiles[0].text;
const data={html:readFileSync('worker/tests/pilot.html','utf8'),css:readFileSync('assets/battles.css','utf8'),client:await bundle('worker/tests/pilot-client.js')};
const assets={name:'pilot-files',setup(b){
 b.onResolve({filter:/pilot-assets\.js$/},()=>({path:'assets',namespace:'pilot'}));
 b.onLoad({filter:/.*/,namespace:'pilot'},()=>({contents:JSON.stringify(data),loader:'json'}))
}};
writeFileSync(resolve(out,'pilot.mjs'),await bundle('worker/tests/pilot.js',[assets]));
