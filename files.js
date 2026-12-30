// Reads text out of an uploaded CV on the phone itself, and makes Word files.

export async function readText(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return pdfText(file);
  if (name.endsWith('.docx')) return docxText(file);
  if (name.endsWith('.txt') || name.endsWith('.md') || file.type.startsWith('text/')) return (await file.text()).trim();
  throw new Error('That file type can\'t be read here. Use a PDF, a Word file ending in .docx, or paste the text.');
}

async function pdfText(file) {
  const pdfjs = await import('./vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  const doc = await task.promise;
  const pages = [];
  for (let n = 1; n <= Math.min(doc.numPages, 15); n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    let out = '', lastY = null, lastEnd = null;
    for (const it of items) {
      if (typeof it.str !== 'string') continue;
      const [, , , , x, y] = it.transform;
      const size = Math.abs(it.transform[3]) || it.height || 10;
      if (lastY !== null && Math.abs(y - lastY) > size * 0.5) {
        out += Math.abs(y - lastY) > size * 2 ? '\n\n' : '\n';
      } else if (lastEnd !== null && x - lastEnd > size * 0.2 && !/\s$/.test(out) && !/^\s/.test(it.str)) {
        out += ' ';
      }
      out += it.str;
      if (it.str) { lastY = y; lastEnd = x + it.width; }
    }
    pages.push(out);
  }
  await task.destroy();
  return tidy(pages.join('\n\n'));
}

async function docxText(file) {
  if (!window.mammoth) {
    await new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = new URL('./vendor/mammoth/mammoth.browser.min.js', import.meta.url).href;
      s.onload = ok;
      s.onerror = () => no(new Error('The Word reader didn\'t load. Check your connection and try again.'));
      document.head.append(s);
    });
  }
  const { value } = await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return tidy(value);
}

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

export function wordFile(text) {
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
    'word/styles.xml': `${head}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="21"/></w:rPr></w:rPrDefault></w:docDefaults>${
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
  const enc = new TextEncoder(); const parts = []; const central = []; let at = 0;
  const pack = (sizes, vals) => { const v = new DataView(new ArrayBuffer(sizes.reduce((a, b) => a + b, 0))); let o = 0; sizes.forEach((s, i) => { s === 4 ? v.setUint32(o, vals[i], true) : v.setUint16(o, vals[i], true); o += s; }); return new Uint8Array(v.buffer); };
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name), d = enc.encode(text), c = crc(d);
    const local = pack([4, 2, 2, 2, 2, 2, 4, 4, 4, 2, 2], [0x04034b50, 20, 0x800, 0, 0, 0x5a21, c, d.length, d.length, n.length, 0]);
    central.push(pack([4, 2, 2, 2, 2, 2, 2, 4, 4, 4, 2, 2, 2, 2, 2, 4, 4], [0x02014b50, 20, 20, 0x800, 0, 0, 0x5a21, c, d.length, d.length, n.length, 0, 0, 0, 0, 0, at]), n);
    parts.push(local, n, d); at += local.length + n.length + d.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0), count = Object.keys(files).length;
  const end = pack([4, 2, 2, 2, 2, 4, 4, 2], [0x06054b50, 0, 0, count, count, size, at, 0]);
  return new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
