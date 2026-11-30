/* Common archive/folder interface. Paths are normalized, files never execute. */
'use strict';
window.PackArchive = (() => {
  function path(name) {
    const parts = [];
    for (const part of String(name).replace(/\\/g, '/').split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') { if (!parts.length) throw new Error('Archive path escapes its folder.'); parts.pop(); }
      else parts.push(part);
    }
    return parts.join('/');
  }
  function index(entries) {
    const map = new Map();
    for (const [name, get] of entries) {
      if (/[\\/]$/.test(name)) continue;
      const key = path(name);
      if (!key || key.split('/').some(p => p === '__MACOSX' || p.startsWith('._')) || /(?:^|\/)\.DS_Store$/i.test(key)) continue;
      if (map.has(key)) throw new Error('Duplicate archive path: ' + key);
      map.set(key, get);
    }
    return { names: [...map.keys()], get: async (name, type = '') => {
      const entry = map.get(path(name)); if (!entry) return null;
      const blob = await entry(); return type ? new Blob([blob], { type }) : blob;
    } };
  }
  const normalize = archive => index(archive.names.map(name => [name, () => archive.get(name)]));
  const folder = files => index(Array.from(files, file => [file.webkitRelativePath || file.name, () => file]));
  async function unpack(file) {
    const { Archive } = await import('./vendor/libarchive/libarchive.mjs');
    let worker, reader, timer;
    let fail;
    const failed = new Promise((_, reject) => { fail = reject; });
    Archive.init({ getWorker: () => {
      worker = new Worker(new URL('vendor/libarchive/worker-bundle.js', document.baseURI), { type: 'module' });
      worker.addEventListener('error', () => fail(new Error('The archive decoder could not load. Reload the page or import an extracted folder.')), { once: true });
      return worker;
    } });
    const task = async () => {
      reader = await Archive.open(file);
      if (await reader.hasEncryptedData()) throw new Error('This archive is password protected. Extract it first, then use Import folder.');
      const entries = [];
      const extracted = await reader.extractFiles();
      const collect = (tree, prefix = '') => {
        for (const [name, value] of Object.entries(tree)) {
          if (value instanceof Blob) entries.push([prefix + name, () => value]);
          else if (value && typeof value === 'object') collect(value, prefix + name + '/');
        }
      };
      collect(extracted);
      return index(entries);
    };
    timer = setTimeout(() => fail(new Error('Archive extraction took too long. Extract it on your device, then use Import folder.')), 120000);
    try { return await Promise.race([task(), failed]); }
    finally { clearTimeout(timer); worker?.terminate(); await reader?.close().catch(() => {}); }
  }
  async function open(file, readZip) {
    const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (signature[0] === 0x50 && signature[1] === 0x4b) {
      try { return normalize(await readZip(file)); }
      catch { return unpack(file); } // ZIP64 and other ZIP variants.
    }
    if (/\.(?:7z|rar|tar|gz|tgz|bz2|tbz2|xz|txz|zip)$/i.test(file.name || '')) return unpack(file);
    throw new Error('Choose a ZIP, 7Z, RAR or TAR archive, or use Import folder for extracted files.');
  }
  return { path, index, normalize, folder, unpack, open };
})();
