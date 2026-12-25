/* Importers for +Bible: recognise a downloaded file and convert it.
   Result types:
     { type:'bible', meta, books }                      -> Bibles list (same shape as Sword.convertZip)
     { type:'book',  meta, book }                        -> Library (book, commentary or dictionary)
     { type:'lex',   meta, entries }                     -> word study (STEPBible lexicon)
     { type:'xref',  meta, books }                       -> related verses (OpenBible.info)
   Supported: SWORD Bible / commentary / general book / dictionary ZIPs, USFM ZIPs (eBible.org),
   OSIS XML and Zefania XML Bibles, CCEL ThML books, STEPBible TBESG/TBESH lexicons,
   OpenBible.info cross-references (ZIP or TXT). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./sword.js'), require('./vendor/fflate.js'));
  else root.Importers = factory(root.Sword, root.fflate);
})(typeof self !== 'undefined' ? self : this, function (Sword, fflate) {
  'use strict';

  const IDS = ['Gen','Exod','Lev','Num','Deut','Josh','Judg','Ruth','1Sam','2Sam','1Kgs','2Kgs','1Chr','2Chr','Ezra','Neh','Esth','Job','Ps','Prov','Eccl','Song','Isa','Jer','Lam','Ezek','Dan','Hos','Joel','Amos','Obad','Jonah','Mic','Nah','Hab','Zeph','Hag','Zech','Mal',
    'Matt','Mark','Luke','John','Acts','Rom','1Cor','2Cor','Gal','Eph','Phil','Col','1Thess','2Thess','1Tim','2Tim','Titus','Phlm','Heb','Jas','1Pet','2Pet','1John','2John','3John','Jude','Rev'];
  const NAMES = ['Genesis','Exodus','Leviticus','Numbers','Deuteronomy','Joshua','Judges','Ruth','1 Samuel','2 Samuel','1 Kings','2 Kings','1 Chronicles','2 Chronicles','Ezra','Nehemiah','Esther','Job','Psalms','Proverbs','Ecclesiastes','Song of Solomon','Isaiah','Jeremiah','Lamentations','Ezekiel','Daniel','Hosea','Joel','Amos','Obadiah','Jonah','Micah','Nahum','Habakkuk','Zephaniah','Haggai','Zechariah','Malachi',
    'Matthew','Mark','Luke','John','Acts','Romans','1 Corinthians','2 Corinthians','Galatians','Ephesians','Philippians','Colossians','1 Thessalonians','2 Thessalonians','1 Timothy','2 Timothy','Titus','Philemon','Hebrews','James','1 Peter','2 Peter','1 John','2 John','3 John','Jude','Revelation'];
  const USFM = 'GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV'.split(' ');
  const TSK = 'ge ex le nu de jos jud ru 1sa 2sa 1ki 2ki 1ch 2ch ezr ne es job ps pr ec so isa jer la eze da ho joe am ob jon mic na hab zep hag zec mal mt mr lu joh ac ro 1co 2co ga eph php col 1th 2th 1ti 2ti tit phm heb jas 1pe 2pe 1jo 2jo 3jo jude re'.split(' ');
  const STEP = 'gen exo lev num deu jos jdg rut 1sa 2sa 1ki 2ki 1ch 2ch ezr neh est job psa pro ecc sng isa jer lam ezk dan hos jol amo oba jon mic nam hab zep hag zec mal mat mrk luk jhn act rom 1co 2co gal eph php col 1th 2th 1ti 2ti tit phm heb jas 1pe 2pe 1jn 2jn 3jn jud rev'.split(' ');
  const ALIAS = {};
  IDS.forEach((id, i) => {
    for (const a of [id, USFM[i], TSK[i], STEP[i], NAMES[i].replace(/\s+/g, ''), NAMES[i]]) ALIAS[a.toLowerCase()] = id;
  });
  Object.assign(ALIAS, { ps:'Ps', psalm:'Ps', psa:'Ps', song:'Song', songofsongs:'Song', canticles:'Song', mat:'Matt', mk:'Mark', mrk:'Mark', lk:'Luke', jn:'John', jhn:'John', php:'Phil', phlm:'Phlm', jas:'Jas', jude:'Jude', jud:'Jude', rev:'Rev', apoc:'Rev', judg:'Judg', jdg:'Judg', eze:'Ezek', ezk:'Ezek', joel:'Joel', jol:'Joel', est:'Esth', esth:'Esth', is:'Isa', isa:'Isa' });
  const resolveBook = t => ALIAS[String(t || '').toLowerCase().replace(/\s+/g, '').replace(/\.$/, '')] || null;

  const decode = (b, enc) => Sword.decodeText(b, enc || 'UTF-8');
  const esc = s => String(s).replace(/&(?!#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const squash = s => s.replace(/\s+/g, ' ').replace(/\s*<br>\s*/g, '<br>').replace(/(<br>)+/g, '<br>').replace(/^(\s|<br>)+|(\s|<br>)+$/g, '');
  const slug = s => String(s || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'item';
  const unent = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
  /* "eng-kjv.osis.xml" -> KJV, "engwebp_usfm.zip" -> WEBP, "eng-gb-oeb" -> OEB */
  function stemAbbr(fileName, fallback) {
    let st = String(fileName || '').split('/').pop().replace(/\.(zip|xml|txt)$/i, '').replace(/\.(osis|zefania|usfx|usfm)$/i, '').replace(/[-_](usfm|usfx|osis|zefania)$/i, '');
    if (!st) st = String(fallback || 'BIBLE');
    st = st.replace(/^[a-z]{3}-(?:[a-z]{2}-)?/i, '').replace(/^(eng|spa|fra|deu|por|ita|nld|rus|chi|zho|kor|jpn|heb|grc|lat)(?=[a-z0-9]{2,}$)/i, '');
    return (st.replace(/[^A-Za-z0-9]/g, '') || String(fallback).replace(/[^A-Za-z0-9]/g, '')).toUpperCase().slice(0, 8);
  }
  const tick = () => new Promise(r => setTimeout(r, 0));

  /* "Rom 5:8", "Rom.5.8", "ge 1:1", "Bible:Rom.9.5", "|Rom|9|5|0|0|" -> "Rom.5.8" (or "Rom.5" for a chapter) */
  function refTarget(s) {
    s = String(s || '').replace(/^\w+:/, '').trim();
    let m = s.match(/^\|([^|]+)\|(\d+)\|(\d+)/);
    if (m) { const b = resolveBook(m[1]); return b ? b + '.' + m[2] + (m[3] !== '0' ? '.' + m[3] : '') : null; }
    m = s.match(/^([1-3]?\s?[A-Za-z]+)[\s.]+(\d+)(?:[:.](\d+))?/);
    if (!m) return null;
    const b = resolveBook(m[1]);
    return b ? b + '.' + m[2] + (m[3] ? '.' + m[3] : '') : null;
  }

  /* ---------------- generic markup -> safe html (ThML, OSIS notes, TEI, plain) ---------------- */
  const TOK = /<[^>]+>|[^<]+/g;
  const ATTR = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const attrs = t => { const a = {}; let m; ATTR.lastIndex = 0; while ((m = ATTR.exec(t))) a[m[1]] = m[2] !== undefined ? m[2] : m[3]; return a; };
  const KEEP = { i:'i', em:'em', b:'b', strong:'b', u:'em', sup:'sup', sub:'sub', blockquote:'blockquote', ol:'ol', ul:'ul', li:'li', table:'table', tr:'tr', td:'td', th:'td', hi:null };

  /* fragment converter used for ThML books, commentaries, dictionaries and general books.
     opts.skipFirstHeading drops the first heading (the section title is shown by the reader). */
  function markup(fragment, opts) {
    opts = opts || {};
    const out = [], notes = [];
    let buf = out, stack = [], skip = 0, noteBuf = null, firstHeading = !!opts.skipFirstHeading;
    for (const t of fragment.match(TOK) || []) {
      if (t[0] !== '<') { if (!skip) buf.push(t.replace(/&(?!#?\w+;)/g, '&amp;').replace(/>/g, '&gt;')); continue; }
      const closing = t[1] === '/', selfc = /\/\s*>$/.test(t);
      const nm = ((t.match(/^<\/?\s*([\w:.-]+)/) || [])[1] || '').toLowerCase();
      const a = closing ? {} : attrs(t);
      if (!nm || nm[0] === '!' || nm[0] === '?') continue;
      if (['index', 'pb', 'img', 'hr', 'insertindex', 'milestone', 'sync', 'figure', 'graphic', 'script', 'style'].includes(nm)) {
        if (nm === 'milestone' && a.type === 'x-p') buf.push('</p><p>');
        if ((nm === 'script' || nm === 'style') && !closing && !selfc) { skip++; stack.push([nm, '__skip']); }
        else if ((nm === 'script' || nm === 'style') && closing) { for (let i = stack.length - 1; i >= 0; i--) if (stack[i][0] === nm) { stack.splice(i, 1); skip--; break; } }
        continue;
      }
      if (nm === 'note') {
        if (!closing && !selfc) {
          if (a.type === 'crossReference' || a.type === 'x-strongsMarkup') { skip++; stack.push([nm, '__skip']); }
          else { noteBuf = []; buf = noteBuf; stack.push([nm, '__note']); }
        } else if (closing) {
          for (let i = stack.length - 1; i >= 0; i--) if (stack[i][0] === 'note') {
            const [, kind] = stack.splice(i, 1)[0];
            if (kind === '__skip') skip--;
            else if (kind === '__note') {
              const txt = squash(noteBuf.join('').replace(/<\/?p>/g, ' '));
              buf = out; noteBuf = null;
              if (txt) { notes.push(txt); buf.push('<sup class="fn" data-fn="' + notes.length + '">' + notes.length + '</sup>'); }
            }
            break;
          }
        }
        continue;
      }
      if (/^h[1-6]$/.test(nm) || nm === 'title' || nm === 'head') {
        if (!closing && !selfc) {
          if (firstHeading) { firstHeading = false; skip++; stack.push([nm, '__skip']); }
          else { buf.push('<h4>'); stack.push([nm, '</h4>']); }
        } else if (closing) {
          for (let i = stack.length - 1; i >= 0; i--) if (stack[i][0] === nm) { const c = stack.splice(i, 1)[0][1]; if (c === '__skip') skip--; else buf.push(c); break; }
        }
        continue;
      }
      if (skip) {
        if (closing) for (let i = stack.length - 1; i >= 0; i--) if (stack[i][0] === nm) { const c = stack.splice(i, 1)[0][1]; if (c === '__skip') skip--; break; }
        else if (!selfc) stack.push([nm, '']);
        continue;
      }
      if (closing) { for (let i = stack.length - 1; i >= 0; i--) if (stack[i][0] === nm) { buf.push(stack.splice(i, 1)[0][1]); break; } continue; }
      if (selfc) { if (nm === 'br' || nm === 'lb') buf.push('<br>'); continue; }
      let open = '', close = '';
      if (nm === 'p' || nm === 'div' && /^p$|paragraph/i.test(a.type || a.class || '')) { open = '<p>'; close = '</p>'; }
      else if (nm === 'scripref' || nm === 'reference' || nm === 'ref') {
        const r = refTarget(a.osisRef || a.osisref || a.parsed || a.passage || a.target || a.n || '');
        if (r) { open = '<a class="ref" data-r="' + r + '">'; close = '</a>'; }
      }
      else if (nm === 'hi') {
        const ty = a.type || a.rend || '';
        if (/bold/.test(ty)) { open = '<b>'; close = '</b>'; }
        else if (/italic/.test(ty)) { open = '<em>'; close = '</em>'; }
        else if (/super/.test(ty)) { open = '<sup>'; close = '</sup>'; }
        else if (/small/.test(ty)) { open = '<span class="sc">'; close = '</span>'; }
      }
      else if (nm === 'divinename') { open = '<span class="dn">'; close = '</span>'; }
      else if (nm === 'span' && /\bsc\b/.test(a.class || '')) { open = '<span class="sc">'; close = '</span>'; }
      else if (nm === 'orth' || nm === 'term') { open = '<b>'; close = '</b>'; }
      else if (nm === 'def') { open = '<p>'; close = '</p>'; }
      else if (nm === 'verse' || nm === 'lg') { open = '<div class="poem">'; close = '</div>'; }
      else if (nm === 'l') { open = '<span class="ln">'; close = '</span>'; }
      else if (nm === 'item') { open = '<li>'; close = '</li>'; }
      else if (nm === 'list') { open = '<ul>'; close = '</ul>'; }
      else if (nm === 'row') { open = '<tr>'; close = '</tr>'; }
      else if (nm === 'cell') { open = '<td>'; close = '</td>'; }
      else if (KEEP[nm]) { open = '<' + KEEP[nm] + '>'; close = '</' + KEEP[nm] + '>'; }
      buf.push(open); stack.push([nm, close]);
    }
    while (stack.length) { const c = stack.pop()[1]; if (c && c[0] === '<') out.push(c); }
    let h = squash(out.join('')).replace(/<p>\s*<\/p>/g, '').replace(/<\/p><p>(?=\s*<\/p>)/g, '');
    if (!/^<(p|h4|ul|ol|table|div|blockquote)/.test(h) && h) h = '<p>' + h + '</p>';
    h = h.replace(/<p>\s*<\/p>/g, '');
    if (notes.length) h += '<ol class="fns">' + notes.map((n, i) => '<li id="fn' + (i + 1) + '">' + n + '</li>').join('') + '</ol>';
    return h;
  }

  /* ---------------- SWORD modules ---------------- */
  function dataBase(conf, files) {
    let base = String(conf.DataPath || '').replace(/^\.\//, '').toLowerCase();
    return base;
  }
  function confFromZip(zipBytes) { return Sword.readZip(zipBytes); }

  async function swordCommentary(files, conf, v11n, progress) {
    const drv = { zcom:'z', zcom4:'z4', rawcom:'r', rawcom4:'r4' }[conf.ModDrv.toLowerCase()];
    const base = dataBase(conf, files).replace(/\/?$/, '/');
    const readers = { ot: Sword.openTestament(files, base, 'ot', drv), nt: Sword.openTestament(files, base, 'nt', drv) };
    if (!readers.ot && !readers.nt) throw new Error('The commentary files are missing from this ZIP.');
    const enc = conf.Encoding || 'Latin-1';
    const offs = { ot: 2, nt: 2 };
    const nodes = [], verses = {};
    let done = 0;
    for (const bk of v11n) {
      const start = offs[bk.t];
      offs[bk.t] += bk.v.reduce((a, b) => a + b, 0) + bk.v.length + 1;
      done++;
      const read = readers[bk.t];
      if (!read) continue;
      const name = NAMES[IDS.indexOf(bk.id)] || bk.id;
      const chapterNodes = [], vmap = {};
      let sum = 0;
      for (let c = 1; c <= bk.v.length; c++) {
        const parts = [];
        const intro = read(start + sum + c);
        const introRaw = intro ? decode(intro, enc).trim() : '';
        if (introRaw) { const h = markup(introRaw); vmap[c + ':0'] = h; parts.push('<h4>Chapter ' + c + '</h4>' + h); }
        let last = null, lastStart = 0, lastEnd = 0, lastHtml = '';
        const flush = () => { if (last !== null && lastHtml) parts.push('<h4>' + (lastStart === lastEnd ? 'Verse ' + lastStart : 'Verses ' + lastStart + '–' + lastEnd) + ' <a class="ref" data-r="' + bk.id + '.' + c + '.' + lastStart + '">' + esc(name + ' ' + c + ':' + lastStart) + '</a></h4>' + lastHtml); };
        for (let v = 1; v <= bk.v[c - 1]; v++) {
          const bytes = read(start + sum + c + v);
          const raw = bytes ? decode(bytes, enc).trim() : '';
          if (!raw) continue;
          if (raw === last && v === lastEnd + 1) { lastEnd = v; vmap[c + ':' + v] = lastHtml; continue; }   // linked entry spanning verses
          flush();
          last = raw; lastStart = lastEnd = v; lastHtml = markup(raw);
          vmap[c + ':' + v] = lastHtml;
        }
        flush();
        sum += bk.v[c - 1];
        if (parts.length) chapterNodes.push({ t: 'Chapter ' + c, d: 3, r: name + ' ' + c, h: parts.join('') });
      }
      if (chapterNodes.length) { nodes.push({ t: name, d: 2, r: name, h: '' }); nodes.push(...chapterNodes); verses[bk.id] = vmap; }
      if (progress) { await progress(done / v11n.length * 0.9, 'Converting ' + name + '…'); }
    }
    if (!nodes.length) throw new Error('No commentary text was found in this module.');
    nodes.verses = verses;
    return nodes;
  }

  async function swordGenBook(files, conf, progress) {
    const stem = dataBase(conf, files).replace(/\/$/, '');
    const get = ext => files[stem + ext];
    const idx = get('.idx'), dat = get('.dat'), bdt = get('.bdt');
    if (!idx || !dat || !bdt) throw new Error('The book files are missing from this ZIP.');
    const u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
    const i32 = (b, o) => b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24;
    const enc = conf.Encoding || 'UTF-8';
    const node = i => {
      const o = u32(idx, i * 4);
      const next = i32(dat, o + 4), child = i32(dat, o + 8);
      let e = o + 12; while (dat[e]) e++;
      const name = decode(dat.subarray(o + 12, e), enc);
      const ul = dat[e + 1] | dat[e + 2] << 8;
      let text = '';
      if (ul >= 8) { const off = u32(dat, e + 3), size = u32(dat, e + 7); text = size ? decode(bdt.subarray(off, off + size), enc) : ''; }
      return { name, next: next < 0 ? -1 : next / 4, child: child < 0 ? -1 : child / 4, text };
    };
    const nodes = [];
    let count = 0;
    const walk = async (i, depth) => {
      while (i >= 0) {
        const n = node(i);
        if (depth > 0) nodes.push({ t: depth === 1 && !n.name ? 'Introduction' : (n.name || 'Section'), d: Math.min(depth, 3), h: n.text.trim() ? markup(n.text, { skipFirstHeading: true }) : '' });
        if (++count % 200 === 0 && progress) await progress(0.5, 'Reading ' + count + ' sections…');
        if (n.child >= 0) await walk(n.child, depth + 1);
        i = n.next;
      }
    };
    await walk(0, 0);
    if (!nodes.length) throw new Error('No text was found in this book.');
    return nodes;
  }

  async function swordDictionary(files, conf, progress) {
    const stem = dataBase(conf, files).replace(/\/$/, '');
    const drv = conf.ModDrv.toLowerCase();
    const get = ext => files[stem + ext];
    const u32 = (b, o) => (b[o] | b[o + 1] << 8 | b[o + 2] << 16 | b[o + 3] << 24) >>> 0;
    const enc = conf.Encoding || 'UTF-8';
    const idx = get('.idx'), dat = get('.dat');
    if (!idx || !dat) throw new Error('The dictionary files are missing from this ZIP.');
    const entries = [];
    if (drv === 'zld') {
      const zdx = get('.zdx'), zdt = get('.zdt');
      if (!zdx || !zdt) throw new Error('The dictionary files are missing from this ZIP.');
      const blocks = new Map();
      for (let i = 0; i * 8 + 8 <= idx.length; i++) {
        const off = u32(idx, i * 8), sz = u32(idx, i * 8 + 4), rec = dat.subarray(off, off + sz);
        const nl = rec.indexOf(10); if (nl < 0) continue;
        const key = decode(rec.subarray(0, nl), enc).replace(/\r$/, '');
        const bn = u32(rec, nl + 1), en = u32(rec, nl + 5);
        let raw = blocks.get(bn);
        if (!raw) { const o = u32(zdx, bn * 8), s = u32(zdx, bn * 8 + 4); raw = fflate.unzlibSync(zdt.subarray(o, o + s)); blocks.set(bn, raw); }
        const eo = u32(raw, 4 + en * 8), es = u32(raw, 8 + en * 8);
        entries.push([key, decode(raw.subarray(eo, eo + es), enc).replace(/\0+$/, '')]);
      }
    } else {
      const rec = drv === 'rawld4' ? 8 : 6;
      for (let i = 0; i * rec + rec <= idx.length; i++) {
        const off = u32(idx, i * rec), sz = rec === 8 ? u32(idx, i * rec + 4) : (idx[i * rec + 4] | idx[i * rec + 5] << 8);
        const r = dat.subarray(off, off + sz), nl = r.indexOf(10);
        if (nl < 0) continue;
        entries.push([decode(r.subarray(0, nl), enc).replace(/\r$/, ''), decode(r.subarray(nl + 1), enc)]);
      }
    }
    const clean = entries.filter(e => e[0] && e[1].trim() && !/^\s*@LINK/.test(e[1]));
    if (!clean.length) throw new Error('No entries were found in this dictionary.');
    const numeric = clean.filter(e => /^\d+$/.test(e[0])).length > clean.length * 0.8;
    clean.sort((a, b) => numeric ? (+a[0] - +b[0]) : a[0].localeCompare(b[0]));
    const nodes = [];
    let group = null, n = 0;
    for (const [key, text] of clean) {
      const g = numeric ? (+key < 1 ? 'Introduction' : (Math.floor((+key - 1) / 100) * 100 + 1) + '–' + (Math.floor((+key - 1) / 100) * 100 + 100)) : (key.trim()[0] || '#').toUpperCase();
      if (g !== group) { group = g; nodes.push({ t: g, d: 2, h: '' }); }
      nodes.push({ t: numeric && +key < 1 ? 'About' : key.replace(/^0+(?=\d)/, ''), d: 3, h: markup(text) });
      if (++n % 500 === 0 && progress) await progress(0.4 + n / clean.length * 0.5, 'Converting entries…');
    }
    return nodes;
  }

  async function swordModule(zipBytes, v11n, progress) {
    const { files, confs } = confFromZip(zipBytes);
    const conf = confs.find(c => Sword.kindOf(c)) || confs[0];
    if (!conf) return null;
    const kind = Sword.kindOf(conf);
    const why = Sword.unsupportedAny(conf);
    if (why) throw new Error(why);
    if (kind === 'bible') {
      const res = await Sword.convertZip(zipBytes, v11n, async (d, t, id) => progress && progress(d / t * 0.9, 'Converting ' + (NAMES[IDS.indexOf(id)] || id) + '…'));
      return { type: 'bible', meta: res.meta, books: res.books };
    }
    const meta = Sword.metaOf(conf);
    let nodes;
    if (kind === 'commentary') nodes = await swordCommentary(files, conf, v11n, progress);
    else if (kind === 'book') nodes = await swordGenBook(files, conf, progress);
    else nodes = await swordDictionary(files, conf, progress);
    const cat = { commentary: 'Commentaries', book: 'Books', dictionary: 'Dictionaries' }[kind];
    const id = 'u.' + slug(conf._section);
    const feat = (conf._multi.Feature || []).join(' ');
    const strongs = /GreekDef/i.test(feat) ? 'G' : /HebrewDef/i.test(feat) ? 'H' : '';
    const verses = nodes.verses; delete nodes.verses;
    return { type: 'book', verses, meta: { id, kind: 'book', sub: kind, strongs, title: meta.name, author: meta.copyright || 'CrossWire SWORD module', license: meta.license, cat },
             book: { id, title: meta.name, author: meta.copyright || '', license: meta.license, about: meta.about, nodes } };
  }

  /* ---------------- USFM (eBible.org and others) ---------------- */
  const USFM_SKIP = /^(id|ide|h|toc\d*|toca\d*|mt\d*|mte\d*|imt\d*|is\d*|ip|ipi|ipr|iot|io\d*|im|imi|iq\d*|ib|ili\d*|iex|ie|rem|cl|cp|ca|va|vp|sts|usfm|cat|periph|r|sr|mr|rq|fig|esb|esbe)$/;
  const USFM_PARA = /^(p|m|pi\d*|pmo|pm|pmc|pmr|mi|nb|cls|li\d*|lh|lf|lim\d*|pc|pr|ph\d*|b)$/;
  const USFM_POETRY = /^(q\d*|qr|qc|qm\d*|qd)$/;
  /* split USFM at chapter and verse markers, then convert each verse's text */
  function usfmParse(text) {
    // put chapter/verse numbers into their own markers so the main loop can read them
    const chapters = [];
    const re = /\\c\s+(\d+)|\\v\s+(\d+)(?:[-–]\d+)?\s?/g;
    let last = 0, c = 0, out = [];
    const segs = [];
    let m;
    while ((m = re.exec(text))) {
      segs.push({ text: text.slice(last, m.index) });
      if (m[1]) segs.push({ c: +m[1] }); else segs.push({ v: +m[2] });
      last = re.lastIndex;
    }
    segs.push({ text: text.slice(last) });
    // run the marker parser on each verse's text, carrying titles/paragraph state between them
    let cur = 0, ver = 0, pendingTitles = '', pendingFlags = 0;
    const state = { red: false };
    for (const s of segs) {
      if (s.c) { cur = s.c; ver = 0; pendingFlags |= 1; continue; }
      if (s.v) { ver = s.v; continue; }
      if (!cur) continue;
      const res = usfmSegment(s.text, state);
      if (ver) {
        const arr = chapters[cur - 1] || (chapters[cur - 1] = []);
        while (arr.length < ver - 1) arr.push(['']);
        let flags = pendingFlags | res.flagsBefore;
        const titles = pendingTitles + res.titlesBefore;
        if (titles) flags |= 4;
        if (/class="sh"/.test(titles)) flags |= 1;
        const item = [res.html.replace(/^[\s\u00a0]+/, '')]; if (flags || titles) item.push(flags); if (titles) item.push(titles);
        if (res.allRed) { item[0] = item[0].replace(/<\/?r>/g, ''); item[1] = (item[1] || 0) | 2; if (item.length === 1) item.push(2); }
        arr[ver - 1] = arr[ver - 1] && arr[ver - 1][0] ? arr[ver - 1] : item;
        pendingTitles = res.titlesAfter; pendingFlags = res.flagsAfter;
        ver = 0;
      } else {
        pendingTitles += res.titlesBefore + res.titlesAfter;
        pendingFlags |= res.flagsBefore | res.flagsAfter;
      }
    }
    return chapters;
  }
  /* one verse's worth of USFM: text with character markers; titles/paragraphs at the end belong to the next verse */
  function usfmSegment(text, state) {
    const tokens = text.replace(/\r/g, '').match(/\\\+?[a-z]+\d*\*?|[^\\]+/gi) || [];
    const body = [];
    let titlesBefore = '', titlesAfter = '', flagsBefore = 0, flagsAfter = 0;
    let mode = 'normal', tbuf = [], tcls = '', skip = 0, wBuf = null;
    let redN = 0, blackN = 0;
    const hasText = () => body.join('').replace(/<[^>]+>/g, '').trim().length > 0;
    const closeTitle = () => {
      if (mode !== 'title') return;
      const h = squash(tbuf.join('')); tbuf = []; mode = 'normal';
      if (!h) return;
      const span = '<span class="' + tcls + '">' + h + '</span>';
      if (hasText()) titlesAfter += span; else titlesBefore += span;
    };
    for (const tok of tokens) {
      if (tok[0] !== '\\') {
        if (skip || mode === 'skip') continue;
        if (wBuf !== null) { wBuf += tok; continue; }
        let t = esc(tok);
        if (mode === 'title') { tbuf.push(t); continue; }
        if (t.trim()) { state.red ? redN++ : blackN++; if (state.red) t = '<r>' + t + '</r>'; }
        body.push(t);
        continue;
      }
      const end = tok.endsWith('*');
      const mk = tok.replace(/^\\\+?/, '').replace(/\*$/, '').toLowerCase();
      if (/^(f|fe|x|ef|ex)$/.test(mk)) { skip = end ? Math.max(0, skip - 1) : skip + 1; continue; }
      if (skip) continue;
      if (USFM_SKIP.test(mk)) { closeTitle(); if (!end) mode = 'skip'; continue; }
      if (/^(s\d*|ms\d*|sp|qa|d)$/.test(mk)) { closeTitle(); mode = 'title'; tcls = mk === 'd' ? 'ptitle' : 'sh'; continue; }
      if (USFM_PARA.test(mk)) { closeTitle(); mode = 'normal'; if (hasText()) flagsAfter |= 1; else flagsBefore |= 1; continue; }
      if (USFM_POETRY.test(mk)) { closeTitle(); mode = 'normal'; if (hasText()) body.push('<br>'); continue; }
      if (mk === 'wj') { state.red = !end; continue; }
      if (mk === 'w') {
        if (!end) { wBuf = ''; continue; }
        const raw = wBuf || ''; wBuf = null;
        const [word, at] = raw.split('|');
        const m = (at || '').match(/strong="([HG]?\d+)/i);
        let h = esc(word || '');
        if (m) { const s = m[1]; const n = /^[HG]/i.test(s) ? s[0].toUpperCase() + String(parseInt(s.slice(1), 10)) : s; h = '<w n="' + n + '">' + h + '</w>'; }
        if (mode === 'title') { tbuf.push(esc(word || '')); continue; }
        if ((word || '').trim()) { state.red ? redN++ : blackN++; if (state.red) h = '<r>' + h + '</r>'; }
        body.push(h);
        continue;
      }
      const CH = { add: ['<i>', '</i>'], nd: ['<span class="dn">', '</span>'], bd: ['<b>', '</b>'], it: ['<em>', '</em>'], em: ['<em>', '</em>'], sc: ['<span class="sc">', '</span>'], qs: ['<em>', '</em>'], bdit: ['<b><em>', '</em></b>'], sup: ['<sup>', '</sup>'] };
      if (CH[mk]) { (mode === 'title' ? tbuf : body).push(end ? CH[mk][1] : CH[mk][0]); continue; }
      if (mode === 'skip' && !end) { mode = 'normal'; }
    }
    closeTitle();
    return { html: squash(body.join('')), titlesBefore, titlesAfter, flagsBefore, flagsAfter, allRed: redN > 0 && blackN === 0 };
  }

  async function usfmBible(files, zipName, progress) {
    const names = Object.keys(files).filter(n => /\.(usfm|sfm|ptx)$/i.test(n));
    if (!names.length) return null;
    const books = {};
    let done = 0, title = '', copy = '';
    for (const n of names) {
      const text = decode(files[n], 'UTF-8');
      const m = text.match(/\\id\s+([A-Z0-9]{3})\s*([^\r\n]*)/);
      done++;
      if (!m) continue;
      const i = USFM.indexOf(m[1].toUpperCase());
      if (i < 0) continue;                                   // skip front matter and books outside the 66
      if (!title && m[2]) title = m[2].replace(/^[-\s]+/, '').trim();
      books[IDS[i]] = usfmParse(text).map(ch => (ch || []).map(v => v || ['']));
      if (progress) await progress(done / names.length * 0.9, 'Converting ' + NAMES[i] + '…');
    }
    if (!Object.keys(books).length) throw new Error('No Bible books were found in these USFM files.');
    const cp = Object.keys(files).find(n => /copr\.htm|copyright|license/i.test(n));
    if (cp) copy = unent(decode(files[cp], 'UTF-8').replace(/<script[^]*?<\/script>|<style[^]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 400);
    const stem = (zipName || 'usfm').replace(/\.[^.]+$/, '').replace(/_usfm$|-usfm$/i, '');
    const abbr = stemAbbr(stem, stem);
    const id = 'u.' + slug(stem);
    const ordered = {}; IDS.forEach(b => { if (books[b]) ordered[b] = books[b]; });
    const license = /public domain/i.test(copy) ? 'Public Domain' : (copy ? copy.slice(0, 140) : 'See the source of this file');
    return { type: 'bible', meta: { id, abbr, name: title || stem, lang: (stem.match(/^[a-z]{3}/i) || [''])[0], version: '', license, copyright: copy.slice(0, 200), about: copy, strongs: /<w n=/.test(JSON.stringify(ordered).slice(0, 200000)), red: true, books: Object.keys(ordered) }, books: ordered };
  }


  /* ---------------- USFX XML (eBible.org, open-bibles) ---------------- */
  async function usfxBible(xml, fileName, progress) {
    const books = {};
    let book = null, c = 0, v = 0, buf = null, inVerse = false;
    let pendingTitles = '', pendingFlags = 0, flags = 0, titles = '';
    let skip = 0, titleBuf = null, titleCls = '', red = false, redN = 0, blackN = 0, wNum = '';
    const stack = [];
    const SKIPEL = /^(id|ide|h|toc|rem|cl|f|fe|x|ef|ex|fig|periph|ca|va|cp|sts|languageCode|table)$/;
    const finish = () => {
      if (!inVerse || !book || !c || !v) { inVerse = false; return; }
      let html = squash(buf.join(''));
      let f = flags;
      if (redN > 0 && blackN === 0) { html = html.replace(/<\/?r>/g, ''); f |= 2; }
      if (titles) f |= 4;
      const ch = (books[book] = books[book] || []);
      const arr = ch[c - 1] || (ch[c - 1] = []);
      while (arr.length < v - 1) arr.push(['']);
      const item = [html]; if (f || titles) item.push(f); if (titles) item.push(titles);
      arr[v - 1] = item;
      inVerse = false; buf = null; flags = 0; titles = ''; redN = blackN = 0;
    };
    const text = t => {
      if (skip) return;
      if (titleBuf) { titleBuf.push(esc(unent(t))); return; }
      if (!inVerse) return;
      let h = esc(unent(t));
      if (wNum) h = '<w n="' + wNum + '">' + h + '</w>';
      if (t.trim()) { red ? redN++ : blackN++; if (red) h = '<r>' + h + '</r>'; }
      buf.push(h);
    };
    let n = 0;
    for (const t of xml.match(/<[^>]+>|[^<]+/g) || []) {
      if (t[0] !== '<') { text(t); continue; }
      if (t[1] === '?' || t[1] === '!') continue;
      const closing = t[1] === '/', selfc = /\/\s*>$/.test(t);
      const nm = (t.match(/^<\/?\s*([\w:.-]+)/) || [])[1] || '';
      const a = closing ? {} : attrs(t);
      if (SKIPEL.test(nm) || (nm === 'p' && /^(mt\d*|r|ms\d*|mr|sr|imt\d*|ip|is\d*|io\d*|iot|rem|cl)$/.test(a.sfm || a.style || ''))) {
        if (!closing && !selfc) { skip++; stack.push([nm, 'skip']); }
        else if (closing) { for (let i = stack.length - 1; i >= 0; i--) if (stack[i][0] === nm) { if (stack.splice(i, 1)[0][1] === 'skip') skip--; break; } }
        continue;
      }
      if (closing) {
        for (let i = stack.length - 1; i >= 0; i--) if (stack[i][0] === nm) {
          const [, kind] = stack.splice(i, 1)[0];
          if (kind === 'skip') skip--;
          else if (kind === 'title') { const h = squash(titleBuf.join('')); titleBuf = null; if (h) { const sp = '<span class="' + titleCls + '">' + h + '</span>'; if (inVerse && buf.join('').trim()) pendingTitles += sp; else if (inVerse) titles += sp; else pendingTitles += sp; if (titleCls === 'sh') pendingFlags |= 1; } }
          else if (kind === 'red') red = false;
          else if (kind === 'w') wNum = '';
          else if (kind && !skip && inVerse && !titleBuf) buf.push(kind);
          break;
        }
        continue;
      }
      if (skip) { if (!selfc) stack.push([nm, '']); continue; }
      if (nm === 'book') { finish(); book = resolveBook(a.id) || null; c = 0; if (++n % 6 === 0 && progress) await progress(n / 66 * 0.9, 'Converting books…'); continue; }
      if (nm === 'c') { finish(); c = parseInt(a.id, 10) || 0; pendingFlags |= 1; continue; }
      if (nm === 'v') { finish(); v = parseInt(a.id, 10) || 0; inVerse = true; buf = []; flags = pendingFlags; titles = pendingTitles; pendingFlags = 0; pendingTitles = ''; continue; }
      if (nm === 've') { finish(); continue; }
      if (nm === 's' || nm === 'd' || nm === 'ms' || nm === 'qa' || nm === 'sp') { if (!selfc) { titleBuf = []; titleCls = nm === 'd' ? 'ptitle' : 'sh'; stack.push([nm, 'title']); } continue; }
      if (nm === 'p') { if (!selfc) stack.push([nm, '']); if (inVerse && buf.join('').trim()) pendingFlags |= 1; else if (!inVerse) pendingFlags |= 1; continue; }
      if (nm === 'q') { if (inVerse && buf.join('').trim()) buf.push('<br>'); if (!selfc) stack.push([nm, '']); continue; }
      if (nm === 'b') { pendingFlags |= 1; continue; }
      if (nm === 'wj') { if (!selfc) { red = true; stack.push([nm, 'red']); } continue; }
      if (nm === 'w') { const sn = (a.s || a.strong || '').match(/([HG])0*(\d+)/i); if (!selfc) { wNum = sn ? sn[1].toUpperCase() + sn[2] : ''; stack.push([nm, 'w']); } continue; }
      const CH = { add: ['<i>', '</i>'], nd: ['<span class="dn">', '</span>'], bd: ['<b>', '</b>'], it: ['<em>', '</em>'], em: ['<em>', '</em>'], sc: ['<span class="sc">', '</span>'], qs: ['<em>', '</em>'] };
      if (CH[nm] && !selfc) { if (inVerse && !titleBuf) buf.push(CH[nm][0]); stack.push([nm, CH[nm][1]]); continue; }
      if (!selfc) stack.push([nm, '']);
    }
    finish();
    if (!Object.keys(books).length) return null;
    const ordered = {}; IDS.forEach(b => { if (books[b]) ordered[b] = books[b].map(ch => (ch || []).map(x => x || [''])); });
    const stem = (fileName || 'usfx').split('/').pop().replace(/\.usfx\.xml$|\.xml$/i, '');
    const first = (xml.match(/<book id="(?:GEN|MAT|PSA)"><id\b[^>]*>([^<]*)/) || xml.match(/<id\b[^>]*>([^<]*)/) || [])[1] || '';
    const name = first.replace(/^[-\s]+/, '').trim() || stem;
    const abbr = stemAbbr(fileName, stem);
    return { type: 'bible', meta: { id: 'u.' + slug(stem), abbr, name, lang: (xml.match(/<languageCode>([^<]+)/) || [])[1] || '', version: '', license: 'See the source of this file', copyright: '', about: '', strongs: /<w s="[HG]/.test(xml.slice(0, 200000)), red: /<wj>/.test(xml), books: Object.keys(ordered) }, books: ordered };
  }

  /* ---------------- OSIS XML Bible ---------------- */
  async function osisBible(xml, fileName, progress) {
    const work = (xml.match(/<work[^>]*>([^]*?)<\/work>/) || ['', ''])[1];
    const name = unent(((work.match(/<title[^>]*>([^<]*)/) || [])[1] || (xml.match(/osisIDWork="([^"]+)"/) || [])[1] || 'OSIS Bible').trim());
    const rights = unent(((work.match(/<rights[^>]*>([^<]*)/) || [])[1] || '').trim());
    const books = {};
    const re = /<verse\b[^>]*>|<\/verse>|<title\b[^>]*>[^]*?<\/title>|<div\b[^>]*type="(?:book|chapter)"[^>]*>|<chapter\b[^>]*>/g;
    let m, cur = null, curStart = 0, pendingTitles = '';
    const state = { red: false };
    const put = (id, raw) => {
      const p = id.split('.'); const b = resolveBook(p[0]); if (!b || !p[2]) return;
      const c = +p[1], v = +p[2];
      const ch = (books[b] = books[b] || []);
      const arr = ch[c - 1] || (ch[c - 1] = []);
      while (arr.length < v - 1) arr.push(['']);
      arr[v - 1] = Sword._osis(pendingTitles + raw, state);
      pendingTitles = '';
    };
    let count = 0;
    while ((m = re.exec(xml))) {
      const t = m[0];
      if (!cur && (t.startsWith('<div') || t.startsWith('<chapter'))) { pendingTitles = ''; continue; }
      if (t.startsWith('<title') && !cur) { if (!/type="(?:main|chapter|runningHead)"|canonical="false"/.test(t) || /type="psalm"/.test(t)) pendingTitles += t; continue; }
      if (t.startsWith('<verse')) {
        const a = attrs(t);
        if (a.eID) { if (cur) { put(cur, xml.slice(curStart, m.index)); cur = null; } continue; }
        if (cur) put(cur, xml.slice(curStart, m.index));
        cur = (a.osisID || a.sID || '').split(/\s+/)[0].replace(/\.seID.*$/, '');
        if (a.sID && !a.osisID) cur = a.sID.replace(/\.seID.*$/, '');
        curStart = re.lastIndex;
        if (++count % 2000 === 0 && progress) await progress(0.2 + Math.min(0.7, count / 31102 * 0.7), 'Reading verses…');
        continue;
      }
      if (t === '</verse>') { if (cur) { put(cur, xml.slice(curStart, m.index)); cur = null; } continue; }
    }
    if (!Object.keys(books).length) return null;
    const ordered = {}; IDS.forEach(b => { if (books[b]) ordered[b] = books[b].map(ch => (ch || []).map(v => v || [''])); });
    const abbr = stemAbbr(fileName, (xml.match(/osisIDWork="([^"]+)"/) || [])[1] || name);
    return { type: 'bible', meta: { id: 'u.' + slug(abbr + '-' + name), abbr, name, lang: '', version: '', license: rights || 'See the source of this file', copyright: rights, about: '', strongs: /strong:/.test(xml.slice(0, 400000)), red: /who="Jesus"/.test(xml.slice(0, 2000000)), books: Object.keys(ordered) }, books: ordered };
  }

  /* ---------------- Zefania XML Bible ---------------- */
  async function zefaniaBible(xml, fileName, progress) {
    const info = (xml.match(/<INFORMATION>([^]*?)<\/INFORMATION>/i) || ['', ''])[1];
    const name = unent(((info.match(/<title>([^<]*)/i) || [])[1] || (xml.match(/biblename="([^"]+)"/i) || [])[1] || 'Zefania Bible').trim());
    const rights = unent(((info.match(/<rights>([^<]*)/i) || [])[1] || '').trim());
    const abbr = stemAbbr(fileName, unent(((info.match(/<identifier>([^<]*)/i) || [])[1] || name).trim()));
    const books = {};
    const bookRe = /<BIBLEBOOK\b([^>]*)>([^]*?)<\/BIBLEBOOK>/gi;
    let bm, nb = 0;
    while ((bm = bookRe.exec(xml))) {
      const a = attrs(bm[1]); const n = +a.bnumber;
      if (!(n >= 1 && n <= 66)) continue;
      const id = IDS[n - 1], testament = n <= 39 ? 'H' : 'G';
      const chs = [];
      const chRe = /<CHAPTER\b([^>]*)>([^]*?)<\/CHAPTER>/gi; let cm;
      while ((cm = chRe.exec(bm[2]))) {
        const c = +attrs(cm[1]).cnumber; if (!c) continue;
        const arr = chs[c - 1] = [];
        const vRe = /<VERS\b([^>]*)>([^]*?)<\/VERS>/gi; let vm;
        while ((vm = vRe.exec(cm[2]))) {
          const v = +attrs(vm[1]).vnumber; if (!v) continue;
          let body = vm[2].replace(/<NOTE\b[^]*?<\/NOTE>/gi, '').replace(/<XREF\b[^]*?(<\/XREF>|\/>)/gi, '');
          let red = 0, black = 0;
          body = body.replace(/<STYLE\b[^>]*css="[^"]*(?:#ff0000|red)[^"]*"[^>]*>([^]*?)<\/STYLE>/gi, (m0, t) => '\u0001' + t + '\u0002');
          body = body.replace(/<gr\b([^>]*)>([^]*?)<\/gr>/gi, (m0, at, t) => { const s = (attrs(at).str || '').replace(/^[HG]/i, ''); return s ? '\u0003' + testament + parseInt(s, 10) + '\u0004' + t + '\u0005' : t; });
          body = body.replace(/<BR\s*\/?>/gi, '\u0006').replace(/<[^>]+>/g, '');
          body = esc(unent(body));
          if (/\u0001/.test(body)) { const plain = body.replace(/\u0001[^]*?\u0002/g, '').replace(/[\u0003-\u0006]/g, '').replace(/\d+/g, '').trim(); if (!plain) { black = 0; red = 1; } }
          body = body.replace(/\u0003(\w+)\u0004/g, '<w n="$1">').replace(/\u0005/g, '</w>').replace(/\u0006/g, '<br>');
          let flags = 0;
          if (red && !black) { body = body.replace(/[\u0001\u0002]/g, ''); flags |= 2; }
          else body = body.replace(/\u0001/g, '<r>').replace(/\u0002/g, '</r>');
          while (arr.length < v - 1) arr.push(['']);
          arr[v - 1] = flags ? [squash(body), flags] : [squash(body)];
        }
      }
      books[id] = chs.map(ch => (ch || []).map(v => v || ['']));
      if (++nb % 6 === 0 && progress) await progress(nb / 66 * 0.9, 'Converting ' + NAMES[n - 1] + '…');
    }
    if (!Object.keys(books).length) return null;
    const ordered = {}; IDS.forEach(b => { if (books[b]) ordered[b] = books[b]; });
    return { type: 'bible', meta: { id: 'u.' + slug(abbr + '-' + name), abbr, name, lang: '', version: '', license: rights || 'See the source of this file', copyright: rights, about: '', strongs: /<w n=/.test(JSON.stringify(ordered.Gen || ordered.Matt || []).slice(0, 50000)), red: true, books: Object.keys(ordered) }, books: ordered };
  }

  /* ---------------- CCEL ThML books ---------------- */
  async function thmlBook(xml, progress) {
    const meta = tag => { const m = xml.match(new RegExp('<' + tag + '[^>]*>([^]*?)</' + tag + '>')); return m ? unent(m[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() : ''; };
    const title = meta('DC.Title').replace(/^(ANF|NPNF\d?)[-_]?\d+\.\s*/, '') || meta('title') || 'Untitled book';
    const creator = meta('DC.Creator') || meta('authorID') || '';
    const rights = meta('DC.Rights') || 'Not stated';
    let body = xml.slice(Math.max(0, xml.indexOf('<ThML.body')));
    const re = /<(\/?)div(\d)\b([^>]*)>/g;
    const nodes = [], stack = [];
    const titles = {};
    const letters = x => unent(String(x).replace(/<[^>]+>/g, '')).toLowerCase().replace(/[^a-z]/g, '');
    const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    const roman = s => { let t = 0, p = 0; for (const ch of s.split('').reverse()) { const v = ROMAN[ch] || 0; t += v < p ? -v : v; p = Math.max(p, v); } return t; };
    const emit = (d, ttl, text, orig) => {
      let h = text.replace(/<[^>]+>|\s/g, '') ? markup(text, { skipFirstHeading: true }) : '';
      const m0 = h.match(/^\s*<p>([^]*?)<\/p>/);
      if (m0 && letters(m0[1]) && (letters(m0[1]) === letters(ttl) || letters(m0[1]) === letters(orig))) h = h.slice(m0[0].length);
      let r = ttl;
      const mm = ttl.match(/^(Chapter|Book|Section|Part)\s+([IVXLCDM]+)\b/);
      const work = titles[d - 1];
      if (mm && work) r = work.split(/\s+—\s+|[:.]\s/)[0].replace(/\.$/, '').slice(0, 40) + ', ' + { Chapter: 'ch.', Book: 'bk.', Section: 'sec.', Part: 'pt.' }[mm[1]] + ' ' + roman(mm[2]);
      nodes.push({ t: unent(ttl), d: Math.min(d, 3), r: unent(r), h });
    };
    let m, n = 0;
    while ((m = re.exec(body))) {
      const closing = m[1] === '/', d = +m[2];
      if (!closing) {
        if (stack.length && !stack[stack.length - 1].done) { const s = stack[stack.length - 1]; emit(s.d, s.t, body.slice(s.start, m.index), s.orig); s.done = true; }
        const a = attrs(m[3]);
        let ttl = (a.title || 'Section').replace(/\s+/g, ' ').trim();
        const st = (a.shorttitle || '').replace(/\s+/g, ' ').trim();
        if (st && st.length < 40 && !ttl.toLowerCase().includes(st.toLowerCase().replace(/\.$/, '')) && !st.toLowerCase().includes(ttl.toLowerCase().replace(/\.$/, '')) && st.split(' ')[0].toLowerCase() !== ttl.split(' ')[0].toLowerCase()) ttl = st + ' — ' + ttl;
        titles[d] = ttl;
        stack.push({ d, t: ttl, orig: a.title || '', start: re.lastIndex, done: false });
        if (++n % 100 === 0 && progress) await progress(Math.min(0.9, m.index / body.length), 'Converting sections…');
      } else if (stack.length) {
        const s = stack.pop();
        if (!s.done) emit(s.d, s.t, body.slice(s.start, m.index), s.orig);
      }
    }
    if (!nodes.length) {  // a ThML file without divisions: one section
      nodes.push({ t: title, d: 1, h: markup(body) });
    }
    const id = 'u.' + slug(title);
    return { type: 'book', meta: { id, kind: 'book', sub: 'book', title, author: creator, license: rights, cat: 'Books' }, book: { id, title, author: creator, license: rights, about: meta('description'), nodes } };
  }

  /* ---------------- STEPBible lexicons (TBESG / TBESH) ---------------- */
  function stepLexicon(text) {
    const isG = /TBESG|Greek/.test(text.slice(0, 600)), isH = /TBESH|Hebrew/.test(text.slice(0, 600));
    const lang = isG && !isH ? 'G' : isH && !isG ? 'H' : (/^G\d{4}/m.test(text) ? 'G' : 'H');
    const entries = {};
    let n = 0;
    for (const line of text.split(/\r?\n/)) {
      if (!/^[HG]\d{4}/.test(line)) continue;
      const f = line.split('\t');
      const num = String(parseInt(f[0].slice(1), 10));
      if (!num || entries[num]) continue;
      if (f[0][0] !== lang) continue;
      entries[num] = [f[3] || '', f[4] || '', f[6] || '', stepMeaning(f[7] || '')];
      n++;
    }
    if (!n) return null;
    const title = lang === 'G' ? 'STEPBible Greek lexicon (Abbott-Smith)' : 'STEPBible Hebrew lexicon (Abridged BDB)';
    const license = lang === 'G' ? 'CC BY 4.0, STEPBible.org and Tyndale House, Cambridge' : 'CC BY 4.0, STEPBible.org and Tyndale House; definitions from the Abridged BDB by Online Bible (ask Online Bible before using them in a project you share)';
    return { type: 'lex', meta: { id: 'lex.step-' + lang.toLowerCase(), kind: 'lex', lang, title, license, count: n }, entries };
  }
  function stepMeaning(h) {
    // <ref='Mat.5.43'>Mat.5:43</ref> -> tappable references; keep only simple formatting
    const out = []; const stack = [];
    for (const t of h.match(/<[^>]*>|[^<]+/g) || []) {
      if (t[0] !== '<') { out.push(t.replace(/&(?!#?\w+;)/g, '&amp;').replace(/>/g, '&gt;')); continue; }
      const closing = t[1] === '/';
      const nm = ((t.match(/^<\/?\s*([a-z]+)/i) || [])[1] || '').toLowerCase();
      if (nm === 'br') { out.push('<br>'); continue; }
      if (nm === 'ref') {
        if (closing) { out.push(stack.pop() || ''); continue; }
        const r = refTarget(((t.match(/ref\s*=\s*['"]([^'"]+)/i) || [])[1] || '').split(/[;,]/)[0]);
        if (r) { out.push('<a class="ref" data-r="' + r + '">'); stack.push('</a>'); } else stack.push('');
        continue;
      }
      if (['b', 'i', 'em', 'sup', 'sub'].includes(nm)) { out.push(closing ? '</' + nm + '>' : '<' + nm + '>'); continue; }
    }
    while (stack.length) out.push(stack.pop());
    return out.join('').replace(/__/g, '').replace(/(<br>\s*){3,}/g, '<br><br>').trim();
  }

  /* ---------------- OpenBible.info cross-references ---------------- */
  function openBible(text) {
    const books = {};
    let n = 0;
    const norm = s => {
      const p = s.split('-');
      const a = p[0].split('.'), b = resolveBook(a[0]);
      if (!b || !a[2]) return null;
      if (!p[1]) return b + '.' + a[1] + '.' + a[2];
      const z = p[1].split('.');
      if (z.length >= 3 && z[1] !== a[1]) return b + '.' + a[1] + '.' + a[2] + '-' + z[1] + ':' + z[2];
      return b + '.' + a[1] + '.' + a[2] + '-' + (z.length >= 3 ? z[2] : z[0]);
    };
    for (const line of text.split(/\r?\n/)) {
      const f = line.split('\t');
      if (f.length < 3 || !/^\d?[A-Za-z]+\.\d+\.\d+/.test(f[0])) continue;
      const votes = parseInt(f[2], 10) || 0;
      if (votes < 1) continue;
      const from = f[0].split('.'), b = resolveBook(from[0]), to = norm(f[1]);
      if (!b || !to) continue;
      const key = from[1] + ':' + from[2];
      ((books[b] = books[b] || {})[key] = books[b][key] || []).push([to, votes]);
      n++;
    }
    if (!n) return null;
    for (const b in books) for (const k in books[b]) books[b][k] = books[b][k].sort((x, y) => y[1] - x[1]).slice(0, 25);
    return { type: 'xref', meta: { id: 'xref.openbible', kind: 'xref', title: 'OpenBible.info cross-references', license: 'CC BY, OpenBible.info', count: n }, books };
  }

  /* ---------------- verse index: which sections of a book mention a verse or chapter ----------------
     -> { Gen: { "1:1": [[n, label, snippet], …], "1": [[n, label, snippet], …] }, … } */
  const plain = h => unent(h.replace(/<sup class="fn"[^>]*>\d+<\/sup>/g, '').replace(/<(p|br|h4|li|tr|div)\b[^>]*>/g, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ');
  function buildRefs(book, perKey) {
    perKey = perKey || 40;
    const out = {};
    const nodes = book.nodes;
    const label = n => { const nd = nodes[n]; return nd.r && nd.r !== nd.t ? nd.r : nd.t; };
    nodes.forEach((nd, n) => {
      if (!nd.h || nd.h.indexOf('data-r="') < 0) return;
      const seen = new Set();
      const re = /<a class="ref[^"]*" data-r="([^"]+)">([^]*?)<\/a>/g;
      let m;
      while ((m = re.exec(nd.h))) {
        const p = m[1].match(/^([1-3]?[A-Za-z]+)\.(\d+)(?:\.(\d+))?/);
        if (!p || IDS.indexOf(p[1]) < 0) continue;
        const key = p[3] ? p[2] + ':' + p[3] : p[2];
        if (seen.has(p[1] + key)) continue;
        seen.add(p[1] + key);
        const before = plain(nd.h.slice(Math.max(0, m.index - 600), m.index)).replace(/^[^<]*>/, '');
        const after = plain(nd.h.slice(re.lastIndex, re.lastIndex + 600)).replace(/<[^>]*$/, '');
        let a = before.slice(-90), z = after.slice(0, 70);
        if (before.length > 90) a = '…' + a.replace(/^\S*\s/, '');
        if (after.length > 70) z = z.replace(/\s\S*$/, '') + '…';
        const snip = (a + '[[' + plain(m[2]).trim() + ']]' + z).trim();
        const bk = (out[p[1]] = out[p[1]] || {});
        const arr = (bk[key] = bk[key] || []);
        if (arr.length < perKey) arr.push([n, label(n), snip]);
      }
    });
    return out;
  }

  /* turn an import into what gets stored: meta (shown in lists) and named parts */
  function pack(r) {
    if (r.type === 'bible') { r.meta.kind = 'bible'; return { meta: r.meta, parts: r.books }; }
    const parts = {};
    const meta = r.meta;
    if (r.type === 'book') {
      parts._book = r.book;
      const refs = buildRefs(r.book);
      meta.refBooks = Object.keys(refs);
      for (const b in refs) parts['r.' + b] = refs[b];
      if (r.verses) { meta.comBooks = Object.keys(r.verses); for (const b in r.verses) parts['c.' + b] = r.verses[b]; }
      if (meta.sub === 'dictionary') {
        const keys = {};
        r.book.nodes.forEach((nd, n) => { if (nd.d === 3 && nd.h) { const k = nd.t.toLowerCase().trim(); if (!(k in keys)) keys[k] = n; } });
        parts._keys = keys;
      }
      meta.sections = r.book.nodes.length;
    } else if (r.type === 'lex') parts._lex = r.entries;
    else if (r.type === 'xref') { meta.xBooks = Object.keys(r.books); for (const b in r.books) parts['x.' + b] = r.books[b]; }
    meta.abbr = meta.abbr || '';
    meta.added = Date.now();
    return { meta, parts };
  }

  /* ---------------- entry point ---------------- */
  async function importBytes(bytes, fileName, v11n, progress) {
    fileName = fileName || '';
    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (progress) await progress(0.02, 'Reading the file…');
    await tick();
    if (isZip) {
      const entries = fflate.unzipSync(bytes);
      const names = Object.keys(entries);
      if (names.some(n => /(^|\/)mods\.d\/[^/]+\.conf$/i.test(n) || /^[^/]+\.conf$/i.test(n))) {
        const r = await swordModule(bytes, v11n, progress); if (r) return r;
      }
      if (names.some(n => /\.(usfm|sfm|ptx)$/i.test(n))) {
        const files = {}; for (const n of names) files[n.split('/').pop()] = entries[n];
        const r = await usfmBible(files, fileName, progress); if (r) return r;
      }
      const textFile = names.filter(n => /\.(txt|xml|thml|osis|tsv)$/i.test(n)).sort((a, b) => entries[b].length - entries[a].length)[0];
      if (textFile) return importText(decode(entries[textFile], 'UTF-8'), textFile, progress);
      throw new Error('This ZIP doesn’t contain a format +Bible knows (SWORD module, USFM, USFX, OSIS, Zefania, ThML, STEPBible or OpenBible).');
    }
    return importText(decode(bytes, 'UTF-8'), fileName, progress);
  }
  async function importText(text, fileName, progress) {
    const head = text.slice(0, 4000);
    if (/<ThML[\s>]/i.test(head) || /<ThML\.head/i.test(text.slice(0, 20000))) return thmlBook(text, progress);
    if (/<XMLBIBLE/i.test(head)) { const r = await zefaniaBible(text, fileName, progress); if (r) return r; }
    if (/<usfx[\s>]/i.test(head)) { const r = await usfxBible(text, fileName, progress); if (r) return r; }
    if (/<osis[\s>]/i.test(head) || /<osisText/i.test(head)) { const r = await osisBible(text, fileName, progress); if (r) return r; }
    if (/TBES[GH]|Translators Brief lexicon/.test(head) || /^[HG]\d{4}\t/m.test(text.slice(0, 200000))) { const r = stepLexicon(text); if (r) return r; }
    if (/^From Verse\tTo Verse/m.test(head) || /^\d?[A-Za-z]+\.\d+\.\d+\t\d?[A-Za-z]+\.\d+\.\d+/m.test(head)) { const r = openBible(text); if (r) return r; }
    throw new Error('+Bible doesn’t recognise this file. It reads SWORD modules, eBible.org USFM or USFX files, OSIS or Zefania Bibles, CCEL ThML books, STEPBible lexicons and OpenBible.info cross-references.');
  }

  return { importBytes, importText, pack, buildRefs, refTarget, resolveBook, IDS, NAMES, _markup: markup, _usfm: usfmParse };
});
