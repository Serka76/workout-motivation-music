// Reads edition and volume from the name of a mix, e.g. "Workout Motivation vol.46 (Deep Edition)".
// No edition in the name: the plain "Workout Motivation" series.
const KNOWN = [
  [/g[\s_-]*house/i, 'ghouse'], [/alternative/i, 'alternative'], [/special/i, 'special'], [/flex/i, 'flex'],
  [/trance/i, 'trance'], [/retro/i, 'retro'], [/deep/i, 'deep'], [/\brap\b/i, 'rap'],
];

export function parseTitle(raw) {
  const t = String(raw || '').replace(/\.(mp3|m4a|wav|flac|ogg)$/i, '').replace(/_/g, ' ');
  if (!/workout\s*motivation/i.test(t)) return null;
  const n = t.match(/vol\s*\.?\s*(\d+)/i) || t.match(/motivation\D*?(\d+)/i);
  if (!n) return null;
  // brackets can be missing: "vol 15 #GHouse EditionMixed by ..."
  const ed = (t.match(/\(\s*([^()]+?)\s*edition\s*\)/i) || t.match(/vol\s*\.?\s*\d+[\s(]*([^()]+?)\s*edition/i))?.[1].replace(/\s+/g, ' ').slice(0, 40);
  if (!ed) return { s: 'classic', n: +n[1] };
  for (const [re, s] of KNOWN) if (re.test(ed)) return { s, n: +n[1] };
  const s = ed.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, ''); // an edition we have not met yet
  return s ? { s, n: +n[1], name: ed + ' Edition' } : null;
}

export function mixFrom(msg, post, date) {
  // a mix can also be sent as a plain file, Telegram then gives no duration
  const a = msg?.audio || (/^audio\//.test(msg?.document?.mime_type) && msg.document);
  if (!a) return null;
  const p = parseTitle(a.title) || parseTitle(a.file_name) || parseTitle(msg.caption);
  return p && { ...p, ...(a.duration && { min: Math.max(1, Math.round(a.duration / 60)) }), post, date };
}

// One entry per edition and number. The newest post of the same mix wins.
export function put(mixes, mix) {
  const rest = mixes.filter(m => m.post !== mix.post || (m.s === mix.s && m.n === mix.n));
  const i = rest.findIndex(m => m.s === mix.s && m.n === mix.n);
  if (i < 0) return [...rest, mix];
  if (rest[i].post === mix.post && rest[i].likes) mix = { ...mix, likes: rest[i].likes };
  if (!mix.min && rest[i].min) mix = { ...mix, min: rest[i].min };
  if ((rest[i].post || 0) <= mix.post) rest[i] = mix;
  return rest;
}

// likes = all reactions on the post except the plainly negative ones and paid stars
// (one person can send many stars)
const NO = new Set(['👎', '💩', '🤮']);
export const likes = reactions => reactions.reduce((n, r) => n + (r.type.type === 'paid' || NO.has(r.type.emoji) ? 0 : r.total_count), 0);
