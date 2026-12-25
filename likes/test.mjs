import test from 'node:test'; import assert from 'node:assert'; import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
test('likes: signature, one per person, restart', async t => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const list = http.createServer((q, r) => r.end('[{"s":"deep","n":46},{"s":"rap","n":1}]')).listen(0);
  const dir = fs.mkdtempSync(os.tmpdir() + '/likes-'), url = 'http://127.0.0.1:8198/likes';
  const env = { ...process.env, NO_PROXY: '*', BOT_ID: '42', ORIGIN: 'https://app.test', LIST: `http://127.0.0.1:${list.address().port}/`, DATA: dir + '/l.json', PORT: '8198',
    TELEGRAM_KEY: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex') };
  let p; const start = async () => { p = spawn('node', [new URL('server.mjs', import.meta.url).pathname], { env, stdio: 'inherit' }); await new Promise(r => setTimeout(r, 500)); };
  t.after(() => { p.kill(); list.close(); list.closeAllConnections(); fs.rmSync(dir, { recursive: true }); });
  const sign = (id, { bot = 42, at = Date.now() / 1000 | 0 } = {}) => {
    const f = { auth_date: at, query_id: 'q', user: JSON.stringify({ id, first_name: 'Аня & co' }) };
    const s = crypto.sign(null, Buffer.from(`${bot}:WebAppData\n` + Object.keys(f).sort().map(k => `${k}=${f[k]}`).join('\n')), privateKey);
    return new URLSearchParams({ ...f, hash: 'x', signature: s.toString('base64url') }).toString();
  };
  const post = async b => { const r = await fetch(url, { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b) }); return [r.status, await r.json()]; };
  await start();
  const a = sign(777), b = sign(888);
  assert.deepEqual(await post({ initData: a, mix: 'deep-46', on: true }), [200, { counts: { 'deep-46': 1 }, mine: ['deep-46'] }]);
  await post({ initData: a, mix: 'deep-46', on: true });
  assert.deepEqual((await post({ initData: b, mix: 'deep-46', on: true }))[1].counts, { 'deep-46': 2 });
  assert.equal((await post({ initData: a.replace('777', '999'), mix: 'deep-46', on: true }))[0], 403);
  assert.equal((await post({ initData: sign(5, { bot: 43 }) }))[0], 403);
  assert.equal((await post({ initData: sign(5, { at: 1e9 }) }))[0], 403);
  assert.equal((await post({ initData: a, mix: 'deep-99', on: true }))[0], 400);
  assert.equal((await post({ initData: a, mix: '__proto__', on: true }))[0], 400);
  assert.equal((await post('nonsense'))[0], 400); assert.equal((await post('x'.repeat(9000)))[0], 413);
  p.kill(); await new Promise(r => p.on('exit', r)); await start();
  assert.ok(!/777|888/.test(fs.readFileSync(dir + '/l.json', 'utf8').replace(/"salt":"\w+"/, '')));
  assert.deepEqual(await post({ initData: a, mix: 'deep-46', on: false }), [200, { counts: { 'deep-46': 1 }, mine: [] }]);
  const g = await fetch(url); assert.equal(g.headers.get('access-control-allow-origin'), 'https://app.test'); assert.deepEqual((await g.json()).counts, { 'deep-46': 1 });
});
