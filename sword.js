/* SWORD module reader for the Bible app.
   Reads Bible modules (zText, zText4, RawText, RawText4) from a module ZIP,
   converts OSIS / GBF / ThML markup into the reader's verse format:
     [html, flags, titleHtml]   flags: 1 = new paragraph, 2 = whole verse red, 4 = title is pre-wrapped
   Needs fflate (vendor/fflate.js). Works in browsers and in Node (for testing). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./vendor/fflate.js'));
  else root.Sword = factory(root.fflate);
})(typeof self !== 'undefined' ? self : this, function (fflate) {
  'use strict';

  /* ---------- .conf files ---------- */
  function parseConf(text, file) {
    const lines = text.replace(/\r/g, '').split('\n');
    const conf = { _file: file || '', _multi: {} };
    let key = null;
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];
      if (!conf._section) {
        const m = line.match(/^\s*\[([^\]]+)\]/);
        if (m) { conf._section = m[1].trim(); continue; }
      }
      if (/^\s*#/.test(line) || !line.trim()) { key = null; continue; }
      const m = line.match(/^([\w.]+)\s*=\s*(.*)$/);
      let val;
      if (m) { key = m[1]; val = m[2]; }
      else if (key) { val = line; }  // continuation
      else continue;
      // trailing backslash continues the value on the next line
      while (/\\\s*$/.test(val) && i + 1 < lines.length) val = val.replace(/\\\s*$/, ' ') + lines[++i];
      if (m) {
        (conf._multi[key] = conf._multi[key] || []).push(val.trim());
        conf[key] = val.trim();
      }
    }
    return conf;
  }

  function cleanRtf(s) {
    return String(s || '').replace(/\\par\b\s*/g, '\n').replace(/\\qc\b|\\pard\b|\\u(-?\d+)\?/g, (m, u) => u ? String.fromCharCode(u < 0 ? u + 65536 : +u) : '').replace(/[ \t]+/g, ' ').trim();
  }

  const TEXT_DRIVERS = { ztext: 'z', ztext4: 'z4', rawtext: 'r', rawtext4: 'r4' };

  /* Is this module something the reader can open? Returns '' if yes, else the reason. */
  function unsupported(conf) {
    const drv = (conf.ModDrv || '').toLowerCase();
    if (!TEXT_DRIVERS[drv]) return 'Not a Bible text';
    if ('CipherKey' in conf) return conf.CipherKey ? 'Encrypted module (key included, not supported yet)' : 'Locked: needs an unlock key from the publisher';
    const v = (conf.Versification || 'KJV');
    if (v !== 'KJV') return 'Uses ' + v + ' verse numbering (only KJV numbering is supported for now)';
    if (drv[0] === 'z' && conf.CompressType && conf.CompressType.toUpperCase() !== 'ZIP') return conf.CompressType + ' compression is not supported';
    return '';
  }

  function isBible(conf) { return !!TEXT_DRIVERS[(conf.ModDrv || '').toLowerCase()]; }

  /* ---------- tar (for the catalog mods.d.tar.gz) ---------- */
  function untar(bytes) {
    const files = {};
    const dec = new TextDecoder('utf-8');
    let p = 0;
    while (p + 512 <= bytes.length) {
      const name = dec.decode(bytes.subarray(p, p + 100)).replace(/\0.*$/s, '');
      if (!name) break;
      const size = parseInt(dec.decode(bytes.subarray(p + 124, p + 136)).replace(/\0.*$/s, '').trim() || '0', 8);
      const type = String.fromCharCode(bytes[p + 156] || 48);
      const prefix = dec.decode(bytes.subarray(p + 345, p + 500)).replace(/\0.*$/s, '');
      p += 512;
      if (type === '0' || type === '\0') files[(prefix ? prefix + '/' : '') + name] = bytes.subarray(p, p + size);
      p += Math.ceil(size / 512) * 512;
    }
    return files;
  }

  /* Catalog: gzipped tar of mods.d/*.conf -> list of conf objects */
  function parseCatalog(gzBytes) {
    const tar = untar(fflate.gunzipSync(gzBytes));
    const out = [];
    for (const [name, data] of Object.entries(tar)) {
      if (!/\.conf$/i.test(name)) continue;
      const conf = parseConf(decodeText(data, 'UTF-8'), name.split('/').pop());
      if (conf._section) out.push(conf);
    }
    return out;
  }

  function decodeText(bytes, enc) {
    const utf8 = !enc || /utf-?8/i.test(enc);
    try { return new TextDecoder(utf8 ? 'utf-8' : 'windows-1252').decode(bytes); }
    catch (e) { return new TextDecoder('utf-8').decode(bytes); }
  }

  /* ---------- module text reader ---------- */
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }

  function openTestament(files, base, t, drv) {
    const get = n => files[(base + n).toLowerCase()];
    if (drv[0] === 'z') {
      const bzs = get(t + '.bzs'), bzv = get(t + '.bzv'), bzz = get(t + '.bzz');
      if (!bzs || !bzv || !bzz) return null;
      const rec = drv === 'z4' ? 12 : 10, blocks = new Map();
      return function (i) {
        const o = i * rec;
        if (o + rec > bzv.length) return null;
        const bn = u32(bzv, o), start = u32(bzv, o + 4), len = drv === 'z4' ? u32(bzv, o + 8) : u16(bzv, o + 8);
        if (!len) return null;
        let blk = blocks.get(bn);
        if (!blk) {
          const bo = u32(bzs, bn * 12), bs = u32(bzs, bn * 12 + 4);
          blk = fflate.unzlibSync(bzz.subarray(bo, bo + bs));
          blocks.clear(); blocks.set(bn, blk);   // books are read in order, so one block is enough
        }
        return blk.subarray(start, start + len);
      };
    }
    const dat = get(t), vss = get(t + '.vss');
    if (!dat || !vss) return null;
    const rec = drv === 'r4' ? 8 : 6;
    return function (i) {
      const o = i * rec;
      if (o + rec > vss.length) return null;
      const start = u32(vss, o), len = drv === 'r4' ? u32(vss, o + 4) : u16(vss, o + 4);
      return len ? dat.subarray(start, start + len) : null;
    };
  }

  /* ---------- markup -> reader html ---------- */
  const TOK = /<[^>]+>|[^<]+/g;
  const ATTR = /([\w.:-]+)="([^"]*)"/g;
  const attrsOf = t => { const a = {}; let m; ATTR.lastIndex = 0; while ((m = ATTR.exec(t))) a[m[1]] = m[2]; return a; };
  const escText = s => s.replace(/&(?!#?\w+;)/g, '&amp;').replace(/>/g, '&gt;');
  const strongs = lemma => (lemma.match(/strong:([HG])0*(\d+)/g) || []).map(s => s.replace(/strong:([HG])0*(\d+)/, '$1$2')).join(' ');
  const squash = s => s.replace(/\s+/g, ' ').replace(/\s*<br>\s*/g, '<br>').replace(/(<br>)+/g, '<br>').replace(/^(\s|<br>)+|(\s|<br>)+$/g, '');

  function osis(raw, state) {
    const body = [], titles = [];
    let buf = body, tbuf = null;
    const stack = [];
    let skip = 0, flags = 0, red = 0, black = 0;
    const toks = raw.match(TOK) || [];
    for (const t of toks) {
      if (t[0] !== '<') {
        if (skip) continue;
        let txt = escText(t);
        if (txt.trim() && buf === body) state.red ? red++ : black++;
        if (state.red && txt.trim()) txt = '<r>' + txt + '</r>';
        buf.push(txt);
        continue;
      }
      const closing = t[1] === '/', selfc = /\/\s*>$/.test(t);
      const name = (t.match(/^<\/?\s*([\w:]+)/) || [])[1] || '';
      const a = closing ? {} : attrsOf(t);
      // elements whose content is dropped (footnotes, cross-references, chapter titles)
      if (!closing && !selfc && (name === 'note' || (name === 'title' && /chapter|runningHead/.test(a.type || '')))) {
        skip++; stack.push(['__skip:' + name, '']); continue;
      }
      if (closing && skip) {
        const i = stack.map(x => x[0]).lastIndexOf('__skip:' + name);
        if (i >= 0) { stack.splice(i, 1); skip--; }
        continue;
      }
      if (name === 'note') continue;
      if (skip) continue;
      if (name === 'q' && a.who === 'Jesus') {
        if (selfc) { if ('sID' in a) state.red = true; else if ('eID' in a) state.red = false; }
        else if (!closing) { state.red = true; stack.push(['q', '']); }
        continue;
      }
      if (name === 'milestone') {
        if (a.type === 'x-p') flags |= 1;
        else if (a.type === 'line') buf.push('<br>');
        else if (a.type === 'cQuote' && a.marker) buf.push(escText(a.marker));
        continue;
      }
      if (name === 'l' && (closing || (selfc && 'eID' in a))) { buf.push('<br>'); if (closing) popTo('l'); continue; }
      if (closing) { popTo(name); continue; }
      if (selfc) { if (name === 'lb' && a.type !== 'x-end-paragraph') buf.push(' '); continue; }
      if (name === 'w') {
        const s = strongs(a.lemma || '');
        if (s) { buf.push('<w n="' + s + '">'); stack.push(['w', '</w>']); } else stack.push(['w', '']);
      } else if (name === 'transChange') {
        if (a.type === 'added') { buf.push('<i>'); stack.push([name, '</i>']); } else stack.push([name, '']);
      } else if (name === 'hi') {
        const ty = a.type || '';
        if (ty === 'italic') { buf.push('<em>'); stack.push([name, '</em>']); }
        else if (ty === 'bold') { buf.push('<b>'); stack.push([name, '</b>']); }
        else if (ty === 'small-caps') { buf.push('<span class="dn">'); stack.push([name, '</span>']); }
        else stack.push([name, '']);
      } else if (name === 'divineName') {
        buf.push('<span class="dn">'); stack.push([name, '</span>']);
      } else if (name === 'title') {
        const section = (a.type === 'section' || (!a.type && a.canonical !== 'true')) && a.type !== 'psalm';
        tbuf = []; buf = tbuf;
        stack.push(['title', section ? 'sh' : 'ptitle']);
      } else stack.push([name, '']);
    }
    while (stack.length) { const [n, c] = stack.pop(); if (n === 'title') finishTitle(c); else if (c && !n.startsWith('__skip')) buf.push(c); }
    function popTo(n) {
      for (let i = stack.length - 1; i >= 0; i--) if (stack[i][0] === n) {
        const [tag, close] = stack.splice(i, 1)[0];
        if (tag === 'q') state.red = false;
        else if (tag === 'title') finishTitle(close);
        else if (close) buf.push(close);
        return;
      }
    }
    function finishTitle(cls) {
      const h = squash((tbuf || []).join('').replace(/<\/?r>/g, ''));
      if (h) titles.push('<span class="' + cls + '">' + h + '</span>');
      if (cls === 'sh' && h) flags |= 1;
      buf = body; tbuf = null;
    }
    return finish(body, titles, flags, red, black);
  }

  function finish(body, titles, flags, red, black) {
    let html = squash(body.join(''));
    if (red > 0 && black === 0) { html = html.replace(/<\/?r>/g, ''); flags |= 2; }
    const item = [html];
    let title = titles.join('');
    if (title) flags |= 4;
    if (flags || title) item.push(flags);
    if (title) item.push(title);
    return item;
  }

  function gbf(raw, state) {
    let s = raw.replace(/<RF>[\s\S]*?<Rf>/g, '');
    const titles = [];
    s = s.replace(/<TS>([\s\S]*?)<Ts>/g, (m, t) => { titles.push('<span class="sh">' + escText(t.replace(/<[^>]+>/g, '').trim()) + '</span>'); return ''; });
    let flags = 0;
    s = s.replace(/<FR>/g, '\u0001').replace(/<Fr>/g, '\u0002').replace(/<FI>/g, '\u0003').replace(/<Fi>/g, '\u0004').replace(/<CM>/g, ' ').replace(/<CL>/g, '\u0005').replace(/<[^>]*>/g, '');
    s = escText(s).replace(/\u0001/g, '<r>').replace(/\u0002/g, '</r>').replace(/\u0003/g, '<i>').replace(/\u0004/g, '</i>').replace(/\u0005/g, '<br>');
    if (/<CM>/.test(raw)) flags |= 1;
    return finish([s], titles.filter(t => t !== '<span class="sh"></span>'), flags, 0, 1);
  }

  function thml(raw) {
    let s = raw.replace(/<note[\s\S]*?<\/note>/gi, '').replace(/<scripRef[\s\S]*?<\/scripRef>/gi, '');
    const titles = [];
    s = s.replace(/<(?:h\d|div class="sectionhead")[^>]*>([\s\S]*?)<\/(?:h\d|div)>/gi, (m, t) => { titles.push('<span class="sh">' + escText(t.replace(/<[^>]+>/g, '').trim()) + '</span>'); return ''; });
    s = s.replace(/<font color="?red"?>([\s\S]*?)<\/font>/gi, '\u0001$1\u0002').replace(/<i>/gi, '\u0003').replace(/<\/i>/gi, '\u0004').replace(/<br\s*\/?>/gi, '\u0005').replace(/<[^>]*>/g, '');
    s = escText(s).replace(/\u0001/g, '<r>').replace(/\u0002/g, '</r>').replace(/\u0003/g, '<i>').replace(/\u0004/g, '</i>').replace(/\u0005/g, '<br>');
    return finish([s], titles, /<p\b/i.test(raw) ? 1 : 0, 0, 1);
  }

  const plain = raw => finish([escText(raw.replace(/<[^>]*>/g, ''))], [], 0, 0, 1);

  /* ---------- module ZIP -> reader data ---------- */
  function readZip(zipBytes) {
    const entries = fflate.unzipSync(zipBytes);
    const files = {}, confs = [];
    for (const [name, data] of Object.entries(entries)) {
      const n = name.replace(/\\/g, '/').replace(/^\.\//, '');
      files[n.toLowerCase()] = data;
      if (/(^|\/)mods\.d\/[^/]+\.conf$/i.test(n) || (/\.conf$/i.test(n) && !n.includes('/'))) confs.push(parseConf(decodeText(data, 'UTF-8'), n.split('/').pop()));
    }
    return { files, confs: confs.filter(c => c._section) };
  }

  function metaOf(conf) {
    return {
      id: conf._section,
      abbr: conf.Abbreviation || conf._section,
      name: cleanRtf(conf.Description) || conf._section,
      lang: conf.Lang || '',
      version: conf.Version || '',
      license: cleanRtf(conf.DistributionLicense || 'Not stated'),
      copyright: cleanRtf(conf.ShortCopyright || conf.Copyright || ''),
      about: cleanRtf(conf.About || '').slice(0, 4000),
      strongs: /StrongsNumbers/i.test((conf._multi.Feature || []).join(' ')) || /Strongs|Lemma/i.test((conf._multi.GlobalOptionFilter || []).join(' ')),
      red: /RedLetter/i.test((conf._multi.GlobalOptionFilter || []).join(' ')),
      size: +conf.InstallSize || 0
    };
  }

  /* Convert a module ZIP. v11n: [{id, t:'ot'|'nt', v:[verse counts]}]. onProgress(done, total, bookId).
     Returns { meta, books: { Gen: [chapters...] } } or throws Error(reason). */
  async function convertZip(zipBytes, v11n, onProgress) {
    const { files, confs } = readZip(zipBytes);
    const conf = confs.find(isBible);
    if (!conf) throw new Error(confs.length ? 'This module is not a Bible (it may be a commentary or dictionary).' : 'This ZIP has no SWORD module in it.');
    const why = unsupported(conf);
    if (why) throw new Error(why);
    const drv = TEXT_DRIVERS[conf.ModDrv.toLowerCase()];
    let base = (conf.DataPath || '').replace(/^\.\//, '');
    if (drv[0] === 'z' || !/\/[^/]+$/.test(base) || base.endsWith('/')) base = base.replace(/\/?$/, '/');
    else base = base.replace(/[^/]+$/, '');            // rawtext DataPath may end in a file stem
    const readers = { ot: openTestament(files, base, 'ot', drv), nt: openTestament(files, base, 'nt', drv) };
    if (!readers.ot && !readers.nt) throw new Error('The module files are missing from this ZIP.');
    const src = (conf.SourceType || '').toUpperCase();
    const enc = conf.Encoding || 'Latin-1';
    const conv = src === 'OSIS' ? osis : src === 'GBF' ? gbf : src === 'THML' ? thml : (raw => /<\w/.test(raw) ? osis(raw, { red: false }) : plain(raw));
    const books = {};
    let total = v11n.length, done = 0;
    const offs = { ot: 2, nt: 2 };
    for (const bk of v11n) {
      const start = offs[bk.t];
      offs[bk.t] += bk.v.reduce((a, b) => a + b, 0) + bk.v.length + 1;
      const read = readers[bk.t];
      done++;
      if (!read) continue;
      const state = { red: false };
      const chapters = [];
      let any = false, sum = 0;
      for (let c = 1; c <= bk.v.length; c++) {
        const verses = [];
        for (let v = 1; v <= bk.v[c - 1]; v++) {
          const bytes = read(start + sum + c + v);
          const raw = bytes ? decodeText(bytes, enc) : '';
          if (raw.trim()) any = true;
          verses.push(raw.trim() ? conv(raw, state) : ['']);
        }
        sum += bk.v[c - 1];
        chapters.push(verses);
      }
      if (any) books[bk.id] = chapters;
      if (onProgress) await onProgress(done, total, bk.id);
    }
    if (!Object.keys(books).length) throw new Error('No Bible text was found in this module.');
    const meta = metaOf(conf);
    meta.books = Object.keys(books);
    return { meta, books };
  }

  /* Candidate ZIP file names for a catalog entry (repositories name them differently). */
  function zipNames(conf) {
    const s = conf._section, f = (conf._file || '').replace(/\.conf$/i, '');
    return [...new Set([s, f, s.toLowerCase(), s.toUpperCase()].filter(Boolean))].map(n => n + '.zip');
  }

  const MOD_KINDS = { ztext:'bible', ztext4:'bible', rawtext:'bible', rawtext4:'bible', zcom:'commentary', zcom4:'commentary', rawcom:'commentary', rawcom4:'commentary', rawgenbook:'book', rawld:'dictionary', rawld4:'dictionary', zld:'dictionary' };
  function kindOf(conf){ return MOD_KINDS[(conf.ModDrv || '').toLowerCase()] || ''; }
  function unsupportedAny(conf){
    const k = kindOf(conf);
    if(!k) return 'Not a supported module type (' + (conf.ModDrv || 'unknown') + ')';
    if(k === 'bible') return unsupported(conf);
    if('CipherKey' in conf) return 'Locked: needs an unlock key from the publisher';
    if(k === 'commentary' && (conf.Versification || 'KJV') !== 'KJV') return 'Uses ' + conf.Versification + ' verse numbering (only KJV numbering is supported for now)';
    if((k === 'commentary' || k === 'dictionary') && /^z/i.test(conf.ModDrv) && conf.CompressType && conf.CompressType.toUpperCase() !== 'ZIP') return conf.CompressType + ' compression is not supported';
    return '';
  }
  return { parseConf, parseCatalog, untar, convertZip, unsupported, unsupportedAny, kindOf, isBible, metaOf, zipNames, cleanRtf, readZip, openTestament, decodeText, _osis: osis };
});
