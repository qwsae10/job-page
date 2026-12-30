import { SUPABASE_URL } from './config.js';
import { remote } from './api.js';
import { GROUPS } from './questions.js';
import { readText, toBase64, fromBase64, download, wordFile } from './files.js';

const app = document.getElementById('app');
const toastBox = document.getElementById('toast');
const demo = new URLSearchParams(location.search).has('demo');

let call, S;
const ui = { tab: 'jobs', filter: null, open: {}, cvMode: 'view' };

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

const ICONS = {
  jobs: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16',
  tracker: 'M5 6l1.5 1.5L9 5M5 12l1.5 1.5L9 11M5 18l1.5 1.5L9 17M12 6.5h8M12 12.5h8M12 18.5h8',
  cv: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  setup: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', ICONS[name]); svg.append(p);
  return svg;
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
function go(tab) { ui.tab = tab; render(); scrollTo(0, 0); }

// ---------- jobs ----------

const STATUS = { saved: 'Saved', applied: 'Applied', interview: 'Interview', closed: 'Closed' };
const TOLD = { saved: 'Saved to your tracker', applied: 'Marked as applied', interview: 'Moved to Interview', closed: 'Closed', dismissed: "Hidden. It won't come back.", new: 'Put back' };

async function setStatus(job, status, quiet) {
  const old = job.status;
  Object.assign(job, await call('set_status', { p_job: job.id, p_status: status }));
  render();
  toast(TOLD[status], quiet ? null : () => setStatus(job, old, true).catch(fail));
}

function jobFacts(job) {
  return [
    h('h3', {}, job.title),
    h('p', { class: 'where' }, [job.company, job.location].filter(Boolean).join(', ')),
    (job.pay || job.posted_on) && h('p', { class: 'facts' }, job.pay && h('strong', {}, job.pay), job.pay && job.posted_on && ' ', job.posted_on && h('span', {}, `Posted ${day(job.posted_on)}`)),
  ];
}
function reasons(job) {
  return [
    job.why && h('div', { class: 'reason' }, h('h4', {}, 'Why it fits'), h('p', {}, job.why)),
    job.concern && h('div', { class: 'reason concern' }, h('h4', {}, 'Check first'), h('p', {}, job.concern)),
  ];
}
const viewLink = (job) => safeUrl(job.url) && h('a', { class: 'btn', href: safeUrl(job.url), target: '_blank', rel: 'noopener noreferrer' }, 'View posting');

function newJob(job) {
  return h('article', { class: 'card job' }, jobFacts(job), reasons(job),
    h('div', { class: 'row' }, viewLink(job)),
    h('div', { class: 'row three' },
      btn('Save', () => setStatus(job, 'saved'), 'main'),
      btn('I applied', () => setStatus(job, 'applied')),
      btn('Not for me', () => setStatus(job, 'dismissed'))));
}

function jobsView() {
  const fresh = S.jobs.filter((j) => j.status === 'new').sort((a, b) => b.id - a.id);
  const week = fresh.filter((j) => daysSince(j.added_at) < 7).reverse();
  const older = fresh.filter((j) => daysSince(j.added_at) >= 7).reverse();
  const done = S.answers?.finished_at, cv = S.materials.cv;
  const steps = (!done || !cv) && h('section', { class: 'card start' },
    h('h2', {}, done || cv ? 'One thing left' : 'Two things to do first'),
    !done && h('div', { class: 'step' }, h('div', {}, h('strong', {}, 'Say what you want'), h('p', {}, 'About five minutes. You can stop and come back.')), btn('Start', () => go('setup'), 'main')),
    !cv && h('div', { class: 'step' }, h('div', {}, h('strong', {}, 'Add your CV'), h('p', {}, 'Upload it, paste it, or build one from questions.')), btn('Add', () => go('cv'), done ? 'main' : '')));
  return [steps,
    week.length > 0 && [h('h2', {}, `New this week (${week.length})`), week.map(newJob)],
    older.length > 0 && [h('h2', {}, 'Still waiting from earlier'), older.map(newJob)],
    !fresh.length && done && h('section', { class: 'card quiet' },
      h('h2', {}, S.person.last_search_at ? 'Nothing new right now' : 'Your first list is on its way'),
      h('p', {}, S.person.last_search_at ? 'The next list comes Monday morning.' : 'Claude reads your answers at its next check and adds jobs here. After that, a new list comes every Monday morning.')),
    coverage(),
  ];
}

// Real counts from the last search, including anything that didn't work.
function coverage() {
  const list = S.search?.sources; if (!Array.isArray(list) || !list.length) return null;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0), total = list.reduce((a, x) => a + num(x.looked_at), 0);
  return h('section', { class: 'card' }, fold('cover', 'Where Claude looked', [
    h('p', {}, `${total} ${total === 1 ? 'posting' : 'postings'} checked on ${day(S.search.ran_at)}. Only the ones that fit your answers and still looked open were added.`),
    h('ul', { class: 'sources' }, list.map((x) => h('li', {}, h('span', {}, String(x.name || '')), h('span', { class: 'where' }, x.problem ? String(x.problem) : `${num(x.looked_at)} checked, ${num(x.added)} added`)))),
    h('p', { class: 'where' }, 'Found one somewhere else? Add it in the Tracker.')]));
}

// ---------- tracker ----------

function trackerView() {
  const by = (s) => S.jobs.filter((j) => j.status === s).sort((a, b) => new Date(b.status_at) - new Date(a.status_at));
  ui.filter ||= ['interview', 'applied', 'saved', 'closed'].find((s) => by(s).length) || 'saved';
  const list = by(ui.filter);
  const empty = { saved: 'Jobs you save show up here.', applied: 'When you apply somewhere, tap "I applied" and it moves here.', interview: 'Interviews go here. Good luck.', closed: 'Jobs that ended go here.' };
  return [
    h('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, Object.entries(STATUS).map(([k, label]) =>
      h('button', { type: 'button', 'aria-pressed': String(ui.filter === k), onclick: () => { ui.filter = k; render(); } }, label, h('span', { class: 'count' }, String(by(k).length))))),
    list.length ? list.map(trackedJob) : h('p', { class: 'empty' }, empty[ui.filter]),
    addJob(),
  ];
}

function trackedJob(job) {
  const pick = h('select', { id: `st${job.id}`, onchange: () => { ui.filter = pick.value in STATUS ? pick.value : ui.filter; setStatus(job, pick.value).catch(fail); } },
    Object.entries(STATUS).map(([k, l]) => h('option', { value: k }, l)), h('option', { value: 'dismissed' }, 'Hide it'));
  pick.value = job.status;
  const waited = job.status === 'applied' && job.applied_on ? daysSince(job.applied_on) : 0;
  const note = area(`note${job.id}`, { value: job.note, rows: 2, label: 'Your notes', placeholder: 'Names, dates, next step' });
  return h('article', { class: 'card job' }, jobFacts(job),
    job.applied_on && h('p', { class: 'where' }, `Applied ${day(job.applied_on)}`),
    waited >= 7 && h('p', { class: 'nudge' }, `It has been ${waited} days. A short follow-up is reasonable now.`),
    h('div', { class: 'row' }, h('label', { class: 'pick', for: `st${job.id}` }, 'Status', pick), viewLink(job)),
    kit(job),
    fold(`why${job.id}`, 'Why it fits', reasons(job), job.why || job.concern),
    fold(`note${job.id}`, job.note ? 'Your notes' : 'Add a note', [note, btn('Save note', async () => {
      await call('set_note', { p_job: job.id, p_note: note.value }); job.note = note.value; setDraft(`note${job.id}`, null); toast('Note saved'); })]));
}

function fold(key, title, body, show = true) {
  if (!show) return null;
  const d = h('details', { open: !!ui.open[key], ontoggle: () => { ui.open[key] = d.open; } }, h('summary', {}, title), body);
  return d;
}

function addJob() {
  const title = h('input', { id: 'aj-t', autocomplete: 'off' }), company = h('input', { id: 'aj-c', autocomplete: 'off' }), url = h('input', { id: 'aj-u', type: 'url', inputmode: 'url', autocomplete: 'off', placeholder: 'https://' });
  const add = (status) => async () => {
    let link = url.value.trim();
    if (link && !/^https?:\/\//i.test(link)) link = 'https://' + link;
    await call('add_job', { p_title: title.value, p_company: company.value, p_url: link, p_status: status });
    ui.open.add = false; ui.filter = status; await refresh(); render(); toast(TOLD[status]);
  };
  return h('section', { class: 'card' }, fold('add', 'Add a job you found yourself', [
    h('label', { for: 'aj-t' }, 'Job title', title), h('label', { for: 'aj-c' }, 'Company', company), h('label', { for: 'aj-u' }, 'Link, if you have it', url),
    h('div', { class: 'row' }, btn('Save it', add('saved'), 'main'), btn('I already applied', add('applied')))]));
}

function kit(job) {
  const k = S.kits.find((x) => x.job_id === job.id);
  const ask = async () => {
    const r = await call('ask_kit', { p_job: job.id });
    S.kits = S.kits.filter((x) => x.job_id !== job.id).concat({ ...k, ...r, job_id: job.id }); render();
    toast('Asked. It will be here after the next check.');
  };
  if (!k) {
    if (job.status === 'closed') return null;
    if (!S.materials.cv) return h('p', { class: 'where' }, 'Add your CV and Claude can write a resume and cover letter for this job.');
    return h('div', { class: 'row' }, btn('Write my resume and letter', ask, job.status === 'saved' ? 'main' : ''));
  }
  if (k.status === 'asked') return h('p', { class: 'nudge calm' }, `Asked for ${when(k.asked_at)}. Your resume and letter will be here after Claude's next check.`);
  if (k.status === 'stuck') return h('div', {}, h('p', { class: 'nudge' }, k.notes || 'Claude could not open this posting.'), btn('Ask again', ask));
  const file = (what) => `${[S.person.name, job.company, what].filter(Boolean).join(' ').replace(/[^\p{L}\p{N} ]+/gu, '').trim().replace(/ +/g, '-')}.docx`;
  const piece = (key, title, text, what) => text && fold(`${key}${job.id}`, title, [
    h('div', { class: 'row' }, btn('Copy', () => copy(plain(text))), what && btn('Get Word file', () => download(wordFile(text), file(what)))),
    paper(text)]);
  return h('div', { class: 'kit' },
    k.verdict && h('p', { class: 'verdict' }, k.verdict),
    piece('res', 'Resume for this job', k.resume, 'resume'),
    piece('cl', 'Cover letter', k.cover_letter, 'cover letter'),
    piece('fa', 'Answers for the online form', k.form_answers),
    k.notes && fold(`kn${job.id}`, 'Check before you send', h('p', { class: 'pre' }, k.notes)));
}

// Shows CV text with its headings and bullets, always as plain text nodes.
const plain = (t) => t.replace(/^#{1,3} /gm, '').replace(/\*\*([^*]+)\*\*/g, '$1');
function paper(text, limit) {
  let lines = text.split('\n'); const cut = limit && lines.length > limit;
  if (cut) lines = lines.slice(0, limit);
  return h('div', { class: cut ? 'paper cut' : 'paper' }, lines.map((l) => {
    const t = l.trim(); if (!t) return null;
    const m = t.match(/^(#{1,3}) (.*)$/);
    if (m) return h('p', { class: `l${m[1].length}` }, plain(m[2]));
    if (/^[-•*] /.test(t)) return h('p', { class: 'li' }, plain(t.slice(2)));
    return h('p', {}, plain(t));
  }));
}

// ---------- CV ----------

const KINDS = { cv: 'CV', cover_letter: 'Cover letter', other: 'Certificates, references and other notes' };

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
      setDraft(`mat-${kind}`, null); await refresh(); ui.cvMode = 'view'; ui.open.cvAll = true; render();
      toast('Added. Check that the text came through right.');
    } catch (e) { fail(e); } finally { b.removeAttribute('aria-busy'); input.value = ''; }
  });
  return [b, input];
}

function editor(kind, done) {
  const t = area(`mat-${kind}`, { value: S.materials[kind]?.body || '', rows: 12, label: KINDS[kind], placeholder: 'Paste or type here' });
  return [t, h('div', { class: 'row' }, btn('Save', async () => {
    if (!t.value.trim()) throw new Error('There is nothing to save yet.');
    await call('save_material', { p_kind: kind, p_body: t.value.trim(), p_note: 'Edited by you' });
    setDraft(`mat-${kind}`, null); await refresh(); done?.(); render(); toast('Saved. The older version is kept.');
  }, 'main'), done && btn('Cancel', () => { setDraft(`mat-${kind}`, null); done(); render(); }))];
}

function versions(kind) {
  const old = S.versions.filter((v) => v.kind === kind).slice(1);
  return fold(`ver-${kind}`, `Older versions (${old.length})`, old.slice(0, 30).map((v) => h('div', { class: 'step' },
    h('div', {}, h('strong', {}, when(v.created_at)), v.note && h('p', {}, v.note)),
    btn('Bring back', async () => {
      const { body } = await call('get_version', { p_id: v.id });
      await call('save_material', { p_kind: kind, p_body: body, p_note: `Brought back from ${day(v.created_at)}` });
      await refresh(); render(); toast('Brought back');
    }))), old.length > 0);
}

function cvView() {
  const cv = S.materials.cv; const asked = S.workshop.some((w) => w.author === 'person' && w.body === NO_CV);
  let master;
  if (ui.cvMode === 'edit') master = editor('cv', () => { ui.cvMode = 'view'; });
  else if (!cv) master = [
    h('p', {}, 'Every tailored resume starts from this one. A PDF, a Word file or pasted text all work.'),
    h('div', { class: 'row' }, uploader('cv', 'Upload a file', 'main'), btn('Paste or type it', () => { ui.cvMode = 'edit'; render(); })),
    asked ? h('p', { class: 'nudge calm' }, 'Claude will send questions here after its next check, and build your CV from the answers.')
      : h('div', { class: 'row' }, btn("I don't have one, ask me questions", async () => { await call('say', { p_body: NO_CV }); await refresh(); render(); }))];
  else master = [
    h('p', { class: 'where' }, `Saved ${when(cv.created_at)}`),
    paper(cv.body, ui.open.cvAll ? 0 : 14),
    cv.body.split('\n').length > 14 && h('button', { type: 'button', class: 'link', onclick: () => { ui.open.cvAll = !ui.open.cvAll; render(); } }, ui.open.cvAll ? 'Show less' : 'Show all of it'),
    h('div', { class: 'row' }, btn('Edit', () => { ui.cvMode = 'edit'; render(); }), btn('Copy', () => copy(plain(cv.body))), btn('Get Word file', () => download(wordFile(cv.body), `${S.person.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-CV.docx`))),
    h('div', { class: 'row' }, uploader('cv', 'Replace with a file')),
    versions('cv')];
  return [h('section', { class: 'card' }, h('h2', {}, 'Master CV'), master), workshop(),
    h('section', { class: 'card' }, h('h2', {}, 'Other materials'),
      ['cover_letter', 'other'].map((k) => fold(`mat-${k}`, KINDS[k] + (S.materials[k] ? '' : ' (empty)'), [editor(k), h('div', { class: 'row' }, uploader(k, 'Upload a file')), versions(k)])),
      S.files.length > 0 && fold('files', `Original files (${S.files.length})`, S.files.map(fileRow)))];
}
const NO_CV = "I don't have a CV yet. Please ask me questions and build one with me.";

function fileRow(f) {
  let sure = false;
  const del = btn('Delete', async () => {
    if (!sure) { sure = true; del.textContent = 'Tap again to delete'; setTimeout(() => { sure = false; del.textContent = 'Delete'; }, 4000); return; }
    await call('delete_file', { p_id: f.id }); S.files = S.files.filter((x) => x !== f); render(); toast('Deleted');
  });
  return h('div', { class: 'step stack' }, h('div', {}, h('strong', {}, f.name), h('p', {}, `Added ${day(f.created_at)}`)),
    h('div', { class: 'row' }, btn('Download', async () => { const r = await call('get_file', { p_id: f.id }); download(fromBase64(r.data, r.mime), r.name); }), del));
}

const openQuestions = () => S.workshop.filter((w) => w.author === 'claude' && w.kind === 'question' && !S.workshop.some((r) => r.reply_to === w.id));

function workshop() {
  const qs = openQuestions(), edits = S.suggestions.filter((s) => s.status === 'open'), queued = S.suggestions.filter((s) => s.status === 'accepted' && !s.applied);
  const lastClaude = S.workshop.findLast((w) => w.author === 'claude'), notes = S.workshop.filter((w) => w.kind === 'message' && !w.reply_to);
  const waiting = S.workshop.some((w) => w.author === 'person' && w.id > (lastClaude?.id || 0));
  const say = area('say', { rows: 2, label: 'Tell Claude something about your CV', placeholder: 'For example: make the summary shorter' });
  const lastNote = notes.findLast((w) => w.author === 'claude');
  return h('section', { class: 'card' }, h('h2', {}, 'CV workshop'),
    !lastClaude && !edits.length && h('p', {}, S.materials.cv ? 'Claude reads your CV at its next check, then leaves questions and edits here.' : 'Once your CV is in, Claude leaves questions and edits here.'),
    lastNote && h('p', { class: 'said' }, lastNote.body),
    qs.length > 0 && h('h3', {}, qs.length === 1 ? 'One question for you' : `${qs.length} questions for you`),
    qs.map((q) => {
      const t = area(`q${q.id}`, { rows: 2, id: `q${q.id}` });
      const send = (body) => async () => { if (!body()) throw new Error('Write an answer first, or skip it.'); await call('say', { p_body: body(), p_reply_to: q.id }); setDraft(`q${q.id}`, null); await refresh(); render(); toast(openQuestions().length ? 'Answer saved' : 'All answered. Claude picks these up at its next check.'); };
      return h('div', { class: 'ask' }, h('label', { for: `q${q.id}` }, q.body), t, h('div', { class: 'row' }, btn('Save answer', send(() => t.value.trim()), 'main'), btn('Skip', send(() => '(skipped)'))));
    }),
    edits.length > 0 && h('h3', {}, edits.length === 1 ? 'One suggested edit' : `${edits.length} suggested edits`),
    edits.map(edit),
    queued.length > 0 && h('p', { class: 'nudge calm' }, `${queued.length === 1 ? 'One edit you accepted goes' : `${queued.length} edits you accepted go`} into your CV at Claude's next check.`),
    waiting && !qs.length && h('p', { class: 'nudge calm' }, 'Claude has your last message and will reply at its next check.'),
    h('div', { class: 'ask' }, say, h('div', { class: 'row' }, btn('Send to Claude', async () => {
      if (!say.value.trim()) throw new Error('Write something first.');
      await call('say', { p_body: say.value.trim() }); setDraft('say', null); await refresh(); render(); toast('Sent. Claude replies at its next check.');
    }))),
    fold('history', 'Everything said so far', S.workshop.map((w) => h('p', { class: `line ${w.author}` }, h('strong', {}, w.author === 'claude' ? 'Claude' : 'You'), ' ', w.body)), S.workshop.length > 0));
}

function edit(s) {
  const key = `sug${s.id}`, editing = ui.open[key];
  const t = editing && area(key, { value: s.after, rows: 3, label: 'New wording' });
  const decide = (yes) => async () => {
    const r = await call('decide', { p_id: s.id, p_accept: yes, p_text: editing ? t.value : null });
    setDraft(key, null); await refresh(); render();
    toast(!yes ? 'Left as it was' : r.applied ? 'Your CV is updated' : 'Accepted. It goes in at the next check.');
  };
  return h('div', { class: 'edit' },
    s.before && [h('h4', {}, 'Now'), h('p', { class: 'before' }, plain(s.before))],
    h('h4', {}, s.before ? 'Suggested' : 'Add this'), editing ? t : h('p', { class: 'after' }, plain(s.after)),
    s.reason && h('p', { class: 'where' }, s.reason),
    h('div', { class: 'row three' }, btn('Use it', decide(true), 'main'), !editing && btn('Change it', () => { ui.open[key] = true; render(); }), btn('No thanks', decide(false))));
}

// ---------- setup ----------

function setupView() {
  const saved = S.answers?.answers || {};
  let now; try { now = { ...saved, ...JSON.parse(getDraft('setup') || '{}') }; } catch { now = { ...saved }; }
  const keep = () => setDraft('setup', JSON.stringify(now));
  const field = (q) => {
    if (q.pick) {
      const on = (o) => (q.many ? (now[q.id] || []).includes(o) : now[q.id] === o);
      const set = h('fieldset', {}, h('legend', {}, q.label), h('div', { class: 'chips' }, q.pick.map((o) => {
        const i = h('input', { type: q.many ? 'checkbox' : 'radio', name: q.id, id: `${q.id}-${o}`, onchange: () => {
          now[q.id] = q.many ? q.pick.filter((x) => (x === o ? i.checked : on(x))) : o; keep(); } });
        i.checked = on(o); return h('label', { for: `${q.id}-${o}` }, i, h('span', {}, o)); })));
      return set;
    }
    const t = h('textarea', { rows: q.rows, id: q.id, maxlength: 3000, 'aria-describedby': q.hint ? `${q.id}-h` : null, oninput: () => { now[q.id] = t.value; keep(); grow(t); } });
    t.value = now[q.id] || ''; requestAnimationFrame(() => t.isConnected && t.value && grow(t));
    return h('div', { class: 'q' }, h('label', { for: q.id }, q.label), q.hint && h('p', { class: 'where', id: `${q.id}-h` }, q.hint), t);
  };
  const first = !S.answers?.finished_at;
  return [
    h('p', { class: 'intro' }, first ? 'Answer what you can and leave the rest blank. What you type stays on this phone until you save.' : `Saved ${when(S.answers.updated_at)}. Changes are used for the next Monday list.`),
    GROUPS.map((g) => h('section', { class: 'card' }, h('h2', {}, g.title), g.items.map(field))),
    h('div', { class: 'row savebar' }, btn(first ? 'Save and start my search' : 'Save changes', async () => {
      const missing = GROUPS.flatMap((g) => g.items).find((q) => q.needed && !String(now[q.id] || '').trim());
      if (missing) { document.getElementById(missing.id).focus(); throw new Error('This one is needed to search: ' + missing.label); }
      await call('save_answers', { p_answers: now, p_finished: true }); setDraft('setup', null); await refresh();
      first ? go(S.materials.cv ? 'jobs' : 'cv') : render(); toast(first && !S.materials.cv ? 'Saved. Next, add your CV.' : 'Saved');
    }, 'main')),
    h('section', { class: 'card' }, h('h2', {}, 'Keep this page on your phone'),
      h('p', {}, 'iPhone: open this page in Safari, tap Share, then Add to Home Screen. Android: open the Chrome menu, then Add to Home screen.'),
      h('p', {}, 'This link is the only key to your page. Anyone who has it can open it, so keep it to yourself.'),
      h('div', { class: 'row' }, btn('Copy my link', () => copy(location.href))))];
}

// ---------- frame ----------

const TABS = { jobs: ['Jobs', jobsView], tracker: ['Tracker', trackerView], cv: ['My CV', cvView], setup: ['Setup', setupView] };

function render() {
  const badge = { jobs: S.jobs.filter((j) => j.status === 'new').length, cv: openQuestions().length + S.suggestions.filter((s) => s.status === 'open').length };
  const seen = S.person.last_checked_at;
  app.replaceChildren(
    h('header', {}, h('h1', {}, ui.tab === 'jobs' ? `Hi ${S.person.name.split(' ')[0]}` : TABS[ui.tab][0]),
      h('p', { class: 'where' }, demo ? 'Sample page with a made-up person. Nothing here is saved.' : seen ? `Claude last checked ${when(seen)}` : 'Claude checks this page a few times a day')),
    h('main', {}, TABS[ui.tab][1]()),
    h('nav', { 'aria-label': 'Sections' }, Object.entries(TABS).map(([k, [label]]) =>
      h('button', { type: 'button', 'aria-current': ui.tab === k ? 'page' : null, onclick: () => go(k) }, icon(k), h('span', {}, label), badge[k] > 0 && h('b', { 'aria-label': `${badge[k]} waiting` }, String(badge[k]))))));
}

function message(title, text, retry) {
  app.replaceChildren(h('main', { class: 'alone' }, h('h1', {}, title), h('p', {}, text), retry && h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn main', onclick: start }, 'Try again'))));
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

async function start() {
  try {
    if (demo) { call = (await import('./demo.js')).demo(); draftSpace = 'demo-'; }
    else {
      const key = findKey();
      if (!key) return message('This page needs your personal link', 'Open the full link you were sent.');
      if (!SUPABASE_URL) return message('Not switched on yet', 'This page is still being set up.');
      call = remote(key); draftSpace = key.slice(0, 6) + '-';
    }
    await refresh(); render();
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
start();
