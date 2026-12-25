// Runs once and exits. `node sync.mjs` takes new channel posts, `node sync.mjs scan` reads the old ones,
// `node sync.mjs scan 32` reads one post.
// BOT_TOKEN comes from the environment, the channel address from the CH line of public/index.html.
import fs from 'node:fs';
import { mixFrom, put, likes } from './catalog.mjs';

const API = process.env.TELEGRAM_API || 'https://api.telegram.org', DIR = process.env.DATA_DIR || '.';
const TOKEN = process.env.BOT_TOKEN, PAUSE = +(process.env.SCAN_PAUSE_MS ?? 1100);
const LIST = `${DIR}/public/mixes.json`, STATE = `${DIR}/state.json`, COVERS = `${DIR}/public/covers`;
const CHANNEL = '@' + fs.readFileSync(new URL('public/index.html', import.meta.url), 'utf8').match(/CH='https:\/\/t\.me\/(\w+)'/)[1];
const sleep = ms => new Promise(r => setTimeout(r, ms));
if (!TOKEN) { console.error('BOT_TOKEN is not set'); process.exit(1); }

let mixes = JSON.parse(fs.readFileSync(LIST, 'utf8'));
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { offset: 0, saved: 0 };
function save() {
  fs.writeFileSync(LIST, '[\n' + mixes.map(m => JSON.stringify(m)).join(',\n') + '\n]\n');
  fs.writeFileSync(STATE, JSON.stringify(state) + '\n');
}

async function call(method, params = {}) {
  for (;;) {
    const r = await fetch(`${API}/bot${TOKEN}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params), signal: AbortSignal.timeout(60_000),
    });
    const j = await r.json();
    if (j.ok) return j.result;
    if (j.error_code === 429) { await sleep((j.parameters?.retry_after ?? 5) * 1000); continue; }
    throw Object.assign(new Error(`${method}: ${j.description}`), { code: j.error_code });
  }
}

async function picture(file, name) {
  const path = `${COVERS}/${name}.jpg`;
  if (!file || !/^[\p{L}\p{N}-]+$/u.test(name) || fs.existsSync(path)) return;
  try {
    const { file_path } = await call('getFile', { file_id: file.file_id });
    const r = await fetch(`${API}/file/bot${TOKEN}/${file_path}`, { signal: AbortSignal.timeout(60_000) });
    if (r.ok) fs.writeFileSync(path, Buffer.from(await r.arrayBuffer()));
  } catch (e) { report(e); } // the page has a stand-in, a missing cover must not lose the mix
}
const report = e => console.error(String(e.message).replaceAll(TOKEN, '***'));

async function take(msg, post, date) {
  const mix = mixFrom(msg, post, date);
  if (!mix) { if (msg.audio || msg.document) console.log(`Post ${post}: a file without a recognisable name`); return; }
  mixes = put(mixes, mix);
  await picture((msg.audio || msg.document).thumbnail, `${mix.s}-${mix.n}`);
}

const inChannel = chat => '@' + chat.username?.toLowerCase() === CHANNEL.toLowerCase();

// Telegram keeps updates for a day. The saved offset confirms them on the next run,
// so a run that failed to save loses nothing.
async function fresh() {
  for (;;) {
    const updates = await call('getUpdates', { offset: state.offset, timeout: 0, allowed_updates: ['channel_post', 'edited_channel_post', 'message_reaction_count'] });
    for (const u of updates) {
      const m = u.channel_post || u.edited_channel_post;
      if (m && inChannel(m.chat)) await take(m, m.message_id, m.date);
      const r = u.message_reaction_count, mix = r && inChannel(r.chat) && mixes.find(x => x.post === r.message_id);
      if (mix) mix.likes = likes(r.reactions);
      if (r) console.log(`Reactions on post ${r.message_id}: ${r.reactions.map(x => (x.type.emoji || x.type.type) + ' ' + x.total_count).join(', ') || 'none'}${mix ? '' : ' (not a mix)'}`);
      state.offset = u.update_id + 1;
    }
    if (updates.length < 100) break;
  }
  const w = await call('getWebhookInfo');
  console.log(`Subscribed to: ${w.allowed_updates?.join(', ')}; waiting: ${w.pending_update_count}; webhook: ${w.url ? 'set' : 'none'}`);
  // GitHub stops a schedule in a repository with no activity for 60 days
  if (Date.now() - state.saved > 30 * 864e5) state.saved = Date.now();
  save();
}

// A bot cannot read old posts. Each one is forwarded to the channel owner, read, and the copy is deleted.
async function scan(only) {
  const owner = (await call('getChatAdministrators', { chat_id: CHANNEL })).find(a => a.status === 'creator')?.user.id;
  try { await call('sendChatAction', { chat_id: owner, action: 'typing' }); }
  catch { console.error('The channel owner has to open the bot and press Start first.'); process.exit(1); }
  let missed = 0, unread = 0;
  for (let id = only || 1; missed < 80 && (!only || id === only); id++) { // 80 empty numbers in a row: past the last post
    let m;
    try { m = await call('forwardMessage', { chat_id: owner, from_chat_id: CHANNEL, message_id: id, disable_notification: true }); }
    catch (e) { if (e.code !== 400) { save(); throw e; } missed++; unread++; continue; }
    missed = 0;
    if (only) console.log(`Post ${id}:`, Object.keys(m).filter(k => !/^(message_id|from|chat|date|forward)/.test(k)).join(', '), m.audio?.title, m.audio?.file_name);
    try { await take(m, id, m.forward_origin?.date ?? 0); }
    finally { await call('deleteMessage', { chat_id: owner, message_id: m.message_id }).catch(report); }
    await sleep(PAUSE);
  }
  save();
  console.log(`Posts not readable: ${unread}`);
}

// Telegram pins every channel post in the comments chat. Only those automatic copies are unpinned:
// the loop stops at the first pin that a person made.
async function tidyChat() {
  const chat_id = (await call('getChat', { chat_id: CHANNEL })).linked_chat_id;
  if (!chat_id) return;
  // Telegram shows the bot older pins only a few seconds after the newer ones are gone, so ask again when it looks empty
  const top = async () => { for (let i = 0; ; i++) { const p = (await call('getChat', { chat_id })).pinned_message; if (p || !n || i === 3) return p; await sleep(PAUSE * 4); } };
  let n = 0, last, pin;
  while ((pin = await top())?.is_automatic_forward && pin.message_id !== last && n < 300) {
    await call('unpinChatMessage', { chat_id, message_id: last = pin.message_id });
    console.log(`Unpinned in the comments chat: channel post ${pin.forward_origin?.message_id}`);
    n++; await sleep(PAUSE);
  }
  console.log(`Comments chat: unpinned ${n}, pin left: ${pin ? pin.is_automatic_forward ? 'automatic' : 'made by a person' : 'none'}`);
}

// `node sync.mjs setup <page address>`: the app button and the greeting in the bot's chat
async function setup(url) {
  const v = fs.readFileSync(new URL('public/version.txt', import.meta.url), 'utf8').trim(); // a new address skips old copies
  const me = await call('getMe');
  console.log('Main Mini App:', me.has_main_web_app, '; bot id:', me.id);
  await call('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Mixes', web_app: { url: `${url}?v=${v}` } } });
  await call('setMyDescription', { description: 'DJ mixes for training and active life. Press Start, then tap Mixes next to the message field to choose a mix.' });
}

// `node sync.mjs announce`: one post about the app, with a button, pinned in the channel
async function announce() {
  if (state.announced) { console.log(`Already published: post ${state.announced}`); return; }
  const bot = await call('getMe'), me = await call('getChatMember', { chat_id: CHANNEL, user_id: bot.id });
  if (!me.can_post_messages || !me.can_edit_messages) throw new Error(`The bot needs more rights in the channel. Post messages: ${!!me.can_post_messages}, edit messages: ${!!me.can_edit_messages}`);
  const m = await call('sendMessage', {
    chat_id: CHANNEL, parse_mode: 'HTML', disable_notification: true,
    text: `<b>All Workout Motivation mixes in one app</b>

DJ mixes for training and active life. Find a mix by edition, save your favorites and check the top rated.

Tap a mix and it plays here in Telegram. Like it? Leave a reaction, reactions make the rating.`,
    reply_markup: { inline_keyboard: [[{ text: 'Open the app', url: `https://t.me/${bot.username}?startapp` }]] },
  });
  state.announced = m.message_id; save();
  await call('pinChatMessage', { chat_id: CHANNEL, message_id: m.message_id, disable_notification: true });
  console.log(`Published and pinned: post ${m.message_id}`);
}

try { await (process.argv[2] === 'announce' ? announce() : process.argv[2] === 'setup' ? setup(process.argv[3]) : process.argv[2] === 'scan' ? scan(+process.argv[3]) : fresh().then(() => tidyChat().catch(report))); }
catch (e) { report(e); process.exit(1); }
console.log(`Mixes: ${mixes.length}, with a link to their post: ${mixes.filter(m => m.post).length}`);
