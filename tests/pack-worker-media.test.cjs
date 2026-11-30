'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

// Optional real-codec integration check. Needs ffmpeg and the pinned @ffmpeg/core UMD files.
const coreDir = process.env.DUBDOJO_FFMPEG_CORE_DIR;
test('real worker converts every supported audio format and falls back when the primary CDN fails', { skip: !coreDir }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dubdojo-media-'));
  const savedSelf = global.self;
  global.self = { location: { href: 'file://' + path.resolve(coreDir, 'ffmpeg-core.js') } };
  try {
    const createCore = require(path.resolve(coreDir, 'ffmpeg-core.js'));
    const bytes = ext => fs.readFileSync(path.resolve(coreDir, 'ffmpeg-core.' + ext));
    const ffmpeg = args => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'pipe' });
    const videoFile = path.join(dir, 'video.mp4');
    ffmpeg(['-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoFile]);
    for (const [ext, codec] of [['mp3', 'libmp3lame'], ['ogg', 'libvorbis'], ['wav', 'pcm_s16le'], ['opus', 'libopus'], ['m4a', 'aac'], ['flac', 'flac'], ['aac', 'aac'], ['aiff', 'pcm_s16be'], ['wma', 'wmav2']]) {
      const file = path.join(dir, 'voice.' + ext);
      ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5', '-c:a', codec, file]);
      const voice = new Blob([fs.readFileSync(file)]), messages = [], downloads = [];
      const context = { Blob, URL, Uint8Array, Response, createFFmpegCore: createCore, importScripts() {},
        fetch: async url => {
          downloads.push(url);
          if (url.includes('jsdelivr')) throw new Error('Primary CDN unavailable');
          return new Response(bytes(url.endsWith('.wasm') ? 'wasm' : 'js'));
        },
        postMessage: message => messages.push(message),
      };
      vm.createContext(context);
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../pack-worker.js'), 'utf8'), context);
      await context.onmessage({ data: {
        video: { name: 'input.mp4', blob: new Blob([fs.readFileSync(videoFile)]) },
        clips: [{ name: 'voice.' + ext, blob: voice }], refs: [{ file: 'voice.' + ext, start: 0 }], backing: voice,
      } });
      const result = messages.find(m => m.op === 'done');
      assert.ok(result, ext + ': ' + JSON.stringify(messages.at(-1)));
      assert.ok(downloads.some(url => url.includes('unpkg')), ext + ': CDN fallback');
      assert.ok(result.lengths['voice.' + ext] > 0, ext + ': line duration');
      assert.equal(result.backing.type, 'audio/mp4');
      // Inspect actual media output rather than only trusting the worker's MIME label.
      for (const [name, blob, expected] of [['scene.mp4', result.video, 'h264'], ['backing.m4a', result.backing, 'aac']]) {
        const output = path.join(dir, name); fs.writeFileSync(output, Buffer.from(await blob.arrayBuffer()));
        const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'json', output]));
        assert.ok(probe.streams.some(s => s.codec_name === expected), ext + ': ' + expected + ' output');
      }
    }
  } finally {
    global.self = savedSelf;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real worker creates image-based practice scenes and accepts subtitle-only silent video', { skip: !coreDir }, async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dubdojo-practice-')), savedSelf=global.self;
  global.self={location:{href:'file://'+path.resolve(coreDir,'ffmpeg-core.js')}};
  try {
    const createCore=require(path.resolve(coreDir,'ffmpeg-core.js'));
    const ffmpeg=args=>execFileSync('ffmpeg',['-v','error','-y',...args]);
    const voice=path.join(dir,'voice.wav'), image=path.join(dir,'image.png'), video=path.join(dir,'video.mp4');
    ffmpeg(['-f','lavfi','-i','sine=duration=0.2','-c:a','pcm_s16le',voice]);
    ffmpeg(['-f','lavfi','-i','color=c=red:s=64x64','-frames:v','1','-threads','1',image]);
    ffmpeg(['-f','lavfi','-i','color=c=blue:s=160x90:r=10:d=1','-c:v','libx264',video]);
    const run=async data=>{
      const messages=[], g={Blob,URL,Uint8Array,Response,createFFmpegCore:createCore,importScripts(){},
        fetch:async url=>new Response(fs.readFileSync(path.resolve(coreDir,'ffmpeg-core.'+(url.endsWith('.wasm')?'wasm':'js')))),postMessage:m=>messages.push(m)};
      vm.createContext(g);vm.runInContext(fs.readFileSync(path.join(__dirname,'../pack-worker.js'),'utf8'),g);
      await g.onmessage({data});const out=messages.find(m=>m.op==='done');assert.ok(out,JSON.stringify(messages.at(-1)));return out;
    };
    const practice=await run({practice:true,video:null,clips:[{name:'voice.wav',blob:new Blob([fs.readFileSync(voice)])}],
      refs:Array.from({length:17},(_,i)=>({file:'voice.wav',start:null,image:i%2?'image.png':null})),
      images:[{name:'image.png',blob:new Blob([fs.readFileSync(image)])},{name:'bad.png',blob:new Blob(['not an image'])}]});
    assert.equal(practice.starts.length,17);assert.equal(practice.starts[0],0.6);assert.ok(practice.starts[16]>practice.ends[15]);
    assert.ok(practice.video.size>0);assert.match(practice.notes.join(' '),/unsupported clip image/);
    const subtitle=await run({video:{name:'scene.mp4',blob:new Blob([fs.readFileSync(video)])},clips:[],refs:[{file:null,start:0.1,end:0.8}],useVideoAudio:true});
    assert.equal(subtitle.starts[0],0.1);assert.equal(subtitle.ends[0],0.8);assert.ok(subtitle.video.size>0);
  } finally {global.self=savedSelf;fs.rmSync(dir,{recursive:true,force:true});}
});

test('real worker accepts common video containers including Theora, VP8 and MPEG variants', {skip:!coreDir},async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dubdojo-video-')),savedSelf=global.self;
 global.self={location:{href:'file://'+path.resolve(coreDir,'ffmpeg-core.js')}};
 try{
  const createCore=require(path.resolve(coreDir,'ffmpeg-core.js'));
  execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=duration=0.2',path.join(dir,'voice.wav')]);
  for(const [ext,codec] of [['ogv','libtheora'],['webm','libvpx'],['mkv','libx264'],['mov','libx264'],['avi','mpeg4'],['mpg','mpeg2video'],['wmv','wmv2'],['flv','flv']]){
   const input=path.join(dir,'input.'+ext);execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=blue:s=160x96:r=25:d=1','-c:v',codec,input]);
   const messages=[],g={Blob,URL,Uint8Array,Response,createFFmpegCore:createCore,importScripts(){},fetch:async url=>new Response(fs.readFileSync(path.resolve(coreDir,'ffmpeg-core.'+(url.endsWith('.wasm')?'wasm':'js')))),postMessage:m=>messages.push(m)};
   vm.createContext(g);vm.runInContext(fs.readFileSync(path.join(__dirname,'../pack-worker.js'),'utf8'),g);
   await g.onmessage({data:{video:{name:'input.'+ext,blob:new Blob([fs.readFileSync(input)])},clips:[{name:'voice.wav',blob:new Blob([fs.readFileSync(path.join(dir,'voice.wav'))])}],refs:[{file:'voice.wav',start:0.1}]}});
   const result=messages.find(m=>m.op==='done');assert.ok(result,ext+': '+JSON.stringify(messages.at(-1)));assert.ok(result.video.size>0,ext);
  }
 }finally{global.self=savedSelf;fs.rmSync(dir,{recursive:true,force:true});}
});
