'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const context = { window: {}, Blob, DOMException };
vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname, '../choicer-pack.js'), 'utf8'), context);
const C = context.window.ChoicerPack;
const ini = d => '[data]\n' + Object.entries(d).map(([k,v])=>k+'='+JSON.stringify(v)).join('\n');
const archive = files => ({ names: Object.keys(files), get: async(n,type='')=>Object.hasOwn(files,n)?new Blob([files[n]],{type}):null });
const pack = (extra={})=>archive({'P/_pack_info.cfg':ini({title:'Variant'}),'P/dub_video.webm':'video','P/a.mp3':'voice','P/a.cfg':ini({caption:'Hello',dub_timestamps:[1],dub_characters:['A']}),...extra});

test('Godot leading-zero numbers, timecodes, typed arrays, comments and trailing commas',()=>{
 const d=C.parseINI('[data]\ncaption="literal ; # text" ; comment\ndub_timestamps=[00.180, 01:02.500, "1:03.5",]\ndub_characters=PackedStringArray(\n"A", "B",\n)\nauthors=Array[String](["Maker",])\nunused=Vector2(0,1)\nreadme="Done"');
 assert.equal(d.caption,'literal ; # text');assert.equal(JSON.stringify(d.dub_timestamps),'[0.18,62.5,"1:03.5"]');
 assert.equal(JSON.stringify(d.dub_characters),'["A","B"]');assert.equal(JSON.stringify(d.authors),'["Maker"]');assert.equal(d.readme,'Done');
});
test('INI reader supports root data, BOM/CRLF, Unicode escapes and rejects code execution',()=>{
 const d=C.parseINI('\uFEFFtitle="\\u0041"\r\ndub_timestamps=PoolRealArray(00.123)\r\ncaption="Multi\r\nline"');
 assert.equal(d.title,'A');assert.equal(d.caption,'Multi\nline');assert.equal(d.dub_timestamps[0],0.123);
 assert.throws(()=>C.parseINI('[data]\ncaption=process.exit()'),/Invalid caption/);
 assert.throws(()=>C.parseINI('[data]\ncaption="\\q"'),/invalid escape/);
});
test('time parser accepts seconds and clock strings but rejects invalid clocks',()=>{
 for(const [v,want] of [['00.180',0.18],['01:02.500',62.5],['1:02:03.25',3723.25],['0:00',0],[5,5]])assert.equal(C.time(v),want);
 for(const v of ['1:60','bad',-1,null,{},Infinity])assert.equal(Number.isNaN(C.time(v)),true);
});
test('CFG scripts plus plain TXT caption overrides and multiple-character labels',async()=>{
 const p=await C.read(pack({'P/a.txt':'Actual plain-text caption','P/a.cfg':'[data]\ncaption="Old"\ndub_timestamps=[00:01, "00:02"]\ndub_characters=["A","B"]'}));
 assert.deepEqual(Array.from(p.refs,r=>[r.start,r.speaker,r.text]),[[1,'A','Actual plain-text caption'],[2,'B','Actual plain-text caption']]);
});
test('JSON metadata, nested assets, case-insensitive paths and extensionless images',async()=>{
 const p=await C.read(archive({'P/_pack_info.json':JSON.stringify({title:'JSON',authors:'Author',icon:'Art/Icon'}),
  'P/scene.MKV':'video','P/Scripts/a.json':JSON.stringify({caption:'Hello',audio:'../Audio/A.WAV',image:'../Art/Face',dub_timestamps:['00:01.5']}),
  'P/Audio/A.WAV':'audio','P/Art/Face.JPG':'image','P/Art/Icon.PNG':'icon'}));
 assert.equal(p.title,'JSON');assert.equal(p.authors,'Author');assert.equal(p.refs[0].start,1.5);assert.ok(p.refs[0].image);assert.ok(p.icon);
});
test('voice-only audio folders work without any configuration or timestamps',async()=>{
 const p=await C.read(archive({'Voices/02_line.OGG':'a','Voices/01_line.WAV':'b','Voices/01_line.txt':'Say this','Voices/_pack_filler_image.png':'image'}));
 assert.equal(p.practice,true);assert.equal(p.video,null);assert.equal(p.refs[0].text,'Say this');assert.equal(p.refs.length,2);assert.ok(p.refs[0].image);
});
test('untimed clips are included as labeled voice practice, not silently dropped',async()=>{
 const p=await C.read(pack({'P/b.ogg':'second clip'}));
 assert.equal(p.practice,true);assert.equal(p.refs.length,2);assert.match(p.notes[0],/no scene timestamp/);
});
test('filename timestamps support legacy clips without metadata',async()=>{
 const p=await C.read(archive({'P/dub_video.ogv':'video','P/07_MyClip_44-048.mp3':'voice'}));
 assert.equal(p.practice,false);assert.equal(p.refs[0].start,44.048);
});
test('separate pack roots are detected and selectable without mixing their assets',async()=>{
 const z=archive({'A/_pack_info.ini':ini({title:'A'}),'A/a.ogg':'a','B/_pack_info.cfg':ini({title:'B'}),'B/b.wav':'b'});
 assert.equal(C.listPacks(z).length,2);await assert.rejects(C.read(z),/several packs/);
 const p=await C.read(z,{root:'B/'});assert.equal(p.title,'B');assert.equal(p.refs.length,1);assert.equal(p.refs[0].text,'b');
});
test('video + subtitle bundle retains exact subtitle windows and source audio',async()=>{
 context.window.DubStudio={parseSubs:()=>[{start:1,end:2,text:'Hello',speaker:'Named'}]};
 const p=await C.read(archive({'Scene/clip.mp4':'video','Scene/script.vtt':'WEBVTT'}));
 assert.equal(p.useVideoAudio,true);assert.equal(p.refs[0].end,2);assert.equal(p.refs[0].speaker,'Named');assert.equal(p.refs[0].file,null);
});
test('customization-only assets and ambiguous scene videos have specific errors',async()=>{
 await assert.rejects(C.read(archive({'Player/player.png':'image','Player/config_player.json':'{}'})),/artwork alone cannot be dubbed/);
 await assert.rejects(C.read(archive({'P/a.mp4':'v','P/b.mp4':'v','P/a.ogg':'a'})),/Several videos/);
});

test('multiple subtitle languages can be selected without changing timestamps',async()=>{
 context.window.DubStudio={parseSubs:text=>[{start:1,end:2,text,speaker:'Named'}]};
 const z=archive({'Scene/video.mp4':'video','Scene/english.srt':'English','Scene/japanese.srt':'Japanese'});
 await assert.rejects(C.read(z),/Several subtitle/);
 const p=await C.read(z,{subtitle:'Scene/japanese.srt'});assert.equal(p.refs[0].text,'Japanese');assert.equal(p.refs[0].start,1);
});
