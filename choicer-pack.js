/* Choicer Voicer voice/dub packs and video+subtitle bundles. No config is executed. */
'use strict';
window.ChoicerPack = (() => {
  const AUDIO = /\.(ogg|oga|mp3|wav|wave|opus|m4a|aac|flac|aif|aiff|wma)$/i;
  const VIDEO = /\.(ogv|mp4|m4v|webm|mkv|mov|avi|mpeg|mpg|ts|m2ts|wmv|flv)$/i;
  const IMAGE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
  const CONFIG = /\.(ini|cfg|txt|json)$/i;
  const base = p => p.replace(/\\/g, '/').split('/').pop();
  const dir = p => p.slice(0, p.length - base(p).length);
  const stem = p => p.replace(/\.[^.\/]+$/, '');
  const clean = p => {
    const parts = [];
    for (const part of p.replace(/\\/g, '/').normalize('NFC').split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') parts.pop(); else parts.push(part);
    }
    return parts.join('/') + (/[\\/]$/.test(p) && parts.length ? '/' : '');
  };
  const configText = t => /^\s*(?:\uFEFF)?\s*(?:\[data\]|(?:caption|image|dub_timestamps|dub_characters|title|subtitle|authors|icon|readme)\s*=)/im.test(t);
  const order = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  function time(value) {
    if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : NaN;
    if (typeof value !== 'string') return NaN;
    const s = value.trim().replace(',', '.');
    if (/^\+?\d+(?:\.\d+)?$/.test(s)) return +s;
    if (!/^\d+(?::\d{1,2}){1,2}(?:\.\d+)?$/.test(s)) return NaN;
    const parts = s.split(':').map(Number);
    if (parts.slice(1).some(n => n >= 60)) return NaN;
    return parts.reduce((n, x) => n * 60 + x, 0);
  }
  // Small, bounded Godot Variant reader: strings, numbers, arrays, dictionaries and typed arrays.
  // This deliberately does not evaluate constructors or JavaScript from imported metadata.
  class ValueReader {
    constructor(text) { this.s = text; this.i = 0; }
    ws() { while (this.i < this.s.length) { if (/\s/.test(this.s[this.i])) this.i++; else if (/[;#]/.test(this.s[this.i])) { while (this.i < this.s.length && this.s[this.i] !== '\n') this.i++; } else break; } }
    read(depth = 0) {
      if (depth > 32) throw new Error('value is nested too deeply');
      this.ws(); const c = this.s[this.i];
      if (c === '"' || c === "'") {
        const quote = c; this.i++; let out = '';
        while (this.i < this.s.length) {
          const ch = this.s[this.i++]; if (ch === quote) return out;
          if (ch !== '\\') { out += ch; continue; }
          if (this.i >= this.s.length) throw new Error('unterminated value');
          const escape = this.s[this.i++], map = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', a: '\x07', '\\': '\\', '"': '"', "'": "'", '/': '/' };
          if (escape === 'u' || escape === 'U') {
            const length = escape === 'u' ? 4 : 8, hex = this.s.slice(this.i, this.i + length);
            if (!new RegExp('^[0-9a-f]{' + length + '}$', 'i').test(hex) || parseInt(hex, 16) > 0x10ffff) throw new Error('invalid Unicode escape');
            out += String.fromCodePoint(parseInt(hex, 16)); this.i += length;
          } else if (Object.hasOwn(map, escape)) out += map[escape];
          else if (escape === '\n') out += '\n';
          else throw new Error('invalid escape \\' + escape);
        }
        throw new Error('unterminated value');
      }
      if (c === '[' || c === '{') {
        const object = c === '{', end = object ? '}' : ']', result = object ? Object.create(null) : [];
        this.i++; this.ws();
        while (this.s[this.i] !== end) {
          if (this.i >= this.s.length) throw new Error('unterminated value');
          const value = this.read(depth + 1);
          if (object) { this.ws(); if (this.s[this.i++] !== ':') throw new Error('expected colon'); result[String(value)] = this.read(depth + 1); }
          else result.push(value);
          this.ws(); if (this.s[this.i] === end) break;
          if (this.i >= this.s.length) throw new Error('unterminated value');
          if (this.s[this.i++] !== ',') throw new Error('expected comma');
          this.ws();
        }
        this.i++; return result;
      }
      const tail = this.s.slice(this.i);
      const typed = tail.match(/^(?:Packed|Pool)(?:String|Float32|Float64|Int32|Int64|Real|Int|Byte)Array\s*\(/);
      const array = tail.match(/^Array(?:\[[\w]+\])?\s*\(/);
      if (typed || array) {
        this.i += (typed || array)[0].length; const values = []; this.ws();
        while (this.s[this.i] !== ')') {
          values.push(this.read(depth + 1)); this.ws(); if (this.s[this.i] === ')') break;
          if (this.s[this.i++] !== ',') throw new Error('expected comma'); this.ws();
        }
        this.i++; return array && values.length === 1 && Array.isArray(values[0]) ? values[0] : values;
      }
      const clock = tail.match(/^\d+(?::\d{1,2}){1,2}(?:\.\d+)?(?=\s|[,\])}]|$)/);
      if (clock) { this.i += clock[0].length; const n = time(clock[0]); if (!Number.isFinite(n)) throw new Error('invalid timecode'); return n; }
      const number = tail.match(/^[+-]?(?:0x[0-9a-f]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)/i);
      if (number) { this.i += number[0].length; const n = Number(number[0]); if (!Number.isFinite(n)) throw new Error('invalid number'); return n; }
      const literal = tail.match(/^(true|false|null|nil)\b/i);
      if (literal) { this.i += literal[0].length; return /true/i.test(literal[0]) ? true : /false/i.test(literal[0]) ? false : null; }
      throw new Error('unsupported value');
    }
  }
  function parseINI(text) {
    text = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const out = Object.create(null); let data = true, offset = 0;
    const important = /^(caption|image|dub_timestamps|dub_characters|title|subtitle|authors|icon|readme|video|audio)$/i;
    while (offset < text.length) {
      const end = text.indexOf('\n', offset), lineEnd = end < 0 ? text.length : end;
      const line = text.slice(offset, lineEnd), trimmed = line.trim();
      offset = lineEnd + 1;
      if (!trimmed || /^[;#]/.test(trimmed)) continue;
      const section = trimmed.match(/^\[([^\]]+)\]\s*(?:[;#].*)?$/);
      if (section) { data = section[1].trim().toLowerCase() === 'data'; continue; }
      const m = line.match(/^\s*([\w]+)\s*=\s*/); if (!data || !m) continue;
      const reader = new ValueReader(text.slice(lineEnd - line.length + m[0].length));
      try {
        out[m[1].toLowerCase()] = reader.read();
        reader.ws();
        // ws() may consume newlines, so leave subsequent keys to the main loop.
        const valueEnd = lineEnd - line.length + m[0].length + reader.i;
        offset = Math.max(offset, valueEnd);
      } catch (e) { if (important.test(m[1])) throw new Error(`Invalid ${m[1]} in the pack's script file (${e.message})`); }
    }
    return out;
  }
  async function config(z, name) {
    const text = await (await z.get(name)).text();
    if (/\.json$/i.test(name)) { const data = JSON.parse(text); return data?.data || data; }
    try { return configText(text) ? parseINI(text) : null; }
    catch (e) { throw new Error(e.message + ' in ' + base(name)); }
  }
  function listPacks(z) {
    const names = z.names.filter(n => !clean(n).split('/').some(p => p === '__MACOSX' || p.startsWith('._')));
    const infos = names.filter(n => /^(?:_pack_info\.(?:ini|cfg|txt|json)|dubpack\.json)$/i.test(base(n)));
    const roots = new Map();
    for (const name of infos.sort((a, b) => /\.ini$/i.test(a) ? -1 : /\.ini$/i.test(b) ? 1 : order(a, b))) {
      const root = dir(name); if (!roots.has(root)) roots.set(root, { root, name, title: root.replace(/[\\/]$/, '').split(/[\\/]/).pop() || 'Pack', native: /^dubpack\.json$/i.test(base(name)) });
    }
    if (roots.size) return [...roots.values()];
    const videos = names.filter(n => /^dub_video\./i.test(base(n)) && VIDEO.test(n));
    if (videos.length > 1) return videos.map(n => ({ root: dir(n), title: dir(n).replace(/[\\/]$/, '').split(/[\\/]/).pop() || 'Pack' }));
    let common = names.filter(n => AUDIO.test(n) || VIDEO.test(n) || IMAGE.test(n) || CONFIG.test(n)).map(n => dir(n).split('/').filter(Boolean));
    let root = common.shift() || [];
    for (const parts of common) root = root.filter((p, i) => root.slice(0, i).every((v, j) => v === parts[j]) && p === parts[i]);
    return [{ root: root.length ? root.join('/') + '/' : '', title: root.at(-1) || 'Imported pack' }];
  }
  async function read(z, options = {}) {
    const candidates = listPacks(z);
    if (candidates.length > 1 && options.root == null) throw new Error('This archive contains several packs. Choose a pack to import.');
    const selected = candidates.find(c => c.root === options.root) || candidates[0];
    const root = selected.root, notes = [];
    const files = z.names.filter(n => clean(n).startsWith(clean(root)) && !clean(n).split('/').some(p => p === '__MACOSX' || p.startsWith('._')) && !candidates.some(c => c.root !== root && c.root.startsWith(root) && n.startsWith(c.root)));
    // Explicit paths first, then unambiguous case-insensitive basename fallback.
    const lookup = (name, from = root, pattern = null) => {
      if (!name || typeof name !== 'string') return null;
      const targets = [clean(from + name), clean(root + name)];
      let match = files.find(n => (!pattern || pattern.test(n)) && targets.some(t => clean(n).toLowerCase() === t.toLowerCase()));
      if (!match && pattern && !/\.[a-z0-9]{2,5}$/i.test(name)) match = files.find(n => pattern.test(n) && targets.some(t => stem(clean(n)).toLowerCase() === t.toLowerCase()));
      if (match) return match;
      const choices = files.filter(n => (pattern ? pattern.test(n) : true) && (base(n).toLowerCase() === base(name).toLowerCase() || (pattern && stem(base(n)).toLowerCase() === base(name).toLowerCase())));
      return choices.length === 1 ? choices[0] : null;
    };
    const info = selected.name && !selected.native ? await config(z, selected.name) || {} : {};
    const videos = files.filter(n => VIDEO.test(n));
    const preferred = videos.filter(n => /^dub_video\./i.test(base(n)));
    const video = preferred.length === 1 ? preferred[0] : videos.length === 1 ? videos[0] : null;
    if (videos.length > 1 && !video) throw new Error('Several videos found. Name the scene video dub_video or import one scene at a time.');
    const audios = files.filter(n => AUDIO.test(n) && !/^_|^(?:music_|button_sfx|scoreblip)/i.test(base(n)));
    if (!audios.length && !video) throw new Error('No voice clips or scene video found. Player, judge and studio artwork alone cannot be dubbed.');
    const scripts = new Map(), captions = new Map();
    const priority = n => /\.ini$/i.test(n) ? 4 : /\.cfg$/i.test(n) ? 3 : /\.json$/i.test(n) ? 2 : 1;
    for (const name of files.filter(n => CONFIG.test(n) && !base(n).startsWith('_') && !/^config_/i.test(base(n)))) {
      const text = await (await z.get(name)).text(), key = stem(clean(name)).toLowerCase();
      if (/\.txt$/i.test(name) && !configText(text)) { captions.set(key, text.replace(/^\uFEFF/, '').trim()); continue; }
      if (!configText(text) && !/\.json$/i.test(name)) continue;
      const data = await config(z, name);
      if (!scripts.has(key) || priority(name) > priority(scripts.get(key).name)) scripts.set(key, { name, data });
    }
    const records = [], paired = new Set();
    for (const { name, data } of scripts.values()) {
      if (!data || !['caption','dub_timestamps','dub_characters','audio'].some(k => Object.hasOwn(data,k))) continue;
      const audio = lookup(data.audio || stem(base(name)), dir(name), AUDIO);
      if (!audio) throw new Error(`Missing voice clip for ${base(name)}. Include its matching audio file or correct the audio path.`);
      records.push({ name, audio, data, caption: captions.get(stem(clean(name)).toLowerCase()) }); paired.add(audio);
    }
    for (const audio of audios) if (!paired.has(audio)) records.push({ name: audio, audio, data: {}, caption: captions.get(stem(clean(audio)).toLowerCase()) });
    records.sort((a,b) => order(a.name,b.name));
    const clips = new Map(), refs = [], images = new Map(); let missingTimes = 0;
    const imageAsset = async name => {
      if (!name) return null;
      if (!images.has(name)) images.set(name, { name: `image_${images.size}.` + name.split('.').pop().toLowerCase(), blob: await z.get(name) });
      return images.get(name).name;
    };
    const iconName = lookup(info.icon || '_icon', root, IMAGE) || lookup('icon', root, IMAGE) || lookup('_pack_filler_image', root, IMAGE);
    for (const r of records) {
      const d = r.data; let starts = d.dub_timestamps;
      if (starts != null && !Array.isArray(starts)) starts = [starts];
      if (starts?.length) {
        starts = starts.map(time); if (starts.some(t => !Number.isFinite(t))) throw new Error(`Invalid timestamps or characters in ${base(r.name)}: use seconds or HH:MM:SS.mmm.`);
      } else {
        const filenameTime = stem(base(r.audio)).match(/_(\d+)-(\d{3})$/);
        starts = video && filenameTime ? [+filenameTime[1] + +filenameTime[2] / 1000] : [null];
        if (starts[0] == null) missingTimes++;
      }
      let roles = d.dub_characters ?? [];
      if (typeof roles === 'string') roles = [roles];
      if (!Array.isArray(roles) || roles.some(x => typeof x !== 'string' || !x.trim())) throw new Error(`Invalid timestamps or characters in ${base(r.name)}`);
      const caption = r.caption || (typeof d.caption === 'string' && d.caption.trim()) || stem(base(r.audio)).replace(/^\d+[_ -]*/, '').replace(/_/g, ' ');
      const captionRole = caption.match(/^\[([^\]]+)\]/)?.[1];
      const fallback = captionRole || 'Speaker';
      if (!clips.has(r.audio)) clips.set(r.audio, { name: `voice_${clips.size}.` + r.audio.split('.').pop().toLowerCase(), blob: await z.get(r.audio) });
      const image = lookup(d.image || stem(base(r.audio)), dir(r.name), IMAGE) || lookup('_pack_filler_image', dir(r.name), IMAGE) || iconName;
      const imageName = await imageAsset(image);
      for (let i=0;i<starts.length;i++) refs.push({ file: clips.get(r.audio).name, start: starts[i], speaker: roles.length === starts.length ? roles[i].trim() : roles.length ? roles.map(s=>s.trim()).join(' & ') : fallback, text: caption.trim(), image: imageName });
    }
    let useVideoAudio = false;
    if (video && !refs.length) {
      const subs = files.filter(n => /\.(srt|vtt|ass|ssa)$/i.test(n));
      const subtitle = options.subtitle && subs.includes(options.subtitle) ? options.subtitle : subs.length === 1 ? subs[0] : null;
      if (!subtitle) throw new Error(subs.length > 1 ? 'Several subtitle scripts found. Choose a subtitle language to import.' : 'This video has no voice clips. Include an SRT, VTT, ASS or SSA script, or create its script in Make a pack.');
      const lines = window.DubStudio?.parseSubs(await (await z.get(subtitle)).text()) || [];
      if (!lines.length) throw new Error('No readable dialogue found in ' + base(subtitle));
      for (const l of lines) refs.push({ file: null, start: l.start, end: l.end, speaker: l.speaker || 'Speaker', text: l.text });
      useVideoAudio = true;
    }
    if (!refs.length) throw new Error('No dialogue found. Include voice clips with optional INI, CFG, TXT or JSON metadata.');
    const practice = !video || missingTimes > 0;
    if (video && missingTimes) notes.push(`${missingTimes} clips have no scene timestamp. Imported all clips as voice practice instead of guessing video synchronization.`);
    if (!video) notes.push('Voice pack: created a practice video using the supplied images and audio.');
    if (refs.length > 2000) throw new Error('This pack has over 2,000 dialogue entries. Split it into smaller packs for browser storage.');
    if (!practice) refs.sort((a,b)=>a.start-b.start);
    const backingName = files.find(n=>/^_backing_track\./i.test(base(n)) && AUDIO.test(n));
    return { title: typeof info.title === 'string' && info.title.trim() ? info.title : selected.title,
      authors: Array.isArray(info.authors) ? info.authors.filter(x=>typeof x==='string').join(', ') : typeof info.authors==='string' ? info.authors : '',
      video: !practice && video ? { name: 'input.'+video.split('.').pop().toLowerCase(), blob: await z.get(video) } : null,
      clips: [...clips.values()], refs, images: [...images.values()], practice, useVideoAudio, notes,
      backing: !practice && backingName ? await z.get(backingName, /\.mp3$/i.test(backingName) ? 'audio/mpeg' : /\.wav$/i.test(backingName) ? 'audio/wav' : /\.m4a$/i.test(backingName) ? 'audio/mp4' : 'audio/ogg') : null,
      icon: iconName ? await z.get(iconName, /\.png$/i.test(iconName)?'image/png':/\.webp$/i.test(iconName)?'image/webp':'image/jpeg') : null };
  }
  function convert(pack, { signal, onProgress = () => {} } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Import cancelled', 'AbortError'));
      const worker = new Worker('pack-worker.js?v=20261201-5');
      const cleanup = () => { worker.terminate(); signal?.removeEventListener('abort', abort); };
      const abort = () => { cleanup(); reject(new DOMException('Import cancelled', 'AbortError')); };
      signal?.addEventListener('abort', abort, { once: true });
      worker.onerror = e => { cleanup(); reject(new Error(e.message || 'The media converter could not start.')); };
      worker.onmessage = ({ data }) => {
        if (data.op === 'progress') onProgress(data.text);
        else if (data.op === 'done') { cleanup(); resolve(data); }
        else if (data.op === 'error') { cleanup(); reject(new Error(data.error)); }
      };
      worker.postMessage({ video: pack.video, clips: pack.clips, backing: pack.backing, images: pack.images,
        practice: pack.practice, useVideoAudio: pack.useVideoAudio, refs: pack.refs.map(({ file, start, end, image }) => ({ file, start, end, image })) });
    });
  }
  return { parseINI, time, read, listPacks, convert, AUDIO, VIDEO, IMAGE };
})();
