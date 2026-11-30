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
    for (const [ext, codec] of [['mp3', 'libmp3lame'], ['ogg', 'libvorbis'], ['wav', 'pcm_s16le'], ['opus', 'libopus'], ['m4a', 'aac'], ['flac', 'flac']]) {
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
