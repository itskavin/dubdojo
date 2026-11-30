/* Single-thread FFmpeg WASM: works on static hosting without cross-origin isolation. */
'use strict';
const CORES = [
  'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core',
  'https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd/ffmpeg-core',
];
const progress = text => postMessage({ op: 'progress', text });
async function fetchBytes(url, label) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download the video converter (${response.status}). Try importing again when connected.`);
  const total = response.headers.get('content-encoding') ? 0 : Number(response.headers.get('content-length')), chunks = []; let size = 0, last = -1;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    chunks.push(value); size += value.length;
    const percent = total ? Math.min(100, Math.floor(size / total * 100)) : Math.floor(size / 1048576);
    if (percent !== last) { progress(`${label}… ${percent}${total ? '%' : ' MB'}`); last = percent; }
  }
  const out = new Uint8Array(size); let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
onmessage = async ({ data }) => {
  let script;
  try {
    progress('Loading video converter (about 31 MB on first import)…');
    let core, downloadError;
    for (const source of CORES) {
      try {
        script = URL.createObjectURL(new Blob([await fetchBytes(source + '.js', 'Loading converter')], { type: 'text/javascript' }));
        importScripts(script);
        core = await createFFmpegCore({ wasmBinary: await fetchBytes(source + '.wasm', 'Loading converter') });
        break;
      } catch (e) {
        downloadError = e;
        if (script) { URL.revokeObjectURL(script); script = null; }
        progress('Trying another converter download source…');
      }
    }
    if (!core) throw new Error('The video converter could not load. Check your connection and retry. ' + (downloadError?.message || ''));
    let lastLog = '';
    core.setLogger(({ message }) => { lastLog = message; });
    const run = args => { core.reset(); if (core.exec(...args) !== 0) throw new Error('Could not convert this pack’s video: ' + lastLog.slice(0, 200)); };
    const duration = (name, allowMissing = false) => {
      core.reset();
      // This core's ffprobe returns -1 even on success; validate its output instead.
      try { core.FS.unlink('duration.txt'); } catch {}
      core.ffprobe('-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', '-o', 'duration.txt', name);
      if (!core.FS.analyzePath('duration.txt').exists) throw new Error('Could not read the duration of ' + name);
      const value = Number(core.FS.readFile('duration.txt', { encoding: 'utf8' }).trim());
      if (!Number.isFinite(value) || value <= 0) { if (allowMissing) return 0; throw new Error('Invalid media duration in ' + name); }
      return value;
    };
    progress('Reading media and voice clips…');
    const lengths = {}, refs = data.refs.map(r => ({ ...r }));
    for (const clip of data.clips) {
      core.FS.writeFile(clip.name, new Uint8Array(await clip.blob.arrayBuffer()));
      lengths[clip.name] = duration(clip.name);
    }
    let videoName = data.video?.name, videoDuration, sourceAudio = false;
    const notes = [];
    if (data.practice || !data.video) {
      progress('Creating a video for voice practice…');
      const imageNames = new Map();
      const frame = (name, input) => {
        const output = 'frame_' + imageNames.size + '.png';
        run([...input, '-vf', 'scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2:color=0x101626', '-frames:v', '1', '-threads', '1', output]);
        imageNames.set(name, output); return output;
      };
      frame(null, ['-f', 'lavfi', '-i', 'color=c=0x101626:s=960x540']);
      for (const image of data.images || []) {
        core.FS.writeFile(image.name, new Uint8Array(await image.blob.arrayBuffer()));
        try { frame(image.name, ['-i', image.name]); }
        catch { notes.push('An unsupported clip image was replaced with the default background.'); }
        core.FS.unlink(image.name);
      }
      let cursor = 0, sequence = '';
      for (const ref of refs) {
        const length = lengths[ref.file];
        if (!length) throw new Error('A practice clip has no playable audio.');
        ref.start = cursor + 0.6; ref.end = ref.start + length;
        const segment = length + 1.2;
        sequence += "file '" + (imageNames.get(ref.image) || imageNames.get(null)) + "'\nduration " + segment + '\n';
        cursor += segment;
      }
      sequence += "file '" + (imageNames.get(refs.at(-1).image) || imageNames.get(null)) + "'\n";
      core.FS.writeFile('frames.txt', sequence);
      videoName = 'practice.mp4'; videoDuration = cursor;
      run(['-f', 'concat', '-safe', '0', '-i', 'frames.txt', '-vf', 'fps=12', '-t', String(videoDuration),
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p', '-threads', '1', videoName]);
      for (const name of imageNames.values()) core.FS.unlink(name);
    } else {
      core.FS.writeFile(videoName, new Uint8Array(await data.video.blob.arrayBuffer()));
      videoDuration = duration(videoName, true);
      if (!videoDuration || /\.(mpeg|mpg|ts|m2ts)$/i.test(videoName) || refs.some(r => r.start >= videoDuration)) {
        progress('Checking the video timeline…');
        core.reset();
        core.ffprobe('-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=best_effort_timestamp_time,pkt_duration_time', '-of', 'json', '-o', 'frames.json', videoName);
        const frames = JSON.parse(core.FS.readFile('frames.json', { encoding: 'utf8' })).frames || [];
        const points = frames.map(f => ({ t: Number(f.best_effort_timestamp_time), d: Number(f.pkt_duration_time) })).filter(f => Number.isFinite(f.t));
        if (points.length) {
          const first = points[0], last = points.at(-1);
          const step = last.d > 0 ? last.d : points.length > 1 ? last.t - points.at(-2).t : 1 / 25;
          videoDuration = last.t - first.t + Math.max(0.001, step);
        }
        if (!(videoDuration > 0)) throw new Error('The video has no readable frames or timeline.');
        core.FS.unlink('frames.json');
      }
      core.reset();
      core.ffprobe('-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'json', '-o', 'streams.json', videoName);
      sourceAudio = JSON.parse(core.FS.readFile('streams.json', { encoding: 'utf8' })).streams?.some(s => s.codec_type === 'audio');
      for (const ref of refs) {
        if (ref.start == null || ref.start < 0 || ref.start >= videoDuration) throw new Error('A dialogue timestamp falls outside the video.');
        ref.end = Math.min(videoDuration, ref.end ?? ref.start + lengths[ref.file]);
        if (!Number.isFinite(ref.end) || ref.end <= ref.start) throw new Error('Invalid dialogue duration in the pack.');
      }
    }
    progress('Converting video and syncing dialogue… 0%');
    let lastPercent = -1;
    core.setProgress(({ time }) => {
      const percent = Math.min(99, Math.floor(time / 1000000 / videoDuration * 100));
      if (percent !== lastPercent) { progress(`Converting video and syncing dialogue… ${Math.max(0, percent)}%`); lastPercent = percent; }
    });
    let audioName = null;
    const voiced = refs.filter(r => r.file);
    // Keep the number of simultaneous audio decoders bounded for larger packs.
    for (let at = 0; at < voiced.length; at += 16) {
      const batch = voiced.slice(at, at + 16), args = [], filters = [], labels = [];
      if (audioName) { args.push('-i', audioName); labels.push('[0:a]'); }
      const offset = audioName ? 1 : 0;
      batch.forEach((r, i) => {
        args.push('-i', r.file);
        filters.push(`[${i + offset}:a]adelay=${Math.round(r.start * 1000)}:all=1[v${i}]`); labels.push(`[v${i}]`);
      });
      filters.push(labels.join('') + `amix=inputs=${labels.length}:normalize=0,apad[dialogue]`);
      const output = audioName === 'dialogue_a.wav' ? 'dialogue_b.wav' : 'dialogue_a.wav';
      run([...args, '-filter_complex', filters.join(';'), '-map', '[dialogue]', '-c:a', 'pcm_s16le', '-ar', '24000', '-ac', '1', '-t', String(videoDuration), output]);
      if (audioName) core.FS.unlink(audioName); audioName = output;
    }
    const args = ['-i', videoName];
    if (audioName) args.push('-i', audioName);
    else if (!sourceAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono');
    const audioMap = audioName || !sourceAudio ? '1:a:0' : '0:a:0';
    if (!audioName && !sourceAudio) notes.push('The video has no reference audio; dialogue can still be recorded from the supplied script.');
    run([...args, '-map', '0:v:0', '-map', audioMap,
      '-vf', 'scale=min(960\\,iw):-2', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p', '-threads', '1',
      '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-t', String(videoDuration), '-movflags', '+faststart', 'rendered.mp4']);
    const video = new Blob([core.FS.readFile('rendered.mp4')], { type: 'video/mp4' });
    core.FS.unlink('rendered.mp4'); core.FS.unlink(videoName);
    if (audioName) core.FS.unlink(audioName);
    for (const clip of data.clips) core.FS.unlink(clip.name);
    let backing = null;
    if (data.backing) {
      progress('Preparing music and effects…');
      core.FS.writeFile('backing.input', new Uint8Array(await data.backing.arrayBuffer()));
      run(['-i', 'backing.input', '-vn', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-t', String(videoDuration), '-movflags', '+faststart', 'backing.m4a']);
      backing = new Blob([core.FS.readFile('backing.m4a')], { type: 'audio/mp4' });
    }
    postMessage({ op: 'done', video, backing, duration: videoDuration, lengths, starts: refs.map(r => r.start), ends: refs.map(r => r.end), notes });
  } catch (e) { postMessage({ op: 'error', error: e.message || String(e) }); }
  finally { if (script) URL.revokeObjectURL(script); }
};
