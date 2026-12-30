import { SUPABASE_URL } from './config.js';
import { remote } from './api.js';
import { GROUPS } from './questions.js';
import { readText, toBase64, fromBase64, download, wordFile } from './files.js';

const app = document.getElementById('app');
const toastBox = document.getElementById('toast');
const demo = new URLSearchParams(location.search).has('demo');

let call, S;
const ui = { tab: 'jobs', list: 'board', folder: null, page: null, open: {}, edit: {} };

// ---------- small helpers ----------

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(5)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
  return el;
}

let toastTimer;
function toast(text, undo) {
  clearTimeout(toastTimer);
  toastBox.replaceChildren(h('div', { class: 'toast' }, h('span', {}, text),
    undo && h('button', { type: 'button', onclick: () => { toastBox.replaceChildren(); undo(); } }, 'Undo')));
  toastTimer = setTimeout(() => toastBox.replaceChildren(), undo ? 7000 : 4000);
}

// Runs a save from a button: no double taps, and errors are always shown.
function act(fn) {
  return async (e) => {
    const b = e.currentTarget;
    if (b.getAttribute('aria-busy')) return;
    b.setAttribute('aria-busy', 'true');
    try { await fn(e); } catch (err) { fail(err); } finally { b.removeAttribute('aria-busy'); }
  };
}
function fail(err) {
  if (err.badLink) return showBadLink();
  toast(err.message || 'Something went wrong. Try again.');
}

const btn = (label, fn, cls = '') => h('button', { type: 'button', class: `btn ${cls}`, onclick: act(fn) }, label);
const day = (d) => new Date(/^\d{4}-\d\d-\d\d$/.test(d) ? d + 'T12:00' : d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
function when(d) {
  const t = new Date(d), now = new Date();
  const time = t.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (t.toDateString() === now.toDateString()) return `today at ${time}`;
  if (t.toDateString() === new Date(now - 864e5).toDateString()) return `yesterday at ${time}`;
  return `${day(d)} at ${time}`;
}
const daysSince = (d) => Math.floor((Date.now() - new Date(d.length === 10 ? d + 'T12:00' : d)) / 864e5);
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);

// When Claude next reads this page. Must match the scheduled check, in Central time.
const CHECKS = [[7, 12], [12, 12], [16, 12], [20, 12]];
function nextCheck() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, Number(x.value)]));
  const now = p.hour * 60 + p.minute, all = CHECKS.map(([a, b]) => a * 60 + b);
  const wait = (all.find((m) => m > now) ?? all[0] + 1440) - now;
  const t = new Date(Math.ceil((Date.now() + (wait + 10) * 6e4) / 9e5) * 9e5); // checks take a few minutes
  const time = t.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return t.toDateString() === new Date().toDateString() ? `around ${time}` : `tomorrow around ${time}`;
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch { toast('Copying is blocked here. Press and hold the text to copy it.'); }
}

// What the person types stays on the phone until it is saved.
const DRAFT = 'jobpage-draft-';
let draftSpace = '';
const getDraft = (k) => { try { return localStorage.getItem(DRAFT + draftSpace + k); } catch { return null; } };
const setDraft = (k, v) => { try { v === null ? localStorage.removeItem(DRAFT + draftSpace + k) : localStorage.setItem(DRAFT + draftSpace + k, v); } catch { /* private mode */ } };

function grow(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight + 2, 640) + 'px'; }
function area(key, { value = '', rows = 3, label, placeholder, id } = {}) {
  const t = h('textarea', { rows, id, 'aria-label': id ? null : label, placeholder,
    oninput: () => { setDraft(key, t.value); grow(t); } });
  t.value = getDraft(key) ?? value;
  requestAnimationFrame(() => t.isConnected && t.value && grow(t));
  return t;
}

async function refresh() {
  const [all, search] = await Promise.all([call('load'), call('last_search').catch(() => null)]);
  S = { ...all, search };
}
// A folder and a Setup page each get a step in the phone's Back button.
function go(tab) { if (history.state) history.replaceState(null, ''); Object.assign(ui, { tab, folder: null, page: null }); render(); scrollTo(0, 0); }
function at(state) { ui.folder = state?.folder ?? null; ui.page = state?.page ?? null; if (ui.folder) ui.tab = 'jobs'; if (ui.page) ui.tab = 'setup'; }
function open(state) { history[history.state ? 'replaceState' : 'pushState'](state, ''); at(state); render(); scrollTo(0, 0); }
const openFolder = (id) => open({ folder: id }), openPage = (page) => open({ page });
addEventListener('popstate', (e) => { if (!S) return; at(e.state); render(); });
const back = (label) => h('button', { type: 'button', class: 'link', onclick: () => history.back() }, `‹ ${label}`);

// ---------- jobs ----------

const LISTS = { board: 'Board', todo: 'To do', done: 'Done', archived: 'Archived' };
const IN = { new: 'board', saved: 'todo', applied: 'done', interview: 'done', closed: 'done', dismissed: 'archived' };
const TOLD = { saved: 'Moved to To do', applied: 'Marked as applied. It is in Done.', interview: 'Marked as interview', closed: 'Marked as ended', dismissed: "Archived. It won't be suggested again.", new: 'Back on the board' };
const folderName = (job) => [job.title, job.company, new Date(job.started_on + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })].filter(Boolean).join(', ');

async function setStatus(job, status, quiet) {
  const old = job.status;
  Object.assign(job, await call('set_status', { p_job: job.id, p_status: status }));
  render();
  toast(TOLD[status], quiet ? null : () => setStatus(job, old, true).catch(fail));
}

const fact = (name, value) => h('li', {}, h('span', { class: 'soft' }, `${name}: `), value);
function facts(job) {
  return h('ul', { class: 'facts' },
    job.company && fact('Company', h('strong', {}, job.company)),
    fact('Location', job.location || 'Not listed'),
    fact('Pay', job.pay || 'Not listed'),
    job.posted_on && fact('Posted', day(job.posted_on)),
    job.applied_on && fact('Applied', day(job.applied_on)));
}
function about(job) {
  const long = job.description.length > 420, all = ui.open[`d${job.id}`];
  return [
    job.description && h('p', { class: 'pre' }, long && !all ? job.description.slice(0, 380).trimEnd() + '…' : job.description),
    long && h('button', { type: 'button', class: 'link', onclick: () => { ui.open[`d${job.id}`] = !all; render(); } }, all ? 'Show less' : 'Show more'),
    job.why && h('blockquote', {}, h('strong', {}, 'Why it fits. '), job.why),
    job.concern && h('blockquote', { class: 'warn' }, h('strong', {}, 'Check first. '), job.concern)];
}
const adLink = (job) => safeUrl(job.url) && h('a', { class: 'btn', href: safeUrl(job.url), target: '_blank', rel: 'noopener noreferrer' }, 'Open the ad');

async function start(job) {
  Object.assign(job, await call('start', { p_job: job.id }));
  let asked = false;
  if (S.materials.cv && !S.kits.some((k) => k.job_id === job.id)) { await askKit(job, ''); asked = true; }
  openFolder(job.id);
  toast(asked ? `Folder made. Your resume and letter will be here ${nextCheck()}.` : 'Folder made');
}
async function askKit(job, request) {
  const r = await call('ask_kit', { p_job: job.id, p_request: request });
  const k = S.kits.find((x) => x.job_id === job.id);
  S.kits = S.kits.filter((x) => x.job_id !== job.id).concat({ ...k, ...r, job_id: job.id });
}

function entry(job) {
  const list = IN[job.status], waited = job.status === 'applied' && job.applied_on ? daysSince(job.applied_on) : 0;
  const kit = S.kits.find((k) => k.job_id === job.id);
  const state = kit?.status === 'asked' ? `Claude is writing this, ready ${nextCheck()}` : kit?.status === 'stuck' ? 'Claude needs the text of the ad' : S.docs.some((d) => d.job_id === job.id) ? 'Resume and letter are inside' : 'Nothing inside yet';
  const folder = job.started_on && h('button', { type: 'button', class: 'folder', onclick: () => openFolder(job.id) }, folderName(job), h('span', { class: 'soft' }, state));
  return h('article', { class: 'job' }, h('h3', {}, job.title), facts(job),
    list === 'board' ? about(job) : fold(`about${job.id}`, 'About this job', about(job), job.description || job.why || job.concern),
    folder,
    waited >= 7 && h('blockquote', { class: 'warn' }, `It has been ${waited} days. A short follow-up is reasonable now.`),
    list === 'done' && outcome(job),
    h('div', { class: 'row' },
      list === 'board' && btn('Accept', () => setStatus(job, 'saved'), 'main'),
      list === 'todo' && !job.started_on && btn('Start application', () => start(job), 'main'),
      list === 'todo' && btn('I applied', () => setStatus(job, 'applied'), job.started_on ? 'main' : ''),
      list === 'archived' && btn('Put back', () => setStatus(job, job.started_on ? 'saved' : 'new')),
      (list === 'board' || list === 'todo') && btn('Archive', () => setStatus(job, 'dismissed')),
      adLink(job)));
}
function outcome(job) {
  const pick = h('select', { id: `st${job.id}`, onchange: () => setStatus(job, pick.value).catch(fail) },
    [['applied', 'Applied'], ['interview', 'Interview'], ['closed', 'Ended'], ['saved', 'Move back to To do'], ['dismissed', 'Archive']].map(([v, l]) => h('option', { value: v }, l)));
  pick.value = job.status;
  return h('label', { class: 'inline', for: `st${job.id}` }, 'Status', pick);
}

function jobsView() {
  if (ui.folder) { const job = S.jobs.find((j) => j.id === ui.folder); if (job?.started_on) return folderView(job); ui.folder = null; }
  const by = (k) => S.jobs.filter((j) => IN[j.status] === k).sort((a, b) => (k === 'board' ? a.id - b.id : new Date(b.status_at) - new Date(a.status_at)));
  const list = by(ui.list), done = S.answers?.finished_at, cv = S.materials.cv;
  const week = list.filter((j) => daysSince(j.added_at) < 7), older = list.filter((j) => daysSince(j.added_at) >= 7);
  const empty = {
    board: !done ? null : S.person.last_search_at ? 'Nothing new right now. The next jobs come Monday morning.' : `Your first jobs will be here ${nextCheck()}. After that, new ones come every Monday morning.`,
    todo: 'Jobs you accept go here. Tap Start application on one and it gets its own folder, with a resume and letter written for it.',
    done: 'Jobs you applied to go here.', archived: 'Jobs you archive go here. They are never suggested again.' }[ui.list];
  return [
    (!done || !cv) && h('section', { class: 'start' }, h('h2', {}, done || cv ? 'One thing left' : 'Two things to do first'),
      h('ul', { class: 'steps' },
        !done && h('li', {}, h('span', {}, 'Say what you want. About five minutes.'), btn('Start', () => openPage('answers'), 'main')),
        !cv && h('li', {}, h('span', {}, 'Add your resume, or build one from questions.'), btn('Add', () => openPage('cv'), done ? 'main' : '')))),
    h('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, Object.entries(LISTS).map(([k, label]) =>
      h('button', { type: 'button', 'aria-pressed': String(ui.list === k), onclick: () => { ui.list = k; render(); } }, label, count(by(k).length)))),
    ui.list === 'board' && older.length > 0 ? [week.length > 0 && [h('h2', {}, 'New this week'), week.map(entry)], h('h2', {}, 'From earlier'), older.map(entry)] : list.map(entry),
    !list.length && empty && h('p', { class: 'soft' }, empty),
    ui.list === 'board' && [addJob(), coverage()],
  ];
}

const count = (n) => h('span', { class: 'count' }, ` (${n})`);

// Real counts from the last search, including anything that didn't work.
function coverage() {
  const list = S.search?.sources; if (!Array.isArray(list) || !list.length) return null;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0), total = list.reduce((a, x) => a + num(x.looked_at), 0);
  return fold('cover', 'Where Claude looked', [
    h('p', {}, `${total} ${total === 1 ? 'posting' : 'postings'} checked on ${day(S.search.ran_at)}. Only the ones that fit you and still looked open were added.`),
    h('ul', { class: 'list' }, list.map((x) => h('li', {}, `${x.name || ''}: ${num(x.looked_at)} checked, ${num(x.added)} added`, x.problem && h('div', { class: 'soft' }, String(x.problem)))))]);
}

function fold(key, title, body, show = true) {
  if (!show) return null;
  const d = h('details', { open: !!ui.open[key], ontoggle: () => { ui.open[key] = d.open; } }, h('summary', {}, title), h('div', { class: 'in' }, body));
  return d;
}

function addJob() {
  const title = h('input', { id: 'aj-t', autocomplete: 'off' }), company = h('input', { id: 'aj-c', autocomplete: 'off' }), url = h('input', { id: 'aj-u', type: 'url', inputmode: 'url', autocomplete: 'off', placeholder: 'https://' });
  const add = (status) => async () => {
    let link = url.value.trim();
    if (link && !/^https?:\/\//i.test(link)) link = 'https://' + link;
    await call('add_job', { p_title: title.value, p_company: company.value, p_url: link, p_status: status });
    ui.open.add = false; ui.list = IN[status]; await refresh(); render(); toast(TOLD[status]);
  };
  return fold('add', 'Add a job you found yourself', [
    h('label', { for: 'aj-t' }, 'Job title', title), h('label', { for: 'aj-c' }, 'Company', company), h('label', { for: 'aj-u' }, 'Link, if you have it', url),
    h('div', { class: 'row' }, btn('Add to To do', add('saved'), 'main'), btn('I already applied', add('applied')))]);
}

// ---------- one job's folder ----------

const DOCS = { resume: 'Resume', cover_letter: 'Cover letter', form_answers: 'Answers for the online form' };

function folderView(job) {
  const kit = S.kits.find((k) => k.job_id === job.id), asked = kit?.status === 'asked';
  const has = S.docs.some((d) => d.job_id === job.id);
  const ad = area(`ad${job.id}`, { value: job.description, rows: 6, label: 'Text of the ad', placeholder: 'Paste the ad here' });
  const want = area(`ask${job.id}`, { rows: 3, id: `ask${job.id}`, placeholder: 'For example: make the letter shorter and mention my ordering work' });
  const note = area(`note${job.id}`, { value: job.note, rows: 3, label: 'Your notes', placeholder: 'Names, dates, next step' });
  return [
    back(LISTS[IN[job.status]]),
    h('h2', {}, folderName(job)), facts(job),
    h('div', { class: 'row' }, job.status === 'saved' && btn('I applied', () => setStatus(job, 'applied'), 'main'), adLink(job)),
    IN[job.status] === 'done' && outcome(job),
    asked && h('blockquote', {}, `Claude is working on this. New drafts will be here ${nextCheck()}.`),
    kit?.status === 'stuck' && h('blockquote', { class: 'warn' }, kit.notes || 'Claude could not open this ad. Paste its text under "The ad", then ask for drafts again.'),
    !S.materials.cv && h('blockquote', { class: 'warn' }, 'Add your resume in Setup first. Every tailored one starts from it.'),
    kit?.verdict && h('blockquote', { class: 'verdict' }, kit.verdict.split('\n').filter(Boolean).map(verdictLine)),
    h('div', { class: 'files' },
      Object.keys(DOCS).map((k) => docFile(job, k)),
      kit?.status !== 'stuck' && (ui.open[`kn${job.id}`] ??= true, true) && fold(`kn${job.id}`, 'Check before you send', paper(kit?.notes || ''), kit?.notes),
      fold(`ad-${job.id}`, 'The ad', [about(job), h('h4', {}, 'Paste the full ad if Claude could not open it'), ad, h('div', { class: 'row' }, btn('Save the ad', async () => {
        await call('set_ad', { p_job: job.id, p_text: ad.value }); job.description = ad.value; setDraft(`ad${job.id}`, null); render(); toast('Saved'); }))]),
      fold(`note${job.id}`, job.note ? 'Your notes' : 'Your notes (empty)', [note, h('div', { class: 'row' }, btn('Save notes', async () => {
        await call('set_note', { p_job: job.id, p_note: note.value }); job.note = note.value; setDraft(`note${job.id}`, null); render(); toast('Saved'); }))])),
    S.materials.cv && h('div', { class: 'ask' }, h('label', { for: `ask${job.id}` }, has ? 'Ask Claude for a new draft. What should change?' : 'Anything Claude should know before writing?'), want,
      h('div', { class: 'row' }, btn(asked ? 'Update the request' : has ? 'Ask for a new draft' : 'Write my resume and letter', async () => {
        if (has && !want.value.trim()) throw new Error('Say what should change first.');
        await askKit(job, want.value); setDraft(`ask${job.id}`, null); render(); toast(`Asked. It will be here ${nextCheck()}.`); }, has ? '' : 'main')))];
}

// "Biggest gap: ..." reads faster with its label in bold.
function verdictLine(line) {
  const m = line.match(/^((?:Apply|Maybe|Skip)[^:]*?\.)?\s*(?:(Best match|Biggest gap|Check first):)?\s*(.*)$/);
  if (!m || (!m[1] && !m[2])) return h('p', {}, line);
  return [m[1] && h('p', {}, h('strong', {}, m[1])), (m[2] || m[3]) && h('p', {}, m[2] && h('strong', {}, `${m[2]}. `), m[2] ? m[3][0]?.toUpperCase() + m[3].slice(1) : m[3])];
}

function docFile(job, kind) {
  const d = S.docs.find((x) => x.job_id === job.id && x.kind === kind), key = `doc-${job.id}-${kind}`;
  const save = async (body, note) => { await call('save_doc', { p_job: job.id, p_kind: kind, p_body: body, p_note: note }); await refresh(); render(); };
  const name = `${S.person.name}-${kind === 'resume' ? 'resume' : 'cover-letter'}-${job.company || job.title}`.replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/-+$/, '') + '.docx';
  const old = S.drafts.filter((x) => x.job_id === job.id && x.kind === kind).slice(1);
  return fold(key, DOCS[kind] + (d ? '' : ' (empty)'), ui.edit[key] || !d
    ? editor(key, { value: d?.body, label: DOCS[kind], save: (t) => save(t, 'Edited by you'), cancel: !!d })
    : [h('p', { class: 'soft' }, `${d.source === 'claude' ? 'Written by Claude' : 'Your draft'}, ${when(d.created_at)}`), paper(d.body),
      h('div', { class: 'row' }, btn('Edit', () => { ui.edit[key] = true; render(); }), btn('Copy', () => copy(plain(d.body))), kind !== 'form_answers' && btn('Word file', () => download(wordFile(d.body), name))),
      history_(`${key}-old`, old, async (v) => save((await call('get_doc', { p_id: v.id })).body, `Brought back from ${day(v.created_at)}`))]);
}

// Edit, save as a new draft, or cancel. What is typed stays on the phone until saved.
function editor(key, { value = '', label, save, cancel }) {
  const t = area(key, { value, rows: 10, label, placeholder: 'Paste or type here' });
  return [t, h('div', { class: 'row' }, btn('Save as a new draft', async () => {
    if (!t.value.trim()) throw new Error('There is nothing to save yet.');
    ui.edit[key] = false; try { await save(t.value.trim()); } catch (e) { ui.edit[key] = true; throw e; }
    setDraft(key, null); toast('Saved. The older draft is kept.');
  }, 'main'), cancel && btn('Cancel', () => { setDraft(key, null); ui.edit[key] = false; render(); }))];
}
function history_(key, old, bring) {
  return fold(key, `Older drafts (${old.length})`, h('ul', { class: 'steps' }, old.slice(0, 40).map((v) => h('li', {},
    h('span', {}, when(v.created_at), h('div', { class: 'soft' }, v.note || (v.source === 'claude' ? 'Written by Claude' : 'Edited by you'))),
    btn('Bring back', async () => { await bring(v); toast('Brought back as the newest draft'); })))), old.length > 0);
}

// Shows Markdown-style text with its headings and bullets, always as plain text nodes.
const plain = (t) => t.replace(/^#{1,3} /gm, '').replace(/\*\*([^*]+)\*\*/g, '$1');
function paper(text, limit) {
  let lines = text.split('\n'); const cut = limit && lines.length > limit;
  if (cut) lines = lines.slice(0, limit);
  const bold = (t) => t.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((x) => (/^\*\*.+\*\*$/.test(x) ? h('strong', {}, x.slice(2, -2)) : x));
  return h('div', { class: cut ? 'paper cut' : 'paper' }, lines.map((l) => {
    const t = l.trim(); if (!t) return null;
    const m = t.match(/^(#{1,3}) (.*)$/);
    if (m) return h('p', { class: `l${m[1].length}` }, bold(m[2]));
    if (/^[-•*] /.test(t)) return h('p', { class: 'li' }, bold(t.slice(2)));
    return h('p', {}, bold(t));
  }));
}

// ---------- resume and profile: a master copy with a workshop under it ----------

const KINDS = { cv: 'Your resume', profile: 'Your profile', cover_letter: 'Cover letter', other: 'Certificates, references and other notes' };
const NO_CV = "I don't have a resume yet. Please ask me questions and build one with me.";

function uploader(kind, label, cls) {
  const input = h('input', { type: 'file', class: 'hidden', tabindex: '-1', 'aria-hidden': 'true', accept: '.pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain' });
  const b = btn(label, () => input.click(), cls);
  input.addEventListener('change', async () => {
    const f = input.files[0]; if (!f) return;
    b.setAttribute('aria-busy', 'true');
    try {
      if (f.size > 4e6) throw new Error('That file is over 4 MB. Try a smaller copy, or paste the text.');
      const text = await readText(f);
      if (text.length < 40) throw new Error('No text could be read from that file. It may be a scan. Paste the text instead.');
      if (text.length > 60000) throw new Error('That file is too long for this page.');
      await call('save_material', { p_kind: kind, p_body: text, p_note: `From ${f.name}` });
      await call('save_file', { p_kind: kind, p_name: f.name.slice(0, 200), p_mime: f.type || 'application/octet-stream', p_data: await toBase64(f) });
      setDraft(`mat-${kind}`, null); await refresh(); ui.edit[`mat-${kind}`] = false; ui.open[`all-${kind}`] = true; render();
      toast('Added. Check that the text came through right.');
    } catch (e) { fail(e); } finally { b.removeAttribute('aria-busy'); input.value = ''; }
  });
  return [b, input];
}

const saveMaterial = (kind) => async (body, note = 'Edited by you') => { await call('save_material', { p_kind: kind, p_body: body, p_note: note }); await refresh(); render(); };
const materialEditor = (kind) => editor(`mat-${kind}`, { value: S.materials[kind]?.body, label: KINDS[kind], save: saveMaterial(kind), cancel: !!ui.edit[`mat-${kind}`] });
const materialHistory = (kind) => history_(`ver-${kind}`, S.versions.filter((v) => v.kind === kind).slice(1), async (v) =>
  saveMaterial(kind)((await call('get_version', { p_id: v.id })).body, `Brought back from ${day(v.created_at)}`));

function master(kind) {
  const m = S.materials[kind], all = `all-${kind}`, long = m.body.split('\n').length > 10;
  return [h('p', { class: 'soft' }, `Saved ${when(m.created_at)}`), paper(m.body, ui.open[all] ? 0 : 10),
    long && h('button', { type: 'button', class: 'link', onclick: () => { ui.open[all] = !ui.open[all]; render(); } }, ui.open[all] ? 'Show less' : 'Show all of it'),
    h('div', { class: 'row' }, btn('Edit', () => { ui.edit[`mat-${kind}`] = true; render(); }), btn('Copy', () => copy(plain(m.body))),
      kind === 'cv' && btn('Word file', () => download(wordFile(m.body), `${S.person.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-resume.docx`)),
      kind === 'cv' && uploader('cv', 'Replace with a file')),
    materialHistory(kind)];
}

// Anything waiting for an answer goes above the text it is about.
const waiting = (t) => openQuestions(t).length + openEdits(t).length;
const withWorkshop = (topic, text) => (waiting(topic) ? [workshop(topic), text] : [text, workshop(topic)]);

function cvView() {
  const cv = S.materials.cv, asked = S.workshop.some((w) => w.author === 'person' && w.body === NO_CV);
  return withWorkshop('cv', h('section', {}, h('h2', {}, KINDS.cv),
    ui.edit['mat-cv'] ? materialEditor('cv') : cv ? master('cv') : [
      h('p', {}, 'Every tailored resume starts from this one. A PDF, a Word file or pasted text all work.'),
      h('div', { class: 'row' }, uploader('cv', 'Upload a file', 'main'), btn('Paste or type it', () => { ui.edit['mat-cv'] = true; render(); })),
      asked ? h('blockquote', {}, `Claude will send questions here ${nextCheck()}, and build your resume from the answers.`)
        : h('div', { class: 'row' }, btn("I don't have one, ask me questions", async () => { await call('say', { p_body: NO_CV, p_topic: 'cv' }); await refresh(); render(); }))]));
}

function profileView() {
  const p = S.materials.profile;
  if (!S.answers?.finished_at) return [h('p', {}, 'Your profile is made from your setup answers, so start there.'), h('div', { class: 'row' }, btn('Answer the questions', () => openPage('answers'), 'main'))];
  return withWorkshop('profile', h('section', {}, h('h2', {}, KINDS.profile),
    ui.edit['mat-profile'] ? materialEditor('profile') : p ? master('profile') : h('p', { class: 'soft' }, `Claude turns your answers into a short profile: the jobs you are open to, the ones you are not, and your limits. It will be here ${nextCheck()}.`),
    p && h('p', { class: 'soft' }, 'Claude searches from this profile every Monday.')));
}

const answersView = () => [h('p', {}, S.answers?.finished_at ? 'Change anything here and Claude updates your profile to match.' : 'Answer what you can and leave the rest blank. What you type stays on this phone until you save.'), setup()];

const filesView = () => [h('p', {}, 'Claude can use these when it writes for you.'), h('div', { class: 'files' },
  ['cover_letter', 'other'].map((k) => fold(`mat-${k}`, KINDS[k] + (S.materials[k] ? '' : ' (empty)'), [materialEditor(k), h('div', { class: 'row' }, uploader(k, 'Upload a file')), materialHistory(k)])),
  fold('files', `Files you uploaded (${S.files.length})`, S.files.map(fileRow), S.files.length > 0))];

const phoneView = () => [
  h('p', {}, h('strong', {}, 'iPhone. '), 'Open this page in Safari, tap Share, then Add to Home Screen.'),
  h('p', {}, h('strong', {}, 'Android. '), 'Open the Chrome menu, then tap Add to Home screen.'),
  h('p', {}, 'This link is the only key to your page. Anyone who has it can open it, so keep it to yourself.'),
  h('div', { class: 'row' }, btn('Copy my link', () => copy(location.href)))];

// ---------- setup: everything that is set once and changed now and then ----------

const PAGES = {
  cv: ['Resume', cvView, () => (S.materials.cv ? `Saved ${when(S.materials.cv.created_at)}` : 'Not added yet')],
  profile: ['Job search profile', profileView, () => (S.materials.profile ? 'The jobs you are open to, and your limits' : 'Claude writes this from your answers')],
  answers: ['Setup questions', answersView, () => (S.answers?.finished_at ? `Answered ${when(S.answers.updated_at || S.answers.finished_at)}` : 'Not answered yet, about five minutes')],
  files: ['Other files', filesView, () => 'A cover letter you like, certificates, references'],
  phone: ['Keep this page on your phone', phoneView, () => 'Add it to your home screen'],
};
function toDo(topic) {
  const q = openQuestions(topic).length, e = openEdits(topic).length, n = (x, w) => x > 0 && `${x} ${w}${x === 1 ? '' : 's'}`;
  return [n(q, 'question'), n(e, 'suggested edit')].filter(Boolean).join(' and ') + ' for you';
}
function setupView() {
  if (ui.page) return [back('Setup'), PAGES[ui.page][1]()];
  return h('div', { class: 'pages' }, Object.entries(PAGES).map(([k, [name, , note]]) => h('button', { type: 'button', onclick: () => openPage(k) },
    h('strong', {}, name, waiting(k) > 0 && count(waiting(k))), h('span', { class: 'soft' }, waiting(k) ? toDo(k) : note()))));
}

function fileRow(f) {
  let sure = false;
  const del = btn('Delete', async () => {
    if (!sure) { sure = true; del.textContent = 'Tap again to delete'; setTimeout(() => { sure = false; del.textContent = 'Delete'; }, 4000); return; }
    await call('delete_file', { p_id: f.id }); S.files = S.files.filter((x) => x !== f); render(); toast('Deleted');
  });
  return h('div', { class: 'ask' }, h('p', {}, f.name, ' ', h('span', { class: 'soft' }, day(f.created_at))),
    h('div', { class: 'row' }, btn('Download', async () => { const r = await call('get_file', { p_id: f.id }); download(fromBase64(r.data, r.mime), r.name); }), del));
}

const said = (topic) => S.workshop.filter((w) => w.topic === topic);
const openQuestions = (topic) => said(topic).filter((w) => w.author === 'claude' && w.kind === 'question' && !S.workshop.some((r) => r.reply_to === w.id));
const openEdits = (topic) => S.suggestions.filter((s) => s.target === topic && s.status === 'open');
const unread = (topic) => said(topic).some((w) => w.author === 'person' && !w.handled);

function question(q) {
  const key = `q${q.id}`, t = area(key, { rows: 2, id: key });
  const send = (body) => async () => {
    if (!body()) throw new Error('Write an answer first, or skip it.');
    await call('say', { p_body: body(), p_topic: q.topic, p_reply_to: q.id }); setDraft(key, null); await refresh(); render();
    toast(openQuestions(q.topic).length ? 'Answer saved' : `All answered. Claude reads them ${nextCheck()}.`);
  };
  return h('div', { class: 'ask' }, h('label', { for: key }, q.body), t, h('div', { class: 'row' }, btn('Save answer', send(() => t.value.trim()), 'main'), btn('Skip', send(() => '(skipped)'))));
}

function sayBox(topic, label, placeholder) {
  const key = `say-${topic}`, t = area(key, { rows: 3, id: key, placeholder });
  return h('div', { class: 'ask' }, h('label', { for: key }, label), t, h('div', { class: 'row' }, btn('Send to Claude', async () => {
    if (!t.value.trim()) throw new Error('Write something first.');
    await call('say', { p_body: t.value.trim(), p_topic: topic }); setDraft(key, null); await refresh(); render(); toast(`Sent. Claude answers ${nextCheck()}.`);
  }, topic === 'ask' ? 'main' : '')));
}

const lines = (list) => list.map((w) => h('p', { class: `line ${w.author}` }, h('strong', {}, w.author === 'claude' ? 'Claude' : 'You'), ' ', h('span', { class: 'soft' }, when(w.created_at)), h('br'), w.body));

function workshop(topic) {
  const what = topic === 'cv' ? 'resume' : 'profile', all = said(topic), qs = openQuestions(topic), edits = openEdits(topic);
  const queued = S.suggestions.filter((s) => s.target === topic && s.status === 'accepted' && !s.applied).length;
  const note = all.findLast((w) => w.author === 'claude' && w.kind === 'message');
  return h('section', {}, h('h2', {}, topic === 'cv' ? 'Work on it with Claude' : 'Adjust it with Claude'),
    !note && !edits.length && !qs.length && h('p', { class: 'soft' }, S.materials[topic] ? `Claude leaves questions and edits here ${nextCheck()}.` : `Once your ${what} is in, Claude leaves questions and edits here.`),
    note && h('blockquote', { class: 'pre' }, note.body),
    qs.length > 0 && [h('h3', {}, 'Questions for you', count(qs.length)), qs.map(question)],
    edits.length > 0 && [h('h3', {}, 'Suggested edits', count(edits.length)), edits.map(edit)],
    queued > 0 && h('p', { class: 'soft' }, `${queued === 1 ? 'One edit' : `${queued} edits`} you accepted will be in your ${what} ${nextCheck()}.`),
    unread(topic) && !qs.length && h('p', { class: 'soft' }, `Claude reads what you sent ${nextCheck()}.`),
    sayBox(topic, `Ask for a change to your ${what}`, topic === 'cv' ? 'For example: make the summary shorter' : 'For example: I would also take part-time work'),
    fold(`history-${topic}`, 'Everything said so far', lines(all), all.length > 0));
}

function edit(s) {
  const key = `sug${s.id}`, editing = ui.open[key], what = s.target === 'cv' ? 'resume' : 'profile';
  const t = editing && area(key, { value: s.after, rows: 3, label: 'New wording' });
  const decide = (yes) => async () => {
    const r = await call('decide', { p_id: s.id, p_accept: yes, p_text: editing ? t.value : null });
    setDraft(key, null); await refresh(); render();
    toast(!yes ? 'Left as it was' : r.applied ? `Your ${what} is updated` : `Accepted. It will be in ${nextCheck()}.`);
  };
  return h('div', { class: 'ask' },
    s.before && h('p', { class: 'before' }, h('span', { class: 'soft' }, 'Now: '), plain(s.before)),
    editing ? t : h('p', { class: 'after' }, h('strong', {}, s.before ? 'Change to: ' : 'Add: '), plain(s.after)),
    s.reason && h('p', { class: 'soft' }, s.reason),
    h('div', { class: 'row' }, btn('Use it', decide(true), 'main'), !editing && btn('Change it', () => { ui.open[key] = true; render(); }), btn('No thanks', decide(false))));
}

// ---------- ask Claude ----------

function askView() {
  const all = said('ask');
  return [h('p', {}, `Ask anything about your search, an interview or a form. Claude reads this page four times a day and answers here. Next time: ${nextCheck()}.`),
    all.length > 0 && h('section', {}, lines(all.slice(-40))),
    unread('ask') && h('p', { class: 'soft' }, `Claude answers ${nextCheck()}.`),
    openQuestions('ask').map(question),
    sayBox('ask', 'Your message', 'For example: I have an interview Thursday. What should I prepare?')];
}

// ---------- setup ----------

function setup() {
  const saved = S.answers?.answers || {};
  let now; try { now = { ...saved, ...JSON.parse(getDraft('setup') || '{}') }; } catch { now = { ...saved }; }
  const keep = () => setDraft('setup', JSON.stringify(now));
  const field = (q) => {
    if (q.pick) {
      const on = (o) => (q.many ? (now[q.id] || []).includes(o) : now[q.id] === o);
      return h('fieldset', {}, h('legend', {}, q.label), h('div', { class: 'chips' }, q.pick.map((o) => {
        const i = h('input', { type: q.many ? 'checkbox' : 'radio', name: q.id, id: `${q.id}-${o}`, onchange: () => {
          now[q.id] = q.many ? q.pick.filter((x) => (x === o ? i.checked : on(x))) : o; keep(); } });
        i.checked = on(o); return h('label', { for: `${q.id}-${o}` }, i, h('span', {}, o)); })));
    }
    const t = h('textarea', { rows: q.rows, id: q.id, maxlength: 3000, 'aria-describedby': q.hint ? `${q.id}-h` : null, oninput: () => { now[q.id] = t.value; keep(); grow(t); } });
    t.value = now[q.id] || ''; requestAnimationFrame(() => t.isConnected && t.value && grow(t));
    return h('div', { class: 'q' }, h('label', { for: q.id }, q.label), q.hint && h('p', { class: 'soft', id: `${q.id}-h` }, q.hint), t);
  };
  const first = !S.answers?.finished_at;
  return [GROUPS.map((g) => h('section', {}, h('h2', {}, g.title), g.items.map(field))),
    h('div', { class: 'row' }, btn(first ? 'Save and start my search' : 'Save changes', async () => {
      const missing = GROUPS.flatMap((g) => g.items).find((q) => q.needed && !String(now[q.id] || '').trim());
      if (missing) { document.getElementById(missing.id).focus(); throw new Error('This one is needed to search: ' + missing.label); }
      await call('save_answers', { p_answers: now, p_finished: true }); setDraft('setup', null); await refresh();
      if (first) return S.materials.cv ? go('jobs') : openPage('cv'), toast(S.materials.cv ? 'Saved' : 'Saved. Next, add your resume.');
      if (S.materials.profile) { await call('say', { p_body: 'I changed my setup answers. Please update my profile to match.', p_topic: 'profile' }); await refresh(); }
      render(); toast('Saved. Claude updates your profile at the next check.');
    }, 'main'))];
}

// ---------- frame ----------

const TABS = { jobs: ['Jobs', jobsView], ask: ['Ask Claude', askView], setup: ['Setup', setupView] };
// Answers from Claude that have not been opened on this phone yet.
const answers = () => said('ask').filter((w) => w.author === 'claude' && w.kind === 'message');
const unseen = () => answers().filter((w) => w.id > Number(getDraft('seen') || 0)).length;

function render() {
  if (ui.tab === 'ask' && unseen()) setDraft('seen', String(Math.max(...answers().map((w) => w.id))));
  const badge = { jobs: S.jobs.filter((j) => j.status === 'new').length, ask: openQuestions('ask').length + unseen(), setup: waiting('cv') + waiting('profile') };
  const seen = S.person.last_checked_at;
  app.replaceChildren(
    h('header', {}, h('h1', {}, ui.tab === 'jobs' ? `Hi ${S.person.name.split(' ')[0]}` : ui.page ? PAGES[ui.page][0] : TABS[ui.tab][0]),
      h('p', { class: 'soft' }, demo ? 'Sample page with a made-up person. Nothing here is saved.' : seen ? `Claude last checked ${when(seen)}` : `Claude's first check is ${nextCheck()}`)),
    h('main', {}, TABS[ui.tab][1]()),
    h('nav', { 'aria-label': 'Sections' }, Object.entries(TABS).map(([k, [label]]) =>
      h('button', { type: 'button', 'aria-current': ui.tab === k ? 'page' : null, onclick: () => go(k) }, label, badge[k] > 0 && count(badge[k])))));
}

function message(title, text, retry) {
  app.replaceChildren(h('main', { class: 'alone' }, h('h1', {}, title), h('p', {}, text), retry && h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn main', onclick: boot }, 'Try again'))));
}
const showBadLink = () => message("This link doesn't open a page", 'Check that you copied all of it, or ask for a new one.');

const KEY = 'jobpage-key';
function findKey() {
  const k = new URLSearchParams(location.hash.slice(1)).get('k');
  try {
    if (k) { localStorage.setItem(KEY, k); return k; }
    const old = localStorage.getItem(KEY);
    if (old) history.replaceState(null, '', '#k=' + old);
    return old;
  } catch { return k; }
}

async function boot() {
  try {
    if (demo) { call = (await import('./demo.js')).demo(); draftSpace = 'demo-'; setDraft('seen', null); }
    else {
      const key = findKey();
      if (!key) return message('This page needs your personal link', 'Open the full link you were sent.');
      if (!SUPABASE_URL) return message('Not switched on yet', 'This page is still being set up.');
      call = remote(key); draftSpace = key.slice(0, 6) + '-';
    }
    await refresh(); at(history.state); render();
  } catch (e) { e.badLink ? showBadLink() : message("The page didn't load", e.message, true); }
}

addEventListener('hashchange', () => location.reload());
// Coming back to the page picks up new jobs, unless something is being typed.
let hiddenAt = 0;
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (!S || demo || Date.now() - hiddenAt < 60000 || /TEXTAREA|INPUT|SELECT/.test(document.activeElement?.tagName)) return;
  try { await refresh(); render(); } catch { /* keep what is on screen */ }
});
boot();
