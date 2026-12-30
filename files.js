// Reads text out of an uploaded CV on the phone itself, and makes Word files.
import { readDocx, fillDocx } from './docx.js';

export async function readText(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return pdfText(file);
  if (name.endsWith('.docx')) return docxText(file);
  if (name.endsWith('.txt') || name.endsWith('.md') || file.type.startsWith('text/')) return (await file.text()).trim();
  if (/\.(indd|idml|pages)$/.test(name)) throw new Error('That kind of file can\'t be read here. Export it as a PDF and upload that.');
  if (name.endsWith('.doc')) throw new Error('That is an older Word file. Open it in Word, save it as .docx, and upload that.');
  throw new Error('Use a Word file ending in .docx, or a PDF.');
}

async function pdfText(file) {
  const pdfjs = await import('./vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  const doc = await task.promise;
  const pages = [];
  for (let n = 1; n <= Math.min(doc.numPages, 15); n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    const rows = []; let lastY = null, lastEnd = null;
    for (const it of items) {
      if (typeof it.str !== 'string' || !it.str) continue;
      const [, , , , x, y] = it.transform, size = Math.abs(it.transform[3]) || it.height || 10;
      let row = rows.at(-1);
      if (!row || Math.abs(y - lastY) > size * 0.5) rows.push(row = { text: '', y, size, x, end: x });
      else if (x - lastEnd > size * 0.2 && !/\s$/.test(row.text) && !/^\s/.test(it.str)) row.text += x - lastEnd > size * 3 ? ' | ' : ' ';
      const wide = !it.str.trim() && it.width > size * 3;
      row.text += wide ? (/ \| $/.test(row.text) ? '' : ' | ') : it.str; lastY = y; lastEnd = row.end = x + it.width;
    }
    for (const r of rows) r.text = r.text.trim().replace(/^[\uE000-\uF8FF•·▪●○◦‣](?=\s|\p{L})\s*/u, '- ').replace(/[\uE000-\uF8FF]/g, '').replace(/(\s*\|\s*)+$/, '');
    // A line that ran to the edge of its column carries on in the next one.
    let out = '', prev = null; const edge = Math.max(0, ...rows.map((r) => r.end));
    for (const r of rows.filter((x) => x.text && x.text !== '-')) {
      const gap = prev ? prev.y - r.y : 0, word = r.text.trim().split(' ')[0].length * r.size * 0.5;
      const on = prev && !/^[–-] /.test(r.text) && Math.abs(r.size - prev.size) < 0.6 && gap > 0 && gap < r.size * 1.7 && prev.end + word > edge - r.size && !/ \| /.test(prev.text);
      out += !prev ? r.text : on ? ' ' + r.text : '\n' + r.text; prev = r;
    }
    pages.push(out);
  }
  await task.destroy();
  return tidy(pages.join('\n\n'));
}

const docxText = async (file) => tidy(await readDocx(await file.arrayBuffer()));

function tidy(t) {
  return t.replace(/\u0000/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function toBase64(file) {
  return new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] || '');
    r.onerror = () => no(new Error('That file couldn\'t be read.'));
    r.readAsDataURL(file);
  });
}

export function fromBase64(data, mime) {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: mime });
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// ---- Word file ----
// Lines starting with "# ", "## ", "### " and "- " become the name, section
// headings, job lines and bullets. **Bold** works inside a line.

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

function runs(line) {
  return line.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((part) => {
    const bold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
    return `<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${esc(bold ? part.slice(2, -2) : part)}</w:t></w:r>`;
  }).join('');
}

const para = (style, line) => `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${runs(line)}</w:p>`;

// The person's own Word file, with new wording in it.
export const filledWordFile = async (blob, text) => zip(await squeeze(await fillDocx(await blob.arrayBuffer(), text)));

// Keeps the file about as small as the one that was uploaded.
async function squeeze(files) {
  const out = new Map();
  for (const [name, d] of files) {
    const small = d.length > 200 && new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    out.set(name, small && small.length < d.length ? { packed: small, size: d.length, crc: crc(d) } : d);
  }
  return out;
}

export function wordFile(text, font = 'Calibri') {
  const body = text.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    if (l.startsWith('### ')) return para('Heading2', l.slice(4));
    if (l.startsWith('## ')) return para('Heading1', l.slice(3));
    if (l.startsWith('# ')) return para('Title', l.slice(2));
    if (/^[-•*] /.test(l)) return para('ListBullet', l.slice(2));
    return para('Normal', l);
  }).join('');
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const style = (id, name, ppr, rpr) => `<w:style w:type="paragraph" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}><w:name w:val="${name}"/>${id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>'}<w:qFormat/><w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
  return zip({
    '[Content_Types].xml': `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`,
    '_rels/.rels': `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>`,
    'word/document.xml': `${head}<w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1008" w:right="1080" w:bottom="1008" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    'word/styles.xml': `${head}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${esc(font)}" w:hAnsi="${esc(font)}" w:cs="${esc(font)}"/><w:sz w:val="21"/></w:rPr></w:rPrDefault></w:docDefaults>${
      style('Normal', 'Normal', '<w:spacing w:after="80" w:line="259" w:lineRule="auto"/>', '')}${
      style('Title', 'Title', '<w:spacing w:after="40"/>', '<w:b/><w:sz w:val="34"/>')}${
      style('Heading1', 'heading 1', '<w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="2" w:color="808080"/></w:pBdr><w:spacing w:before="220" w:after="80"/><w:outlineLvl w:val="0"/>', '<w:b/><w:sz w:val="24"/>')}${
      style('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="120" w:after="40"/><w:outlineLvl w:val="1"/>', '<w:b/>')}${
      style('ListBullet', 'List Bullet', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="40"/><w:ind w:left="360" w:hanging="260"/>', '')}</w:styles>`,
    'word/numbering.xml': `${head}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="260"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
  });
}

let table;
function crc(bytes) {
  table ||= Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  let c = 0xffffffff;
  for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(files) {
  const enc = new TextEncoder(), list = files instanceof Map ? [...files] : Object.entries(files); const parts = []; const central = []; let at = 0;
  const pack = (sizes, vals) => { const v = new DataView(new ArrayBuffer(sizes.reduce((a, b) => a + b, 0))); let o = 0; sizes.forEach((s, i) => { s === 4 ? v.setUint32(o, vals[i], true) : v.setUint16(o, vals[i], true); o += s; }); return new Uint8Array(v.buffer); };
  for (const [name, text] of list) {
    const n = enc.encode(name), d = typeof text === 'string' ? enc.encode(text) : text.packed || text, c = text.crc ?? crc(d), full = text.size ?? d.length, way = text.packed ? 8 : 0;
    const local = pack([4, 2, 2, 2, 2, 2, 4, 4, 4, 2, 2], [0x04034b50, 20, 0x800, way, 0, 0x5a21, c, d.length, full, n.length, 0]);
    central.push(pack([4, 2, 2, 2, 2, 2, 2, 4, 4, 4, 2, 2, 2, 2, 2, 4, 4], [0x02014b50, 20, 20, 0x800, way, 0, 0x5a21, c, d.length, full, n.length, 0, 0, 0, 0, 0, at]), n);
    parts.push(local, n, d); at += local.length + n.length + d.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0), count = list.length;
  const end = pack([4, 2, 2, 2, 2, 4, 4, 2], [0x06054b50, 0, 0, count, count, size, at, 0]);
  return new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
