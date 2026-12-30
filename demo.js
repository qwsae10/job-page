// A made-up person, kept in memory only. Open the page with ?demo to see it.
export function demo() {
  const ago = (d, hrs = 0) => new Date(Date.now() - d * 864e5 - hrs * 36e5).toISOString();
  let id = 100; const next = () => ++id;
  const cv = `# Sam Rivera
Columbus, OH | sam@example.com
## Experience
### Front Desk Lead, Example Dental Group | 2022 to now
- Responsible for scheduling and phones
- Trained three new front desk staff
- Keep supply orders for two offices
### Server, Sample Street Cafe | 2019 to 2022
- Worked busy weekend shifts and closed the register
## Education
Associate degree, Business, Example Community College
## Skills
Excel, Dentrix, scheduling, Spanish`;
  const S = {
    person: { name: 'Sam Rivera', last_checked_at: ago(0, 2), last_search_at: ago(1) },
    answers: { finished_at: ago(9), updated_at: ago(9), answers: { careers: 'Office coordinator or operations work, maybe HR', where: 'Columbus, north side', place: ['On-site', 'Hybrid'], type: ['Full time'], pay: 'At least $20 an hour, hoping for $24', reach: 'A step up' } },
    materials: { cv: { id: 2, body: cv, source: 'person', note: 'From sam-cv.pdf', created_at: ago(8) } },
    versions: [{ id: 2, kind: 'cv', source: 'person', note: 'From sam-cv.pdf', created_at: ago(8) }, { id: 1, kind: 'cv', source: 'person', note: 'Edited by you', created_at: ago(9) }],
    files: [],
    jobs: [
      { id: 1, title: 'Office Coordinator', company: 'Example Logistics', location: 'Westerville, about 20 min', pay: '$22 to $25 an hour', url: 'https://example.com/jobs/1', why: 'They want someone who runs a front office, orders supplies and trains people. You do all three now.', concern: 'Asks for one year of QuickBooks, which is not on your CV.', status: 'new', posted_on: ago(3).slice(0, 10), added_at: ago(1), status_at: ago(1), note: '' },
      { id: 2, title: 'HR Assistant', company: 'Sample Health', location: 'Columbus, hybrid', pay: '$21 an hour', url: 'https://example.com/jobs/2', why: 'Entry level HR, and your staff training counts. Spanish is listed as a plus.', concern: 'Contract for six months, with no promise it becomes permanent.', status: 'new', posted_on: ago(5).slice(0, 10), added_at: ago(1), status_at: ago(1), note: '' },
      { id: 3, title: 'Practice Manager', company: 'Example Eye Care', location: 'Dublin, about 25 min', pay: '', url: 'https://example.com/jobs/3', why: 'A step up from leading a front desk to running the whole office.', concern: 'No pay listed.', status: 'saved', added_at: ago(8), status_at: ago(6), note: '' },
      { id: 4, title: 'Operations Assistant', company: 'Sample Supply Co', location: 'Columbus', pay: '$48,000 a year', url: 'https://example.com/jobs/4', why: 'Supply ordering for several sites.', concern: 'Starts at 6 a.m.', status: 'applied', applied_on: ago(9).slice(0, 10), added_at: ago(15), status_at: ago(9), note: 'Spoke with Dana at the front office.' },
    ],
    kits: [{ job_id: 3, status: 'ready', verdict: 'Apply. Best match: you already lead a front desk. Biggest gap: no budget work on your CV.', resume: cv.replace('Responsible for scheduling and phones', 'Run scheduling and phones for a busy dental office'), cover_letter: 'Dear hiring team,\n\nI lead the front desk at Example Dental Group and would like to do the same work for your whole office.\n\nSam Rivera', form_answers: 'Front Desk Lead, Example Dental Group, 2022 to now\nScheduling, phones, supply orders, training', notes: 'Moved supply orders to the top. Check that the dates are right.', asked_at: ago(5), ready_at: ago(5) }],
    workshop: [
      { id: 10, author: 'claude', kind: 'message', body: 'Your CV is clear and one page. The front desk job has the most to gain, so I started there.', created_at: ago(1) },
      { id: 11, author: 'claude', kind: 'question', body: 'About how many calls or appointments did you handle on a normal day?', created_at: ago(1) },
      { id: 12, author: 'claude', kind: 'question', body: 'What went wrong most often with supply orders, and how did you fix it?', created_at: ago(1) },
    ],
    suggestions: [{ id: 20, before: 'Responsible for scheduling and phones', after: 'Run scheduling and phones for a two-office dental group', reason: 'Starts with what you do and shows the size of the job.', status: 'open' }],
  };
  const job = (n) => S.jobs.find((j) => j.id === n);
  const addVersion = (kind, body, note, source = 'person') => { const v = { id: next(), kind, body, note, source, created_at: ago(0) }; S.materials[kind] = v; S.versions.unshift(v); return v; };
  const bodies = { 1: cv.split('## Skills')[0].trim(), 2: cv }; const blobs = {};
  const does = {
    load: () => structuredClone(S),
    last_search: () => ({ ran_at: ago(1), sources: [{ name: 'Sample job board', looked_at: 48, added: 1 }, { name: 'Employer sites', looked_at: 21, added: 1 }, { name: 'Another board', looked_at: 0, added: 0, problem: 'Did not answer this time' }] }),
    save_answers: (a) => { S.answers = { answers: a.p_answers, finished_at: S.answers.finished_at, updated_at: ago(0) }; return S.answers; },
    save_material: (a) => { const v = addVersion(a.p_kind, a.p_body, a.p_note); bodies[v.id] = a.p_body; return v; },
    get_version: (a) => ({ body: bodies[a.p_id], created_at: ago(9) }),
    save_file: (a) => { const n = next(); blobs[n] = { name: a.p_name, mime: a.p_mime, data: a.p_data }; S.files.unshift({ id: n, kind: a.p_kind, name: a.p_name, created_at: ago(0) }); return { id: n }; },
    get_file: (a) => blobs[a.p_id],
    delete_file: (a) => { S.files = S.files.filter((f) => f.id !== a.p_id); return true; },
    set_status: (a) => { const j = job(a.p_job); j.status = a.p_status; j.status_at = ago(0); j.applied_on = a.p_status === 'applied' ? j.applied_on || ago(0).slice(0, 10) : ['new', 'saved', 'dismissed'].includes(a.p_status) ? null : j.applied_on; return { status: j.status, status_at: j.status_at, applied_on: j.applied_on }; },
    set_note: (a) => { job(a.p_job).note = a.p_note; return true; },
    add_job: (a) => { if (!a.p_title.trim()) throw new Error('Add a job title first.'); const n = next(); S.jobs.push({ id: n, title: a.p_title, company: a.p_company, location: '', pay: '', url: a.p_url, why: '', concern: '', status: a.p_status, applied_on: a.p_status === 'applied' ? ago(0).slice(0, 10) : null, added_at: ago(0), status_at: ago(0), note: '' }); return { id: n }; },
    ask_kit: (a) => { S.kits = S.kits.filter((k) => k.job_id !== a.p_job).concat({ job_id: a.p_job, status: 'asked', asked_at: ago(0) }); return { status: 'asked', asked_at: ago(0) }; },
    say: (a) => { const w = { id: next(), author: 'person', kind: 'message', body: a.p_body, reply_to: a.p_reply_to ?? null, created_at: ago(0) }; S.workshop.push(w); return w; },
    decide: (a) => { const s = S.suggestions.find((x) => x.id === a.p_id); s.status = a.p_accept ? 'accepted' : 'rejected'; s.applied = a.p_accept; if (a.p_accept) { const v = addVersion('cv', S.materials.cv.body.replace(s.before, a.p_text || s.after), 'Accepted an edit', 'suggestion'); bodies[v.id] = v.body; } S.suggestions = S.suggestions.filter((x) => x !== s); return { applied: s.applied }; },
  };
  return async (name, args = {}) => does[name](args);
}
