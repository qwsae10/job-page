import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const ERRORS = {
  link_not_valid: 'link',
  answers_too_long: 'That is longer than this page can save. Try trimming it.',
  too_many_files: 'You have 20 files saved. Delete one first.',
  too_many_kits_today: 'That is 15 kits in one day. More can be asked for tomorrow.',
  too_many_messages_today: 'That is a lot of messages for one day. Try again tomorrow.',
  job_needs_title: 'Add a job title first.',
  suggestion_not_found: 'You already answered that one.',
};

export class ApiError extends Error {}

export function remote(key) {
  return async (name, args = {}) => {
    let res;
    try {
      res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/jp_${name}`, {
        method: 'POST',
        headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_key: key, ...args }),
      });
    } catch {
      throw new ApiError("That didn't save. Check your connection and try again.");
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* handled below */ }
    if (!res.ok) {
      const known = ERRORS[data?.message];
      if (known === 'link') { const e = new ApiError('link'); e.badLink = true; throw e; }
      throw new ApiError(known || 'Something went wrong on the page\'s side. Try again in a minute.');
    }
    return data;
  };
}
