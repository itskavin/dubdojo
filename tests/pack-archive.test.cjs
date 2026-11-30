'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const g={window:{},Blob,Uint8Array};vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../pack-archive.js'),'utf8'),g);const A=g.window.PackArchive;
test('archive paths normalize Windows separators, wrappers and dot segments',()=>{
 assert.equal(A.path('./Pack\\Audio/../voice.mp3'),'Pack/voice.mp3');assert.throws(()=>A.path('../../outside'),/escapes/);
});
test('folder import retains relative asset paths and discards macOS resource forks',async()=>{
 const f=Object.assign(new Blob(['voice']),{name:'voice.mp3',webkitRelativePath:'Pack/Audio/voice.mp3'});
 const noise=Object.assign(new Blob(['junk']),{name:'._voice.mp3',webkitRelativePath:'Pack/Audio/._voice.mp3'});
 const z=A.folder([f,noise]);assert.equal(z.names.length,1);assert.equal(await(await z.get('Pack/Audio/voice.mp3')).text(),'voice');assert.equal(await z.get('missing'),null);
});
test('ambiguous normalized duplicate paths are rejected',()=>{
 assert.throws(()=>A.index([['P/a',()=>new Blob()],['./P/a',()=>new Blob()]]),/Duplicate archive path/);
});
test('ZIP signature uses native ZIP reader and normalized entry names',async()=>{
 const z=await A.open(new Blob(['PK\x03\x04']),async()=>({names:['./P\\a.txt'],get:async()=>new Blob(['caption'])}));
 assert.equal(z.names[0],'P/a.txt');assert.equal(await(await z.get('P/a.txt')).text(),'caption');
});
test('native DubDojo packs still import from a wrapper folder with video and backing',async()=>{
 const clips=new Map(),g={Blob,Uint8Array,TextEncoder,TextDecoder,Response,DecompressionStream,
  uid:p=>p+Math.random().toString(36).slice(2),store:{get:()=>[],set(){}},ROUTES:{},navigator:{},
  document:{addEventListener(){}},toast(){},db:{putClip:async(pack,id,rec)=>clips.set(pack+'|'+id,rec)}};
 g.window=g;vm.createContext(g);
 for(const file of ['pack-archive.js','choicer-pack.js','scenes.js'])vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'..',file),'utf8'),g);
 const D=g.DubStudio,body={format:'dubdojo-pack',scene:{title:'Native',source:{kind:'file',name:'video.mp4'},lines:[{id:'line',start:0,end:1,speaker:'person',text:'Hi'}],chars:{person:{name:'Person'}}},backing:'backing.m4a'};
 const zip=await D.makeZip([{name:'Wrapper/dubpack.json',data:JSON.stringify(body)},{name:'Wrapper/video.mp4',data:new Blob(['video'])},{name:'Wrapper/backing.m4a',data:new Blob(['backing'])}]);
 let count=0;const sc=await D.importPackFile(zip,()=>count++);
 assert.ok(sc);assert.equal(sc.title,'Native');assert.equal(sc.lines.length,1);assert.equal(count,1);
 const rec=clips.get('video|'+sc.id);assert.equal(await rec.blob.text(),'video');assert.equal(rec.backing.type,'audio/mp4');
});
