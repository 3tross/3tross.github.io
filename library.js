/* Bible library for the Bible app: where downloaded Bibles are kept, and where they come from.
   - In the Android/iOS app (Capacitor): files in the app's private storage, downloads straight from the repositories.
   - In a browser: IndexedDB (falls back to memory for this visit if the browser blocks storage); add Bibles from a ZIP file. */
(function () {
  'use strict';
  const Cap = window.Capacitor;
  const native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  const FS = native ? Cap.Plugins.Filesystem : null;
  const HTTP = native ? Cap.Plugins.CapacitorHttp : null;

  const REPOS = [
    { id: 'crosswire', name: 'CrossWire', note: 'The main SWORD library: hundreds of Bibles in many languages',
      catalog: 'https://www.crosswire.org/ftpmirror/pub/sword/raw/mods.d.tar.gz',
      zips: 'https://www.crosswire.org/ftpmirror/pub/sword/packages/rawzip/' },
    { id: 'lockman', name: 'Lockman Foundation (via CrossWire)', note: 'NASB 2020, NASB 1995, LBLA, NBLA',
      catalog: 'https://www.crosswire.org/ftpmirror/pub/sword/lockmanraw/mods.d.tar.gz',
      zips: 'https://www.crosswire.org/ftpmirror/pub/sword/lockmanpackages/' },
    { id: 'ebible', name: 'eBible.org', note: 'Over a thousand translations, many public domain',
      catalog: 'https://ebible.org/sword/mods.d.tar.gz',
      zips: 'https://ebible.org/sword/zip/' }
  ];

  /* single files: study tools that download straight into the app (and into the page, where the site allows it) */
  const STEP = 'https://raw.githubusercontent.com/STEPBible/STEPBible-Data/master/Lexicons/';
  const DIRECT = [
    { id: 'stepg', name: 'STEPBible Greek lexicon', file: 'TBESG.txt',
      url: STEP + encodeURIComponent('TBESG - Translators Brief lexicon of Extended Strongs for Greek - STEPBible.org CC BY.txt') },
    { id: 'steph', name: 'STEPBible Hebrew lexicon', file: 'TBESH.txt',
      url: STEP + encodeURIComponent('TBESH - Translators Brief lexicon of Extended Strongs for Hebrew - STEPBible.org CC BY.txt') },
    // OpenBible.info's own download only works from its web page, so this uses the copy kept on GitHub (same data, CC BY)
    { id: 'openbible', name: 'OpenBible.info cross-references', file: 'cross_references.txt',
      url: 'https://raw.githubusercontent.com/revans/bible_databases/master/cross_references.txt' }
  ];

  /* ---------- storage: native files ---------- */
  const nativeStore = {
    async list() {
      let names = [];
      try { names = (await FS.readdir({ path: 'bibles', directory: 'DATA' })).files.map(f => typeof f === 'string' ? f : f.name); }
      catch (e) { return []; }
      const out = [];
      for (const n of names) {
        try { out.push(JSON.parse((await FS.readFile({ path: 'bibles/' + n + '/meta.json', directory: 'DATA', encoding: 'utf8' })).data)); } catch (e) {}
      }
      return out;
    },
    async save(meta, books, onProgress) {
      const dir = 'bibles/' + safe(meta.id);
      try { await FS.rmdir({ path: dir, directory: 'DATA', recursive: true }); } catch (e) {}
      const ids = Object.keys(books);
      for (let i = 0; i < ids.length; i++) {
        await FS.writeFile({ path: dir + '/' + ids[i] + '.json', data: JSON.stringify(books[ids[i]]), directory: 'DATA', encoding: 'utf8', recursive: true });
        if (onProgress) onProgress(i + 1, ids.length);
      }
      await FS.writeFile({ path: dir + '/meta.json', data: JSON.stringify(meta), directory: 'DATA', encoding: 'utf8', recursive: true });
    },
    async book(id, book) {
      return JSON.parse((await FS.readFile({ path: 'bibles/' + safe(id) + '/' + book + '.json', directory: 'DATA', encoding: 'utf8' })).data);
    },
    async remove(id) { await FS.rmdir({ path: 'bibles/' + safe(id), directory: 'DATA', recursive: true }); }
  };

  /* ---------- storage: IndexedDB, or memory ---------- */
  const mem = { meta: new Map(), books: new Map() };
  let dbp = null, memoryOnly = false;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      try {
        const r = indexedDB.open('kjv-reader-bibles', 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('meta'); r.result.createObjectStore('books'); };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
        r.onblocked = () => rej(new Error('blocked'));
        setTimeout(() => rej(new Error('timeout')), 4000);   // some iPhone Safari versions never answer
      } catch (e) { rej(e); }
    }).catch(e => { memoryOnly = true; return null; });
    return dbp;
  }
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const webStore = {
    async list() {
      const d = await db();
      if (!d) return [...mem.meta.values()];
      try { return await req(d.transaction('meta').objectStore('meta').getAll()); } catch (e) { return [...mem.meta.values()]; }
    },
    async save(meta, books, onProgress) {
      const d = await db();
      const ids = Object.keys(books);
      if (!d) { mem.meta.set(meta.id, meta); ids.forEach(b => mem.books.set(meta.id + '/' + b, books[b])); return; }
      try {
        await webStore.remove(meta.id);
        for (let i = 0; i < ids.length; i++) {
          const tx = d.transaction('books', 'readwrite');
          tx.objectStore('books').put(books[ids[i]], meta.id + '/' + ids[i]);
          await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
          if (onProgress) onProgress(i + 1, ids.length);
        }
        const tx = d.transaction('meta', 'readwrite');
        tx.objectStore('meta').put(meta, meta.id);
        await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
      } catch (e) {
        // storage full or blocked: keep it for this visit
        memoryOnly = true; mem.meta.set(meta.id, meta); ids.forEach(b => mem.books.set(meta.id + '/' + b, books[b]));
      }
    },
    async book(id, book) {
      if (mem.books.has(id + '/' + book)) return mem.books.get(id + '/' + book);
      const d = await db();
      if (!d) throw new Error('missing');
      const v = await req(d.transaction('books').objectStore('books').get(id + '/' + book));
      if (!v) throw new Error('missing');
      return v;
    },
    async remove(id) {
      mem.meta.delete(id); [...mem.books.keys()].filter(k => k.startsWith(id + '/')).forEach(k => mem.books.delete(k));
      const d = await db(); if (!d) return;
      const keys = await req(d.transaction('books').objectStore('books').getAllKeys());
      const tx = d.transaction(['books', 'meta'], 'readwrite');
      keys.filter(k => String(k).startsWith(id + '/')).forEach(k => tx.objectStore('books').delete(k));
      tx.objectStore('meta').delete(id);
      await new Promise(res => { tx.oncomplete = res; tx.onerror = res; });
    }
  };

  function safe(id) { return String(id).replace(/[^\w.-]/g, '_'); }

  /* ---------- downloads (app only) ---------- */
  function b64(s) {
    const bin = atob(s), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  async function getBytes(url) {
    if (!native) {
      let r;
      try { r = await fetch(url); }
      catch (e) { throw new Error('This browser page isn’t allowed to download from that site. Open the link in your browser, save the file, then use “Add from a file”.'); }
      if (r.status === 404) { const e = new Error('not found'); e.notFound = true; throw e; }
      if (!r.ok) throw new Error('The server answered ' + r.status + '.');
      return new Uint8Array(await r.arrayBuffer());
    }
    const r = await HTTP.get({ url, responseType: 'arraybuffer', connectTimeout: 20000, readTimeout: 60000 });
    if (r.status === 404) { const e = new Error('not found'); e.notFound = true; throw e; }
    if (r.status < 200 || r.status >= 300) throw new Error('The server answered ' + r.status + '.');
    const d = r.data;
    if (typeof d === 'string') return b64(d);
    if (d instanceof ArrayBuffer) return new Uint8Array(d);
    if (d && d.buffer) return new Uint8Array(d.buffer);
    throw new Error('Unexpected download format.');
  }
  async function catalog(repo) {
    const confs = Sword.parseCatalog(await getBytes(repo.catalog));
    return confs.filter(c => Sword.kindOf(c)).map(c => ({ conf: c, kind: Sword.kindOf(c), meta: Sword.metaOf(c), why: Sword.unsupportedAny(c) }))
      .sort((a, b) => (a.why ? 1 : 0) - (b.why ? 1 : 0) || a.meta.name.localeCompare(b.meta.name));
  }
  async function downloadZip(repo, conf) {
    for (const name of Sword.zipNames(conf)) {
      try { return await getBytes(repo.zips + encodeURIComponent(name)); }
      catch (e) { if (!e.notFound) throw e; }
    }
    throw new Error('The module file wasn’t found on the server.');
  }

  window.Library = {
    native, REPOS, DIRECT, catalog, downloadZip, getBytes,
    get memoryOnly() { return memoryOnly; },
    store: native ? nativeStore : webStore
  };
})();
