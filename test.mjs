import test from 'node:test'; import assert from 'node:assert'; import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os';
import { spawn } from 'node:child_process'; import { parseTitle, put, mixFrom } from './catalog.mjs';
const id = t => { const p = parseTitle(t); return p && `${p.s} ${p.n}`; };
test('names from the channel', () => {
  for (const [t, want] of [['Workout Motivation vol.46 (Deep Edition)', 'deep 46'], ['Workout Motivation vol.32 (#GHouse Edition)', 'ghouse 32'],
    ['Workout Motivation vol.13 (Flex  Edition)', 'flex 13'], ['Workout Motivation vol.5 (Flex Lounge Edition)', 'flex 5'],
    ['Workout Motivation vol.0 (Special Mix Edition)', 'special 0'], ['Workout Motivation vol.17', 'classic 17'],
    ['Workout_Motivation_vol.18_(Alternative_Edition).mp3', 'alternative 18'], ['Workout Motivation vol.3 (Russian Dance Edition)', 'russian-dance 3'],
    ['Workout Motivation vol.2(#DubStep Edition) [Mixed by Sergey Sychev ]', 'dubstep 2'], ['Workout Motivation vol.01 (Russian Dance Edition)[Mixed by Sergey Sychev ](42Club Presents).mp3', 'russian-dance 1'],
    ['Workout_Motivation_vol_15_#GHouse_EditionMixed_by_Sergey_Sychev.mp3', 'ghouse 15'],
    ['Some other song', null], [undefined, null]]) assert.equal(id(t), want, String(t));
  assert.equal(parseTitle('Workout Motivation vol.3 (Russian Dance Edition)').name, 'Russian Dance Edition');
});
test('page and version.txt carry the same version', () =>
  assert.ok(fs.readFileSync('public/index.html', 'utf8').includes(`const V='${fs.readFileSync('public/version.txt', 'utf8').trim()}';`)));
test('one entry per mix, newest post wins', () => {
  const a = put([{ s: 'deep', n: 1, post: 230 }], { s: 'deep', n: 1, post: 77 }); assert.equal(a[0].post, 230);
  assert.deepEqual(put(a, { s: 'deep', n: 1, post: 400 }).map(m => m.post), [400]);
  assert.deepEqual(put([{ s: 'deep', n: 9, post: 5 }], { s: 'deep', n: 10, post: 5 }).map(m => m.n), [10]); // renamed post
});
test('a mix sent as a file keeps the known length', () => {
  const m = mixFrom({ document: { mime_type: 'audio/mpeg', file_name: 'Workout_Motivation_vol.15_(#GHouse_Edition).mp3' } }, 32, 9);
  assert.deepEqual(put([{ s: 'ghouse', n: 15, min: 87 }], m), [{ s: 'ghouse', n: 15, post: 32, date: 9, min: 87 }]);
  assert.equal(mixFrom({ document: { mime_type: 'image/png', file_name: 'Workout Motivation vol.1.png' } }, 5, 9), null);
});
test('scan, new post, edit and a run that did not save, against a fake Telegram', async t => {
  const chat = { id: -1, username: 'WorkoutMotivationMusic' }, A = title => ({ title, duration: 4000, thumbnail: { file_id: 'pic' } });
  const old = { 2: A('Workout Motivation vol.1 (Deep Edition)'), 90: A('Workout Motivation vol.2') };
  const up = [
    { update_id: 10, channel_post: { message_id: 96, chat, date: 99, audio: A('Workout Motivation vol.47 (Deep Edition)') } },
    { update_id: 11, channel_post: { message_id: 97, chat, date: 99, text: 'hello' } },
    { update_id: 12, channel_post: { message_id: 98, chat: { id: -2, username: 'other' }, date: 99, audio: A('Workout Motivation vol.99') } },
    { update_id: 13, edited_channel_post: { message_id: 96, chat, date: 99, audio: A('Workout Motivation vol.48 (Deep Edition)') } },
    { update_id: 14, message_reaction_count: { chat, message_id: 90, date: 99, reactions: [{ type: { type: 'emoji', emoji: '🔥' }, total_count: 3 }, { type: { type: 'emoji', emoji: '👎' }, total_count: 5 }, { type: { type: 'paid' }, total_count: 1 }] } }];
  let limited = false, deleted = 0, started = false, menu, rights = false, pinned, pins = [{ message_id: 3 }, { message_id: 5, is_automatic_forward: true }, { message_id: 7, is_automatic_forward: true }]; const sent = [];
  const api = http.createServer(async (q, r) => {
    let b = ''; for await (const c of q) b += c; b = JSON.parse(b || '{}'); const m = q.url.split('/').pop();
    const ok = result => r.end(JSON.stringify({ ok: true, result })), bad = (error_code, x) => r.end(JSON.stringify({ ok: false, error_code, description: 'no', ...x }));
    if (q.url.startsWith('/file/')) return r.end('JPG');
    if (m === 'getUpdates') return ok(up.filter(x => x.update_id >= b.offset));
    if (m === 'setChatMenuButton') { menu = b.menu_button.web_app.url; return ok(true); }
    if (m === 'setMyDescription' ) return ok(true);
    if (m === 'getChat') return ok(b.chat_id === -9 ? { pinned_message: pins.at(-1) } : { linked_chat_id: -9 });
    if (m === 'unpinChatMessage') { assert.equal(b.chat_id, -9); pins = pins.filter(x => x.message_id !== b.message_id); return ok(true); }
    if (m === 'getWebhookInfo') return ok({ url: '', pending_update_count: 0 });
    if (m === 'getMe') return ok({ id: 1, username: 'TestBot' });
    if (m === 'getChatMember') return ok({ can_post_messages: rights, can_edit_messages: rights });
    if (m === 'sendMessage') { sent.push(b); return ok({ message_id: 500 }); }
    if (m === 'pinChatMessage') { pinned = b.message_id; return ok(true); }
    if (m === 'getFile') return ok({ file_path: 'x.jpg' });
    if (m === 'getChatAdministrators') return ok([{ status: 'administrator', user: { id: 5 } }, { status: 'creator', user: { id: 7 } }]);
    if (m === 'sendChatAction') return started ? ok(true) : bad(403);
    if (m === 'deleteMessage') { deleted++; return ok(true); }
    assert.equal(b.chat_id, 7);
    if (b.message_id === 2 && !limited) { limited = true; return bad(429, { parameters: { retry_after: 1 } }); }
    if (b.message_id > 90 || b.message_id % 45) if (b.message_id !== 2) return bad(400);
    ok({ message_id: 900 + b.message_id, forward_origin: { date: b.message_id }, audio: old[b.message_id] });
  }).listen(0);
  const D = fs.mkdtempSync(os.tmpdir() + '/mix-'); fs.mkdirSync(D + '/public/covers', { recursive: true });
  fs.writeFileSync(D + '/public/mixes.json', '[{"s":"deep","n":1,"min":60},{"s":"rap","n":1,"min":60}]');
  t.after(() => { api.close(); api.closeAllConnections(); fs.rmSync(D, { recursive: true }); });
  const env = { ...process.env, BOT_TOKEN: 'secret-token', TELEGRAM_API: `http://127.0.0.1:${api.address().port}`, DATA_DIR: D, SCAN_PAUSE_MS: '0', NO_PROXY: '*' };
  const run = (...a) => new Promise(r => { let o = ''; const p = spawn('node', ['sync.mjs', ...a], { env }); p.stdout.on('data', d => o += d); p.stderr.on('data', d => o += d); p.on('close', c => r([c, o])); });
  const list = () => JSON.parse(fs.readFileSync(D + '/public/mixes.json')).map(m => [m.s, m.n, m.post]);
  assert.equal((await run('setup', 'https://x.test/'))[0], 0); assert.match(menu, /^https:\/\/x\.test\/\?v=\d+$/);
  assert.match((await run('announce'))[1], /needs more rights/); assert.equal(sent.length, 0); rights = true;
  for (let i = 0; i < 2; i++) assert.equal((await run('announce'))[0], 0); // a second run does not post again
  assert.equal(sent.length, 1); assert.equal(pinned, 500); assert.equal(sent[0].reply_markup.inline_keyboard[0][0].url, 'https://t.me/TestBot?startapp');
  assert.match((await run('scan'))[1], /press Start/); started = true;
  const [c, out] = await run('scan'); assert.equal(c, 0, out); assert.equal(deleted, 3); assert.ok(!out.includes('secret'));
  assert.deepEqual(list(), [['deep', 1, 2], ['rap', 1, undefined], ['classic', 2, 90]]);
  for (let i = 0; i < 2; i++) { // second round: the offset was lost, the same updates come again
    fs.rmSync(D + '/state.json'); assert.equal((await run())[0], 0);
    assert.deepEqual(list().slice(3), [['deep', 48, 96]]);
  }
  assert.deepEqual(pins, [{ message_id: 3 }]); // the pin made by a person stays
  assert.equal(JSON.parse(fs.readFileSync(D + '/state.json')).offset, 15);
  const liked = () => JSON.parse(fs.readFileSync(D + '/public/mixes.json')).find(m => m.post === 90).likes;
  assert.equal(liked(), 3); assert.equal((await run('scan'))[0], 0); assert.equal(liked(), 3); // a rescan keeps the rating
  assert.equal(fs.readFileSync(D + '/public/covers/deep-48.jpg', 'utf8'), 'JPG');
});
