const {PDFDocument, degrees, StandardFonts} = PDFLib;
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const $ = s => document.querySelector(s);

/* [name, id, description]; tools without a description are placeholders. */
const CATS = [
 ['Organize PDF', '#e5322d', [['Merge PDF','merge','Combine several PDFs into one, in the order listed.'],['Split PDF','split','Split into separate PDFs by page range.'],['Remove Pages','remove','Delete the pages you don’t need.'],['Extract Pages','extract','Save selected pages as a new PDF.'],['Organize PDF','organize'],['Scan to PDF','scan']], 'Visual page reordering and camera scanning are not built yet.'],
 ['Optimize PDF', '#16a34a', [['Compress PDF','compress','Reduce file size by recompressing pages as images.'],['Repair PDF','repair'],['OCR PDF','ocr']], 'Repair and OCR need extra processing (Tesseract.js or a backend) and are not wired up yet.'],
 ['Convert to PDF', '#f59e0b', [['JPG to PDF','img2pdf','Turn JPG or PNG images into one PDF.'],['Word to PDF','word2pdf'],['PowerPoint to PDF','ppt2pdf'],['Excel to PDF','xls2pdf'],['HTML to PDF','html2pdf']], 'Accurate Office and HTML conversion needs a server-side converter such as LibreOffice.'],
 ['Convert from PDF', '#2563eb', [['PDF to JPG','pdf2jpg','Export every page as a JPG image.'],['PDF to Word','pdf2word'],['PDF to PowerPoint','pdf2ppt'],['PDF to Excel','pdf2xls'],['PDF to PDF/A','pdf2a']], 'Converting PDFs to Office formats or PDF/A needs a server-side converter.'],
 ['Edit PDF', '#7c3aed', [['Rotate PDF','rotate','Rotate all pages or selected pages.'],['Add Page Numbers','numbers','Stamp page numbers on every page.'],['Add Watermark','watermark','Add a diagonal text watermark.'],['Crop PDF','crop'],['Edit PDF','edit'],['PDF Forms','forms']], 'Interactive editing is not built yet.'],
 ['PDF Security', '#0891b2', [['Unlock PDF','unlock'],['Protect PDF','protect'],['Sign PDF','sign'],['Redact PDF','redact'],['Compare PDF','compare']], 'Encryption, signing and true redaction need a backend or additional libraries.'],
 ['PDF Intelligence', '#db2777', [['AI Summarizer','summarize'],['Translate PDF','translate'],['PDF to Markdown','md']], 'This needs an AI or translation API, which requires a backend.']
];
const TOOLS = {};
CATS.forEach(([cat, color, list, note]) => list.forEach(([name, id, desc]) => TOOLS[id] = {name, id, color, desc, note: desc ? null : note}));

const sel = (k, l, o) => ({k, l, o});
const txt = (k, l, p, v) => ({k, l, p, v});
const OPTS = {
 split: [txt('ranges','Page ranges','e.g. 1-3, 4-6 (blank = every page)')],
 remove: [txt('pages','Pages to remove','e.g. 2, 5-7')],
 extract: [txt('pages','Pages to extract','e.g. 1, 3-5')],
 rotate: [sel('angle','Rotation',[['90','90° clockwise'],['180','180°'],['270','90° counter-clockwise']]), txt('pages','Pages','blank = all pages')],
 numbers: [sel('pos','Position',[['c','Bottom center'],['r','Bottom right'],['l','Bottom left']])],
 watermark: [txt('text','Watermark text','',  'CONFIDENTIAL'), txt('size','Font size','','60'), sel('op','Opacity',[['0.15','Light'],['0.3','Medium'],['0.5','Strong']])],
 compress: [sel('q','Compression',[['0.5','Strong (smallest)'],['0.7','Balanced'],['0.85','Light']])],
 pdf2jpg: [sel('scale','Quality',[['1.5','Standard'],['2.5','High']])]
};
const MULTI = new Set(['merge', 'img2pdf']);

/* ---------- helpers ---------- */
const base = f => f.name.replace(/\.[^.]+$/, '');
const pdfBlob = b => new Blob([b], {type: 'application/pdf'});
const loadDoc = async f => PDFDocument.load(await f.arrayBuffer(), {ignoreEncryption: true});
const saved = async (f, tag, d) => [{name: `${base(f)}_${tag}.pdf`, blob: pdfBlob(await d.save())}];
function parse(s, n, allIfBlank) {
 s = (s || '').trim();
 if (!s) { if (allIfBlank) return [...Array(n).keys()]; throw Error('Enter page numbers, for example 1-3, 5.'); }
 const set = new Set();
 for (const part of s.split(',')) {
  const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
  if (!m) throw Error(`“${part.trim()}” isn’t a valid page range.`);
  let a = +m[1], b = +(m[2] || m[1]); if (a > b) [a, b] = [b, a];
  if (a < 1 || b > n) throw Error(`Pages must be between 1 and ${n}.`);
  for (let i = a; i <= b; i++) set.add(i - 1);
 }
 return [...set].sort((x, y) => x - y);
}
async function subset(src, idx) { const d = await PDFDocument.create(); (await d.copyPages(src, idx)).forEach(p => d.addPage(p)); return d; }
async function render(pdf, i, scale) {
 const p = await pdf.getPage(i), v = p.getViewport({scale}), c = document.createElement('canvas');
 c.width = v.width; c.height = v.height;
 await p.render({canvasContext: c.getContext('2d'), viewport: v}).promise; return c;
}
const toJpg = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));
const loadImg = f => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(Error(`Can’t read image ${f.name}.`)); im.src = URL.createObjectURL(f); });

/* ---------- PDF operations: (files, options, progress) => [{name, blob}] ---------- */
const RUN = {
 async merge(fs, o, pg) {
  const d = await PDFDocument.create();
  for (const [i, f] of fs.entries()) { const s = await loadDoc(f); (await d.copyPages(s, s.getPageIndices())).forEach(p => d.addPage(p)); pg((i + 1) / fs.length); }
  return [{name: 'merged.pdf', blob: pdfBlob(await d.save())}];
 },
 async split(fs, o, pg) {
  const s = await loadDoc(fs[0]), n = s.getPageCount();
  const parts = o.ranges.trim() ? o.ranges.split(',') : [...Array(n).keys()].map(i => String(i + 1));
  const out = [];
  for (const [i, part] of parts.entries()) { out.push(...await saved(fs[0], 'part' + (i + 1), await subset(s, parse(part, n)))); pg((i + 1) / parts.length); }
  return out;
 },
 async extract(fs, o) { const s = await loadDoc(fs[0]); return saved(fs[0], 'extracted', await subset(s, parse(o.pages, s.getPageCount()))); },
 async remove(fs, o) {
  const s = await loadDoc(fs[0]), n = s.getPageCount(), del = new Set(parse(o.pages, n));
  const keep = [...Array(n).keys()].filter(i => !del.has(i));
  if (!keep.length) throw Error('You can’t remove every page.');
  return saved(fs[0], 'trimmed', await subset(s, keep));
 },
 async rotate(fs, o) {
  const d = await loadDoc(fs[0]);
  parse(o.pages, d.getPageCount(), true).forEach(i => { const p = d.getPage(i); p.setRotation(degrees((p.getRotation().angle + +o.angle) % 360)); });
  return saved(fs[0], 'rotated', d);
 },
 async numbers(fs, o) {
  const d = await loadDoc(fs[0]), font = await d.embedFont(StandardFonts.Helvetica);
  d.getPages().forEach((p, i) => {
   const w = p.getWidth(), t = String(i + 1), tw = font.widthOfTextAtSize(t, 11);
   p.drawText(t, {x: o.pos === 'l' ? 36 : o.pos === 'r' ? w - 36 - tw : (w - tw) / 2, y: 24, size: 11, font});
  });
  return saved(fs[0], 'numbered', d);
 },
 async watermark(fs, o) {
  const t = o.text.trim(); if (!t) throw Error('Enter the watermark text.');
  const d = await loadDoc(fs[0]), font = await d.embedFont(StandardFonts.HelveticaBold), s = +o.size || 60;
  const tw = font.widthOfTextAtSize(t, s);
  d.getPages().forEach(p => p.drawText(t, {x: p.getWidth() / 2 - tw * .3536 + s * .212, y: p.getHeight() / 2 - tw * .3536 - s * .212, size: s, font, rotate: degrees(45), opacity: +o.op, color: PDFLib.rgb(.45, .45, .45)}));
  return saved(fs[0], 'watermarked', d);
 },
 async compress(fs, o, pg) {
  const f = fs[0], pdf = await pdfjsLib.getDocument({data: await f.arrayBuffer()}).promise, d = await PDFDocument.create();
  for (let i = 1; i <= pdf.numPages; i++) {
   const v = (await pdf.getPage(i)).getViewport({scale: 1});
   const img = await d.embedJpg(await (await toJpg(await render(pdf, i, 1.4), +o.q)).arrayBuffer());
   d.addPage([v.width, v.height]).drawImage(img, {x: 0, y: 0, width: v.width, height: v.height});
   pg(i / pdf.numPages);
  }
  const blob = pdfBlob(await d.save()), r = blob.size >= f.size ? [{name: f.name, blob: f}] : [{name: base(f) + '_compressed.pdf', blob}];
  r.note = blob.size >= f.size ? 'This file is already well optimized, so the original is returned.' : 'Pages were converted to images, so text is no longer selectable.';
  return r;
 },
 async img2pdf(fs, o, pg) {
  let doc;
  for (const [i, f] of fs.entries()) {
   const im = await loadImg(f), c = document.createElement('canvas'), x = c.getContext('2d');
   c.width = im.width; c.height = im.height; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0);
   const fmt = [im.width, im.height], ori = im.width > im.height ? 'l' : 'p';
   if (!doc) doc = new jspdf.jsPDF({orientation: ori, unit: 'px', format: fmt, hotfixes: ['px_scaling']}); else doc.addPage(fmt, ori);
   doc.addImage(c.toDataURL('image/jpeg', .92), 'JPEG', 0, 0, im.width, im.height); pg((i + 1) / fs.length);
  }
  return [{name: 'images.pdf', blob: doc.output('blob')}];
 },
 async pdf2jpg(fs, o, pg) {
  const pdf = await pdfjsLib.getDocument({data: await fs[0].arrayBuffer()}).promise, out = [];
  for (let i = 1; i <= pdf.numPages; i++) { out.push({name: `${base(fs[0])}_page${i}.jpg`, blob: await toJpg(await render(pdf, i, +o.scale), .92)}); pg(i / pdf.numPages); }
  return out;
 }
};

/* ---------- UI ---------- */
let cur = null, files = [], result = null, pending = [];
const isImg = () => cur === 'img2pdf';
const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
const iconText = n => n.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();
function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 3500); }

$('#grid').innerHTML = CATS.map(([cat, color, list]) => `<div class="cat" style="--c:${color}"><h3>${cat}</h3>${list.map(([n, id, d]) =>
 `<a class="tool" href="#tool/${id}"><span class="ico">${iconText(n)}</span><span>${n}</span>${d ? '' : '<em>Soon</em>'}</a>`).join('')}</div>`).join('');

function showHome() { $('#homeView').hidden = false; $('#toolView').hidden = true; }
function openTool(id) {
 const t = TOOLS[id]; cur = id; files = []; result = null;
 $('#homeView').hidden = true; $('#toolView').hidden = false; window.scrollTo(0, 0);
 $('#toolView').style.setProperty('--c', t.color);
 $('#tIco').textContent = iconText(t.name); $('#tTitle').textContent = t.name;
 $('#tDesc').textContent = t.desc || 'This tool is not available yet.';
 $('#soon').hidden = !t.note; $('#soon').textContent = t.note ? 'Coming soon: ' + t.note : '';
 $('#drop').style.setProperty('--c', t.color); $('#prog').style.setProperty('--c', t.color);
 $('#file').accept = isImg() ? 'image/*' : '.pdf,application/pdf'; $('#file').multiple = MULTI.has(id);
 $('#opts').innerHTML = (OPTS[id] || []).map(f => `<label>${f.l}${f.o
  ? `<select data-k="${f.k}">${f.o.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`
  : `<input data-k="${f.k}" placeholder="${f.p || ''}" value="${f.v || ''}">`}</label>`).join('');
 if (pending.length && !isImg() && !t.note) addFiles(pending); pending = [];
 renderFiles();
}
function route() {
 const m = location.hash.match(/^#tool\/(\w+)/);
 if (m && TOOLS[m[1]]) return openTool(m[1]);
 showHome();
 const el = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
 if (el) el.scrollIntoView(); else window.scrollTo(0, 0);
}
function addFiles(list) {
 const ok = [...list].filter(f => isImg() ? f.type.startsWith('image/') : /\.pdf$/i.test(f.name));
 if (ok.length < list.length) toast(isImg() ? 'Only image files can be added here.' : 'Only PDF files can be added here.');
 if (!ok.length) return;
 files = MULTI.has(cur) ? files.concat(ok) : [ok[0]];
 renderFiles();
}
function renderFiles() {
 $('#fileList').innerHTML = files.map((f, i) => `<li><b>${f.name.replace(/</g, '&lt;')}</b><small>${fmtSize(f.size)}</small><button data-i="${i}" aria-label="Remove file">×</button></li>`).join('');
 $('#run').disabled = !files.length || !!TOOLS[cur].note;
 $('#run').textContent = TOOLS[cur].note ? 'Not available yet' : 'Process';
 $('#done').hidden = $('#err').hidden = $('#prog').hidden = true;
}
function setP(p) { $('#bar').style.width = Math.round(p * 100) + '%'; $('#pct').textContent = Math.round(p * 100) + '%'; }
async function go() {
 $('#done').hidden = $('#err').hidden = true; $('#prog').hidden = false; $('#run').disabled = true; setP(.03);
 try {
  if (cur === 'merge' && files.length < 2) throw Error('Add at least two PDF files to merge.');
  const o = {}; document.querySelectorAll('#opts [data-k]').forEach(e => o[e.dataset.k] = e.value);
  let res = await RUN[cur](files, o, setP);
  if (res.length > 1) {
   const z = new JSZip(); res.forEach(r => z.file(r.name, r.blob));
   res = Object.assign([{name: `${base(files[0])}_${cur}.zip`, blob: await z.generateAsync({type: 'blob'})}], {note: res.note});
  }
  result = res[0]; setP(1);
  $('#doneMsg').textContent = `Done: ${result.name} (${fmtSize(result.blob.size)}).${res.note ? ' ' + res.note : ''}`;
  $('#done').hidden = false;
 } catch (e) {
  $('#err').textContent = /WinAnsi/.test(e.message) ? 'The watermark can only use Latin characters.' : /password|encrypt/i.test(e.message) ? 'This PDF is password-protected and can’t be processed.' : e.message;
  $('#err').hidden = false; $('#prog').hidden = true;
 }
 $('#run').disabled = !files.length;
}

$('#browse').onclick = () => $('#file').click();
$('#file').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
$('#run').onclick = go;
$('#fileList').onclick = e => { const b = e.target.closest('button'); if (b) { files.splice(+b.dataset.i, 1); renderFiles(); } };
$('#dl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(result.blob); a.download = result.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
const drop = $('#drop');
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => addFiles(e.dataTransfer.files));
$('#heroBtn').onclick = () => $('#heroPick').click();
$('#heroPick').onchange = e => { pending = [...e.target.files]; e.target.value = ''; if (pending.length) { toast(`${pending.length} file(s) ready. Now choose a tool.`); location.hash = '#tools'; } };
$('#loginBtn').onclick = () => { $('#login').showModal(); };
$('#loginClose').onclick = () => $('#login').close();
$('#burger').onclick = () => { const o = $('#menu').classList.toggle('open'); $('#burger').setAttribute('aria-expanded', o); };
$('#menu').addEventListener('click', e => { if (e.target.closest('a')) $('#menu').classList.remove('open'); });
window.addEventListener('hashchange', route);
route();
