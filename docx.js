// Reads a Word file and writes new wording back into the same file, so its
// fonts, spacing and layout stay as they were. Runs on the phone.

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

// ---- the zip inside every Word file ----

export async function unzip(buffer) {
  const v = new DataView(buffer), bytes = new Uint8Array(buffer), out = new Map();
  let e = bytes.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("That Word file couldn't be opened. Save it again as .docx and try once more.");
  let at = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n > 0; n--) {
    const method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), start = v.getUint32(at + 42, true);
    const nameLen = v.getUint16(at + 28, true), name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    const from = start + 30 + v.getUint16(start + 26, true) + v.getUint16(start + 28, true), data = bytes.slice(from, from + size);
    if (!name.endsWith('/')) out.set(name, method === 0 ? data : new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()));
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return out;
}

// ---- lines of text, each tied to the place it came from ----

const kids = (el, name) => [...el.getElementsByTagNameNS(W, name)];
const child = (el, name) => [...(el?.children || [])].find((c) => c.namespaceURI === W && c.localName === name);
const val = (el) => el?.getAttributeNS(W, 'val');
const up = (el, name, ns = W) => { for (let p = el.parentNode; p; p = p.parentNode) if (p.localName === name && p.namespaceURI === ns) return p; return null; };
const inPara = (p) => (el) => up(el, 'p') === p;
const parse = (bytes) => new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');

function styleTable(files) {
  const table = {}, doc = files.has('word/styles.xml') && parse(files.get('word/styles.xml'));
  if (doc) for (const s of kids(doc, 'style')) {
    const p = child(s, 'pPr');
    table[s.getAttributeNS(W, 'styleId')] = { name: (val(child(s, 'name')) || '').toLowerCase(), base: val(child(s, 'basedOn')), level: val(child(p, 'outlineLvl')), list: !!child(p, 'numPr') };
  }
  return (id) => { const seen = { list: false }; for (let s = table[id], n = 0; s && n < 9; s = table[s.base], n++) { seen.name ??= s.name; seen.level ??= s.level; seen.list ||= s.list; } return seen; };
}

function kindOf(p, text, style) {
  const pr = child(p, 'pPr'), s = style(val(child(pr, 'pStyle'))), num = child(pr, 'numPr');
  if (/^[•·▪●○◦‣–-]\s/.test(text)) return 'bullet';
  if (num ? val(child(num, 'numId')) !== '0' : s.list) return 'bullet';
  const level = val(child(pr, 'outlineLvl')) ?? s.level, head = s.name?.match(/^heading (\d)/);
  if (s.name === 'title') return 'title';
  if (head || (level != null && Number(level) < 9)) return Number(head ? head[1] - 1 : level) === 0 ? 'section' : 'sub';
  if (text.length < 40 && /[A-Z]/.test(text) && text === text.toUpperCase() && !/\d/.test(text)) return 'section';
  return 'plain';
}

// A tab becomes " | " so that dates pushed to the right still read clearly.
const TAB = ' | ';
function linesOf(p) {
  const lines = [{ p, parts: [] }], mine = inPara(p);
  for (const el of p.getElementsByTagNameNS(W, '*')) {
    if (!mine(el) || up(el, 'Fallback', MC) !== up(p, 'Fallback', MC)) continue;
    const cur = lines.at(-1).parts;
    if (el.localName === 't') cur.push({ el, text: el.textContent });
    else if (el.localName === 'noBreakHyphen') cur.push({ el, text: '-', solid: true });
    else if (el.localName === 'tab' && el.parentNode.localName === 'r') { if (cur.at(-1)?.tab) continue; cur.push({ el, text: TAB, tab: true }); }
    else if (el.localName === 'br' || el.localName === 'cr') lines.push({ p, parts: [], br: el });
  }
  return lines;
}

function open(files) {
  const style = styleTable(files), parts = [], lines = [];
  const names = [...files.keys()].filter((n) => /^word\/header\d*\.xml$/.test(n)).sort().concat('word/document.xml');
  for (const name of names) {
    const xml = parse(files.get(name)); parts.push({ name, xml });
    for (const p of kids(xml, 'p')) {
      if (up(p, 'Fallback', MC)) continue;
      for (const l of linesOf(p)) {
        l.text = l.parts.map((x) => x.text).join(''); if (!l.text.replace(/\|/g, '').trim()) continue;
        l.header = name !== 'word/document.xml'; l.kind = kindOf(p, l.text.trim(), style); lines.push(l);
      }
    }
  }
  // The same header is often stored two or three times (first page, even pages).
  const seen = new Map();
  return { parts, lines: lines.filter((l) => { if (!l.header) return true; const k = norm(l.text); if (seen.has(k)) { seen.get(k).twins.push(l); return false; } l.twins = []; seen.set(k, l); return true; }) };
}

const MARK = { title: '# ', section: '## ', sub: '### ', bullet: '- ', plain: '' };
const LEAD = /^\s*(?:#{1,3}|[•·▪●○◦‣*–-])\s+/;
const bare = (t) => t.replace(LEAD, '').replace(/\*\*([^*]+)\*\*/g, '$1').trim();
const norm = (t) => bare(t).toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[\s|]+/g, ' ').trim();

export async function readDocx(buffer) {
  const { lines } = open(await unzip(buffer));
  return lines.map((l, n) => (MARK[l.kind] || (n === 0 && l.text.length < 60 ? '# ' : '')) + bare(l.text).replace(/\s*\|(\s*\|)+\s*/g, TAB)).join('\n');
}

// ---- which old line became which new line ----

const markKind = (raw) => (/^\s*#/.test(raw) ? 'head' : /^\s*[-•*]\s/.test(raw) ? 'bullet' : 'plain');
function alike(a, b) {
  if (a === b) return 1;
  const x = a.split(/[^\p{L}\p{N}]+/u).filter(Boolean), y = b.split(/[^\p{L}\p{N}]+/u).filter(Boolean), left = [...y]; let same = 0;
  for (const w of x) { const i = left.indexOf(w); if (i >= 0) { left.splice(i, 1); same++; } }
  return x.length + y.length ? (2 * same) / (x.length + y.length) : 0;
}
// Both lists hold { text, kind }. Returns pairs [old index or null, new index or null] in order.
function align(old, now) {
  const a = old.map((l) => norm(l.text)), b = now.map((l) => norm(l.text)), m = a.length, n = b.length;
  const s = Array.from({ length: m + 1 }, () => new Float32Array(n + 1)), score = (i, j) => { const k = alike(a[i], b[j]); return k === 1 ? 2 : old[i].kind === now[j].kind ? 0.1 + k : k - 0.3; };
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) s[i][j] = Math.max(s[i - 1][j], s[i][j - 1], s[i - 1][j - 1] + score(i - 1, j - 1));
  const out = []; let i = m, j = n;
  while (i || j) {
    if (i && j && Math.abs(s[i][j] - s[i - 1][j - 1] - score(i - 1, j - 1)) < 1e-4 && score(i - 1, j - 1) > 0) out.push([--i, --j]);
    else if (j && (!i || s[i][j] === s[i][j - 1])) out.push([null, --j]);
    else out.push([--i, null]);
  }
  return out.reverse();
}
const split = (text) => text.split('\n').filter((l) => bare(l)).map((l) => ({ text: l.trim(), kind: markKind(l) }));

// What a person would have to change by hand, in reading order.
export function changes(before, after) {
  const a = split(before), b = split(after), out = []; let last = '';
  for (const [i, j] of align(a, b)) {
    const x = i === null ? '' : bare(a[i].text), y = j === null ? '' : bare(b[j].text);
    if (norm(x) !== norm(y)) out.push({ before: x, after: y, under: last });
    if (y) last = y;
  }
  // A line taken out in one place and put back in another was moved.
  for (const gone of out.filter((c) => !c.after)) {
    const back = out.filter((c) => !c.before).map((c) => [alike(norm(gone.before), norm(c.after)), c]).sort((p, q) => q[0] - p[0])[0];
    if (back?.[0] >= 0.5) { back[1].before = gone.before; back[1].moved = true; out.splice(out.indexOf(gone), 1); }
  }
  return out;
}

// ---- writing ----

function setText(el, text) { el.textContent = text; el.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve'); }

// Changes only the characters that differ, so bold labels and links keep their look.
function rewrite(parts, text) {
  const old = parts.map((x) => x.text).join(''); if (old === text) return;
  let s = 0, e = 0; const max = Math.min(old.length, text.length);
  while (s < max && old[s] === text[s]) s++;
  while (e < max - s && old[old.length - 1 - e] === text[text.length - 1 - e]) e++;
  const to = old.length - e; let add = text.slice(s, text.length - e), at = 0;
  const host = () => parts.find((x) => !x.solid);
  // New words right after a bold label belong to the text that follows it.
  const after = (x) => /\s$/.test(old.slice(0, s)) && parts.slice(parts.indexOf(x) + 1).some((y) => !y.solid && y.text);
  for (const x of parts) {
    const from = at, end = at + x.text.length; at = end;
    if (x.solid) { if (s < end && to > from) { x.el.remove(); x.text = ''; } continue; }
    const a = Math.max(s, from), b = Math.min(to, end), here = add !== null && s >= from && (s < end || (s === end && s === to && !after(x)));
    if (a >= b && !here) continue;
    const put = here ? add : ''; if (here) add = null;
    x.text = x.text.slice(0, a - from) + put + x.text.slice(Math.max(a, b) - from); setText(x.el, x.text);
  }
  if (add && host()) { const x = parts.findLast((y) => !y.solid); x.text += add; setText(x.el, x.text); }
}
function setLine(line, text) {
  const lead = line.text.match(LEAD)?.[0] || '', want = lead.trimStart() + bare(text);
  const cells = [[]]; for (const x of line.parts) x.tab ? cells.push([]) : cells.at(-1).push(x);
  const said = want.split(/\s*\|\s*|\t+/), full = cells.filter((c) => c.map((x) => x.text).join('').trim());
  if (said.length === full.length) return full.forEach((c, i) => { const t = c.map((x) => x.text).join(''); rewrite(c, t.match(/^\s*/)[0] + said[i] + t.match(/\s*$/)[0]); });
  const solo = line.parts.filter((x) => !x.tab);
  if (cells.length > 1) { line.parts.filter((x) => x.tab).forEach((x) => x.el.remove()); }
  rewrite(solo, want);
}

const keeps = (p) => kids(p, 'sectPr').length || kids(p, 'drawing').length || kids(p, 'pict').length || kids(p, 'txbxContent').length || kids(p, 'br').some((b) => b.getAttributeNS(W, 'type') === 'page');
function removeLine(line, lines) {
  const p = line.p, only = !lines.some((l) => l !== line && l.p === p && !l.gone), box = p.parentNode; line.gone = true;
  if (only && !keeps(p) && !((box.localName === 'tc' || box.localName === 'txbxContent') && [...box.children].filter((c) => c.localName === 'p').length < 2)) return p.remove();
  line.parts.forEach((x) => (x.tab || x.solid ? x.el.remove() : setText(x.el, '')));
  if (line.br && line.br.getAttributeNS(W, 'type') !== 'page') line.br.remove();
}
function addLine(text, kind, after, lines) {
  const same = (l) => !l.header && !l.gone && !keeps(l.p) && (kind === 'head' ? /title|section|sub/.test(l.kind) : l.kind === kind);
  const from = lines.indexOf(after), model = lines.slice(0, from + 1).reverse().find(same) || lines.slice(from + 1).find(same) || after;
  const p = model.p.cloneNode(true); after.p.after(p);
  const [first, ...rest] = linesOf(p).filter((l) => l.parts.some((x) => x.text.trim()));
  rest.forEach((l) => { l.parts.forEach((x) => x.el.remove()); l.br?.remove(); });
  Object.assign(first, { text: first.parts.map((x) => x.text).join(''), kind: model.kind, extra: true });
  setLine(first, text); return first;
}

// Older Word versions read a second copy of each text box. Keep the two the same.
function syncBoxes(xml) {
  for (const alt of [...xml.getElementsByTagNameNS(MC, 'AlternateContent')]) {
    const get = (n) => [...alt.children].filter((c) => c.localName === n).flatMap((c) => kids(c, 'txbxContent')), a = get('Choice'), b = get('Fallback');
    if (a.length === b.length) a.forEach((x, i) => b[i].replaceChildren(...[...x.childNodes].map((c) => c.cloneNode(true))));
  }
}

// Returns the same Word file with its wording changed to `text`.
export async function fillDocx(buffer, text) {
  const files = await unzip(buffer), { parts, lines } = open(files), now = split(text);
  const kind = { title: 'head', section: 'head', sub: 'head' }, old = lines.map((l) => ({ text: l.text, kind: kind[l.kind] || l.kind }));
  let last = null; const later = [], all = [...lines];
  for (const [i, j] of align(old, now)) {
    const l = i === null ? null : lines[i];
    if (l && j !== null) { if (norm(l.text) !== norm(now[j].text) || bare(l.text) !== bare(now[j].text)) [l, ...(l.twins || [])].forEach((x) => setLine(x, now[j].text)); if (!l.header) last = l; }
    else if (l) { if (!l.header) removeLine(l, all); }
    else if (last) { const x = addLine(now[j].text, now[j].kind, last, all); all.splice(all.indexOf(last) + 1, 0, x); last = x; }
    else later.push(now[j]);
  }
  for (const { name, xml } of parts) {
    syncBoxes(xml);
    const body = new XMLSerializer().serializeToString(xml);
    files.set(name, new TextEncoder().encode(body.startsWith('<?xml') ? body : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body));
  }
  return files;
}

// The font most of the file is set in, so a letter can match the resume.
export async function fontOf(buffer) {
  const files = await unzip(buffer), { lines } = open(files), count = {};
  const styles = files.has('word/styles.xml') && parse(files.get('word/styles.xml')), base = styles && kids(styles, 'docDefaults')[0];
  const theme = files.has('word/theme/theme1.xml') && new TextDecoder().decode(files.get('word/theme/theme1.xml')).match(/<a:minorFont>\s*<a:latin typeface="([^"]+)"/)?.[1];
  const read = (rPr) => { const f = child(rPr, 'rFonts'); return f && (f.getAttributeNS(W, 'ascii') || (f.getAttributeNS(W, 'asciiTheme') && theme)); };
  const normal = styles && kids(styles, 'style').find((s) => s.getAttributeNS(W, 'default') === '1' && s.getAttributeNS(W, 'type') === 'paragraph');
  const usual = read(child(normal, 'rPr')) || (base && read(kids(base, 'rPr')[0])) || null;
  for (const l of lines) for (const x of l.parts) if (!x.tab) { const f = read(child(x.el.parentNode, 'rPr')) || usual; if (f) count[f] = (count[f] || 0) + x.text.length; }
  return Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}
