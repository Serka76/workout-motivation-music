// Takes likes from the Mini App. One like per person per mix. Needs no bot token:
// Telegram signs the launch data, and the signature is checked with Telegram's public key.
// Settings: BOT_ID (number before the colon in the token), ORIGIN and LIST (the app page), DATA (file), PORT.
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';

const { BOT_ID, ORIGIN, LIST, DATA = '/data/likes.json', PORT = 8080 } = process.env;
if (!BOT_ID || !ORIGIN || !LIST) { console.error('BOT_ID, ORIGIN and LIST are required'); process.exit(1); }
// https://core.telegram.org/bots/webapps#validating-data-for-third-party-use
const HEX = process.env.TELEGRAM_KEY || 'e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d';
const KEY = crypto.createPublicKey({ key: Buffer.from('302a300506032b6570032100' + HEX, 'hex'), format: 'der', type: 'spki' });

// people are kept as salted hashes, the file holds no Telegram ids or names
const db = fs.existsSync(DATA) ? JSON.parse(fs.readFileSync(DATA, 'utf8')) : { salt: crypto.randomBytes(16).toString('hex'), likes: {} };
const save = () => { fs.writeFileSync(DATA + '.tmp', JSON.stringify(db)); fs.renameSync(DATA + '.tmp', DATA); };
save();

export function person(initData) {
  const p = new URLSearchParams(initData), sign = p.get('signature');
  if (!sign) return null;
  p.delete('hash'); p.delete('signature');
  const text = `${BOT_ID}:WebAppData\n` + [...p].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  if (!crypto.verify(null, Buffer.from(text), KEY, Buffer.from(sign, 'base64url'))) return null;
  const age = Date.now() / 1000 - p.get('auth_date');
  if (!(age > -300 && age < 86400)) return null;
  const id = JSON.parse(p.get('user') || '{}').id;
  return id ? crypto.createHmac('sha256', db.salt).update(String(id)).digest('base64url').slice(0, 22) : null;
}

let known = new Set(), knownAt = 0;
async function exists(mix) { // only mixes from the app's own list; a new one is looked up at most once a minute
  if (!known.has(mix) && Date.now() - knownAt > 60_000) {
    knownAt = Date.now();
    const r = await fetch(LIST, { signal: AbortSignal.timeout(8000) });
    if (r.ok) known = new Set((await r.json()).map(m => `${m.s}-${m.n}`));
  }
  return known.has(mix);
}

const counts = () => Object.fromEntries(Object.entries(db.likes).map(([k, v]) => [k, v.length]).filter(x => x[1]));
const mine = who => Object.keys(db.likes).filter(k => db.likes[k].includes(who));

const server = http.createServer(async (q, r) => {
  const send = (code, body) => { r.writeHead(code, {
    'content-type': 'application/json', 'access-control-allow-origin': ORIGIN, 'access-control-allow-headers': 'content-type',
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); r.end(JSON.stringify(body)); };
  try {
    if (q.url.split('?')[0] !== '/likes') return send(404, {});
    if (q.method === 'OPTIONS') return send(200, {});
    if (q.method === 'GET') return send(200, { counts: counts() });
    if (q.method !== 'POST') return send(405, {});
    let text = '';
    for await (const c of q) if ((text += c).length > 8192) return send(413, {});
    const { initData, mix, on } = JSON.parse(text), who = person(String(initData));
    if (!who) return send(403, { error: 'not signed by Telegram or too old' });
    if (mix !== undefined) {
      if (typeof mix !== 'string' || !await exists(mix)) return send(400, { error: 'unknown mix' });
      const list = (db.likes[mix] ||= []), i = list.indexOf(who);
      if (on && i < 0) list.push(who); else if (!on && i >= 0) list.splice(i, 1);
      save();
    }
    send(200, { counts: counts(), mine: mine(who) });
  } catch (e) { console.error(e.message); if (!r.headersSent) send(e instanceof SyntaxError ? 400 : 500, {}); }
});
server.requestTimeout = 10_000;
server.listen(+PORT);
