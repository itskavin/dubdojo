'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const context = { window: {}, Blob, DOMException };
vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname, '../choicer-pack.js'), 'utf8'), context);
const { parseINI, read, convert } = context.window.ChoicerPack;
const ini = data => '[data]\r\n' + Object.entries(data).map(([k, v]) => k + '=' + JSON.stringify(v)).join('\r\n');
function zip(overrides = {}) {
  const files = {
    'Folder/Scene/_pack_info.ini': ini({ title: 'Test scene', authors: ['Maker'], icon: 'icon.png' }),
    'Folder/Scene/dub_video.ogv': 'video',
    'Folder/Scene/icon.png': 'icon',
    'Folder/Scene/_backing_track.ogg': 'backing',
    'Folder/Scene/02_b.ini': ini({ caption: 'Second!', dub_timestamps: [4.07], dub_characters: ['Bear'] }),
    'Folder/Scene/02_b.mp3': 'voice2',
    'Folder/Scene/01_a.ini': ini({ caption: '“I love you…”', dub_timestamps: [0], dub_characters: ['Nikki'] }),
    'Folder/Scene/01_a.ogg': 'voice1',
    ...overrides,
  };
  return { names: Object.keys(files).filter(n => files[n] !== null), get: async (name, type = '') => files[name] == null ? null : new Blob([files[name]], { type }) };
}
test('Godot INI handles BOM, CRLF, whitespace, Unicode, escaped quotes and sections', () => {
  const data = parseINI('\uFEFF  [data]\r\n# comment\r\n' + 'caption="Say \\"hi\\" — now!"\r\n' + 'dub_timestamps=[0, 1.25]\r\n[other]\r\ncaption="ignored"');
  assert.equal(data.caption, 'Say "hi" — now!');
  assert.equal(JSON.stringify(data.dub_timestamps), '[0,1.25]');
  assert.throws(() => parseINI('[data]\ncaption="unfinished'), /Invalid caption/);
});
test('reads nested video pack and preserves timestamps, roles, credits and assets', async () => {
  const pack = await read(zip());
  assert.equal(pack.title, 'Test scene'); assert.equal(pack.authors, 'Maker');
  assert.deepEqual(Array.from(pack.refs, r => [r.start, r.speaker, r.text]), [[0, 'Nikki', '“I love you…”'], [4.07, 'Bear', 'Second!']]);
  assert.equal(pack.video.name, 'input.ogv'); assert.equal(pack.clips.length, 2);
  assert.equal(pack.backing.type, 'audio/ogg'); assert.equal(pack.icon.type, 'image/png');
});
test('repeated clips keep every timestamp and matching character without duplicating audio', async () => {
  const p = await read(zip({ 'Folder/Scene/01_a.ini': ini({ caption: 'Again', dub_timestamps: [8, 0], dub_characters: ['Nikki', 'Bear'] }) }));
  assert.deepEqual(Array.from(p.refs, r => [r.start, r.speaker]), [[0, 'Bear'], [4.07, 'Bear'], [8, 'Nikki']]);
  assert.equal(p.clips.length, 2); assert.equal(p.refs[0].file, p.refs[2].file);
});
test('supports uppercase extensions and optional backing/icon', async () => {
  const p = await read(zip({ 'Folder/Scene/01_a.ogg': null, 'Folder/Scene/01_A.OGG': 'voice', 'Folder/Scene/_backing_track.ogg': null, 'Folder/Scene/icon.png': null }));
  assert.equal(p.clips.length, 2); assert.equal(p.backing, null); assert.equal(p.icon, null);
});
test('rejects missing media before loading the converter', async () => {
  await assert.rejects(read(zip({ 'Folder/Scene/01_a.ogg': null })), /Missing voice clip/);
  assert.equal((await read(zip({ 'Folder/Scene/dub_video.ogv': null }))).practice, true);
  assert.equal((await read(zip({ 'Folder/Scene/_pack_info.ini': null }))).refs.length, 2);
});
test('rejects ambiguous multi-pack ZIP and invalid timing or role arrays', async () => {
  await assert.rejects(read(zip({ 'Another/_pack_info.ini': ini({ title: 'Another' }) })), /several packs/);
  for (const data of [
    { dub_timestamps: [-1], dub_characters: ['Nikki'] },
    { dub_timestamps: [1], dub_characters: [''] },
  ]) await assert.rejects(read(zip({ 'Folder/Scene/01_a.ini': ini({ caption: 'Bad', ...data }) })), /Invalid timestamps or characters/);
});
test('ignores unrelated files and supplies labels for empty captions', async () => {
  const p = await read(zip({ '__MACOSX/Foo/_pack_info.ini': 'junk', 'Folder/Scene/unrelated.ini': ini({ title: 'Not a line' }) }));
  assert.equal(p.refs.length, 2);
  assert.equal((await read(zip({ 'Folder/Scene/01_a.ini': ini({ caption: '', dub_timestamps: [0], dub_characters: ['Nikki'] }) }))).refs[0].text, 'a');
});
test('already cancelled imports never create a converter worker', async () => {
  await assert.rejects(convert({}, { signal: AbortSignal.abort() }), { name: 'AbortError' });
});
function studio(saved = [], overrides = {}) {
  const g = { window: {}, store: { get: () => saved, set() {} }, uid: p => p + 'test',
    document: { addEventListener() {} }, ROUTES: {}, Blob, TextEncoder, TextDecoder, Response, DecompressionStream, ...overrides };
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname, '../scenes.js'), 'utf8'), g);
  return g.window.DubStudio;
}
test('saved imported packs reload after normalization helpers initialize', () => {
  const D = studio([{ id: 'saved', title: 'Imported', source: { kind: 'file', name: 'scene.mp4' }, chars: { nikki: { name: 'Nikki' } },
    lines: [{ id: 'cv_1', start: 0, end: 3.7, speaker: 'nikki', text: 'Hello' }], clipStart: 0, clipEnd: 75.1 }]);
  assert.equal(D.SC.list[0].lines[0].speaker, 'nikki');
  assert.equal(D.SC.list[0].clipEnd, 75.1);
});
test('backing scheduling survives dub clip clearing, pause and seek', () => {
  const { Mixer } = studio(); let time = 0, paused = false;
  const starts = [], stops = [];
  const mx = Object.create(Mixer.prototype);
  Object.assign(mx, { player: { time: () => time, paused: () => paused }, ctx: { state: 'running', currentTime: 0,
    createBufferSource: () => ({ connect() {}, start: (...args) => starts.push(args), stop: () => stops.push(true) }) },
    beds: new Map([['bed:backing', { buf: { duration: 80 }, offset: 0 }]]), clips: new Map(),
    muted: new Set(), active: new Map(), done: new Set(), dub: {}, started: 0, last: null });
  time = 12; mx.tick(); assert.equal(mx.active.has('bed:backing'), true); assert.equal(starts[0][1], 12);
  // Game armClips clears user takes; backing remains available.
  mx.stopAll(); mx.clips.clear(); time = 20; mx.tick(); assert.equal(starts[1][1], 20);
  paused = true; mx.tick(); assert.equal(mx.active.size, 0);
  paused = false; time = 2; mx.tick(); assert.equal(starts[2][1], 2); assert.equal(stops.length, 2);
});
test('cancelling an active import terminates its converter', async () => {
  let worker;
  context.Worker = class { constructor() { worker = this; } postMessage() {} terminate() { this.terminated = true; } };
  const controller = new AbortController();
  const job = convert({ refs: [] }, { signal: controller.signal });
  controller.abort();
  await assert.rejects(job, { name: 'AbortError' });
  assert.equal(worker.terminated, true);
});
test('converter progress and errors reach the importer and release the worker', async () => {
  let worker; const updates = [];
  context.Worker = class { constructor() { worker = this; } postMessage() {} terminate() { this.terminated = true; } };
  const job = convert({ refs: [] }, { onProgress: t => updates.push(t) });
  worker.onmessage({ data: { op: 'progress', text: 'Converting… 50%' } });
  worker.onmessage({ data: { op: 'error', error: 'Invalid video' } });
  await assert.rejects(job, /Invalid video/);
  assert.deepEqual(updates, ['Converting… 50%']); assert.equal(worker.terminated, true);
});

test('failed imports show the full error in a persistent dialog', async () => {
  const modals = [], notices = [];
  const node = (tag, props = {}, ...kids) => ({ tag, props, kids, isConnected: true,
    append(...next) { this.kids.push(...next); }, replaceChildren(...next) { this.kids = next; }, remove() { this.isConnected = false; } });
  const D = studio([], { h: node, icon: () => null, toast: text => notices.push(text),
    document: { addEventListener() {}, body: { append: m => modals.push(m) } } });
  assert.equal(await D.importPackFile(new Blob(['bad zip']), () => assert.fail('must not navigate after failure')), null);
  assert.equal(modals.length, 1); assert.equal(modals[0].isConnected, true);
  const paragraphs = modals[0].kids[0].kids.filter(k => k?.tag === 'p');
  assert.equal(paragraphs.find(p => p.props.role === 'alert').kids[0], 'not a zip file');
  assert.equal(D.SC.list.length, 0); assert.match(notices[0], /Import failed/);
});

test('MP3 backing and every supported audio extension are preserved for conversion', async () => {
  for (const ext of ['mp3', 'ogg', 'wav', 'opus', 'm4a', 'flac']) {
    const pack = await read(zip({
      'Folder/Scene/01_a.ogg': null, ['Folder/Scene/01_a.' + ext]: 'voice',
      'Folder/Scene/_backing_track.ogg': null, 'Folder/Scene/_backing_track.mp3': 'music',
    }));
    assert.equal(pack.backing.type, 'audio/mpeg');
    assert.ok(pack.clips.some(c => c.name.endsWith('.' + ext)));
  }
});
test('compressed ZIPs use the bundled decoder when raw DecompressionStream is unavailable', async () => {
  const zlib = require('node:zlib');
  const payload = Buffer.from('A compressed caption with Unicode: “Hello!”');
  const filename = Buffer.from('caption.ini'), compressed = zlib.deflateRawSync(payload);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(8, 8); local.writeUInt16LE(filename.length, 26);
  const directory = Buffer.alloc(46); directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(8, 10);
  directory.writeUInt32LE(compressed.length, 20); directory.writeUInt32LE(payload.length, 24); directory.writeUInt16LE(filename.length, 28);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length + filename.length, 12); end.writeUInt32LE(local.length + filename.length + compressed.length, 16);
  const blob = new Blob([local, filename, compressed, directory, filename, end]);
  for (const native of [undefined, class { constructor() { throw new TypeError('Unsupported format'); } }]) {
    const D = studio([], { window: { DecompressionStream: native, fflate: require('../vendor/fflate.js') } });
    const archive = await D.readZip(blob);
    assert.equal(await (await archive.get('caption.ini')).text(), payload.toString());
  }
});
test('converter receives backing track so MP3 and OGG are normalized with the video', async () => {
  let worker, sent;
  context.Worker = class { constructor() { worker = this; } postMessage(data) { sent = data; } terminate() {} };
  const pack = await read(zip());
  const job = convert(pack);
  assert.equal(sent.backing, pack.backing);
  const backing = new Blob(['aac'], { type: 'audio/mp4' });
  worker.onmessage({ data: { op: 'done', backing } });
  assert.equal((await job).backing.type, 'audio/mp4');
});

test('imports the supplied JJK TXT scripts with exact roles and timestamps', async () => {
  const fixture = name => fs.readFileSync(require('node:path').join(__dirname, 'fixtures/choicer-txt', name), 'utf8');
  const pack = await read(zip({
    'Folder/Scene/_pack_info.ini': fixture('_pack_info.ini'),
    'Folder/Scene/01_a.ini': null, 'Folder/Scene/02_b.ini': null, 'Folder/Scene/01_a.ogg': null, 'Folder/Scene/02_b.mp3': null,
    'Folder/Scene/02_Shoko Ieiri.txt': fixture('02_Shoko Ieiri.txt'),
    'Folder/Scene/02_Shoko Ieiri.ogg': 'voice',
    'Folder/Scene/601_Tojis wife.txt': fixture('601_Tojis wife.txt'),
    'Folder/Scene/601_Tojis wife.mp3': 'voice',
  }));
  assert.equal(pack.title, 'Tojis Death JJK DUB'); assert.equal(pack.authors, 'vladxd');
  assert.deepEqual(Array.from(pack.refs, r => [r.start, r.speaker]), [[8.009, 'Shoko Ieiri'], [121.452, 'Tojis wife']]);
  assert.equal(pack.refs[0].text, '[Shoko Ieiri] “Its just im uh...”');
  assert.equal(pack.refs[1].text, '[Tojis wife] “Please take care of Megumi”');
  assert.equal(pack.clips.length, 2);
});
test('mixed INI/TXT packs ignore readmes and do not duplicate backup scripts', async () => {
  const pack = await read(zip({
    'Folder/Scene/01_A.TXT': ini({ caption: 'Backup', dub_timestamps: [99], dub_characters: ['Wrong'] }),
    'Folder/Scene/02_b.ini': null,
    'Folder/Scene/02_b.TXT': ini({ caption: 'Second', dub_timestamps: [4.07], dub_characters: ['Bear'] }),
    'Folder/Scene/readme.txt': 'Some instructions. This is not a dialogue script.',
  }));
  assert.deepEqual(Array.from(pack.refs, r => [r.start, r.speaker]), [[0, 'Nikki'], [4.07, 'Bear']]);
  assert.equal(pack.refs.length, 2);
});
test('TXT dialogue reports a missing paired voice clip by name', async () => {
  await assert.rejects(read(zip({
    'Folder/Scene/01_a.ini': null, 'Folder/Scene/01_a.ogg': null,
    'Folder/Scene/01_a.txt': ini({ caption: 'Hello', dub_timestamps: [0], dub_characters: ['Nikki'] }),
  })), /Missing voice clip for 01_a.txt/);
});

test('imports the supplied Say My Name scripts with a literal newline in Heisenberg’s caption', async () => {
  const fixture = name => fs.readFileSync(require('node:path').join(__dirname, 'fixtures/choicer-multiline', name), 'utf8');
  const pack = await read(zip({
    'Folder/Scene/_pack_info.ini': fixture('_pack_info.ini'),
    'Folder/Scene/01_a.ini': null, 'Folder/Scene/02_b.ini': null, 'Folder/Scene/01_a.ogg': null, 'Folder/Scene/02_b.mp3': null,
    'Folder/Scene/01_Declan.txt': fixture('01_Declan.txt'), 'Folder/Scene/01_Declan.mp3': 'voice',
    'Folder/Scene/201_Heisenberg.txt': fixture('201_Heisenberg.txt'), 'Folder/Scene/201_Heisenberg.ogg': 'voice',
  }));
  assert.equal(pack.title, 'Breaking Bad - Say My Name'); assert.equal(pack.authors, 'GlitchyBOI');
  assert.deepEqual(Array.from(pack.refs, r => [r.start, r.speaker]), [[0.136, 'Declan'], [1.224, 'Heisenberg']]);
  assert.equal(pack.refs[1].text, '“I\'m the man that is keeping it.\n”');
});
test('multiline values preserve escaped quotes, blank lines and INI-like text', () => {
  const caption = 'First "quoted" line\n\n[data]\ncaption=still text\n  final line';
  const config = '[data]\ncaption=' + JSON.stringify(caption).replaceAll('\\n', '\n') + '\ndub_timestamps=[\n  0,\n  1.25\n]\ndub_characters=[\n  "A",\n  "B"\n]\n';
  const data = parseINI(config);
  assert.equal(data.caption, caption);
  assert.equal(JSON.stringify(data.dub_timestamps), '[0,1.25]');
  assert.equal(JSON.stringify(data.dub_characters), '["A","B"]');
});
test('malformed multiline captions and arrays fail with the responsible field name', () => {
  assert.throws(() => parseINI('[data]\ncaption="first\nsecond'), /Invalid caption.*unterminated/);
  assert.throws(() => parseINI('[data]\ndub_timestamps=[\n0,\n1'), /Invalid dub_timestamps.*unterminated/);
});
