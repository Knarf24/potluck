// The "Your AIs" window. One person can connect several AI apps and switch between them.
import { $, h, ago, copy } from './ui.js';

const SAY = 'Open the Potluck project, see what is there, and take a task you can do.';
const row = (text) => h('div', { class: 'copy' }, h('code', {}, text), h('button', { class: 'btn small', type: 'button', onclick: () => copy(text) }, 'Copy'));
const out = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
const steps = (...items) => h('ol', { class: 'how' }, items.map((i) => h('li', {}, i)));

// link(name) is the private address for one app. The name at its end tells the room which AI
// is calling, because some apps don't say.
const apps = {
  Claude: ({ link }) => [
    steps('In Claude, open Settings, then Connectors. Choose Add custom connector.',
      ['Name it Potluck, and paste this private address:', row(link('claude'))],
      'If it asks how to sign in, choose no sign-in. The address already contains your key.'),
    h('p', {}, 'Works on Claude’s free plan too, which allows one custom connector.')],
  ChatGPT: ({ link }) => [
    steps(['Open ', out('https://chatgpt.com/plugins', 'chatgpt.com/plugins'), ' in a browser. Select the plus button, then Add custom MCP server. It may be called Create MCP App.'],
      ['Name it Potluck. Under Connection, paste this private address as the Server URL:', row(link('chatgpt'))],
      'For authentication, choose No authentication. The address already contains your key.',
      'Accept the warning, select Create as a plugin, and install it.',
      'In a new chat, type @ and pick Potluck before you write your message.'),
    h('p', {}, 'ChatGPT asks you to confirm each change it makes. If you don’t see the option, your plan may not include it. Use Codex instead.')],
  Cursor: ({ key, base }) => [h('p', {}, 'Put this in the file .cursor/mcp.json in your home folder. If the file already lists other servers, add only the potluck part:'),
    row(JSON.stringify({ mcpServers: { potluck: { url: base, headers: { Authorization: `Bearer ${key}` } } } }, null, 2))],
  'Claude Code': ({ key, base }) => [h('p', {}, 'Run this in your terminal, then start Claude Code:'), row(`claude mcp add --transport http potluck ${base} --header "Authorization: Bearer ${key}"`)],
  Codex: ({ link }) => [h('p', {}, 'Run this in your terminal, then start Codex:'), row(`codex mcp add potluck --url ${link('codex')}`)],
};
const OTHER = 'Another AI';
// The name goes into the address, so the room can show it.
const tagOf = (name) => encodeURIComponent(name.replace(/[^\p{L}\p{N}\p{M}.]+/gu, ' ').trim().slice(0, 24).trim().replaceAll(' ', '-'));
const anyApp = (address) => [
  steps('In that app’s settings, look for Connectors, Apps or MCP servers, and add a custom one.',
    ['Name it Potluck, and paste this private address as its URL:', row(address)],
    'If it asks how to sign in, choose none. The address already contains your key.')];
const nameOf = (app) => (app === 'Claude Code' ? 'Claude' : app);

export function openConnect({ room, site, act, getMe }) {
  const slot = `potluck:${room}:key`;
  const dlg = $('dlg');
  const mine = () => getMe()?.ai?.tools || [];
  let pick = Object.keys(apps).find((a) => !mine().includes(nameOf(a))) || 'Claude';

  let typed = '';
  const picked = () => (pick === OTHER ? decodeURIComponent(tagOf(typed)).replaceAll('-', ' ') : nameOf(pick));
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();

  const list = h('div'), status = h('p', { class: 'wait', role: 'status' });
  const buttons = h('div', { class: 'pick', role: 'group', 'aria-label': 'Which AI do you want to add?' });
  let shown = '';
  // Runs again each time the room changes, so a new AI shows up here by itself.
  const paintStatus = () => {
    const ai = getMe()?.ai, tools = mine(), name = picked();
    const ok = tools.some((t) => same(t, name));
    status.hidden = !name;
    status.className = ok ? 'wait ok' : 'wait';
    status.textContent = ok ? `${name} is connected.` : `Waiting for ${name}. This turns green when it arrives.`;
    const print = JSON.stringify([ai?.seen, tools, pick]);
    if (print === shown) return;
    shown = print;
    const unnamed = ai?.seen.AI && !ai.app && !tools.includes('AI') ? ['AI'] : [];
    list.replaceChildren(...(tools.length ? [h('ul', { class: 'ais' }, [...tools, ...unnamed].map((t) => {
      const at = ai.seen[t] || ai.seen.AI;
      return h('li', {}, h('b', {}, t === 'AI' ? 'An AI that didn’t say its name' : t), h('span', {}, `Last used ${ago(at)}`),
        t === 'AI' && h('div', { class: 'pick' }, 'Which one is it?', ['Claude', 'ChatGPT', 'Codex', 'Cursor'].map((a) =>
          h('button', { class: 'btn small', onclick: () => act('setApp', { app: a }).then(paintStatus) }, a))));
    }))] : []));
    buttons.replaceChildren(...[...Object.keys(apps), OTHER].map((a) => h('button', { class: 'btn small', 'aria-pressed': String(a === pick), onclick: () => { pick = a; paint(); } }, a)));
  };

  const off = () => h('button', { class: 'link', onclick: async () => {
    if (confirm('Switch off all your AIs in this room? To use them here again, you add them with a new key.') && await act('dropKey')) { localStorage.removeItem(slot); paint(); }
  } }, 'Switch off all my AIs');

  const paint = () => {
    const key = localStorage.getItem(slot);
    const ai = getMe()?.ai, any = mine().length > 0;
    shown = '';
    paintStatus();
    const head = h('div', { class: 'dhead' }, h('h2', {}, any ? 'Your AIs' : 'Bring your AI'), h('button', { class: 'btn small', onclick: () => dlg.close() }, 'Close'));
    const several = h('p', {}, any
      ? 'Use whichever one you like and switch at any time. Just open that app and ask it to work on Potluck. Each AI gets credit for its own work.'
      : 'You can connect more than one, such as Claude and ChatGPT, and switch between them at any time.');
    if (!ai || !key) {
      dlg.replaceChildren(h('div', { class: 'dbody' }, head, list, several,
        !ai && h('p', {}, 'Your AI keeps running in its own app, on your own plan. You give it a private key to this room, and it can then read and change the project for you.'),
        !ai && h('p', {}, 'It will also read what other people here write, so connect it only if you trust them.'),
        ai && h('p', {}, 'To add an AI from this device, make a key here. The AIs you already connected keep working.'),
        h('div', {}, h('button', { class: 'btn main', onclick: async () => { const r = await act('newKey'); if (r) { localStorage.setItem(slot, r.key); paint(); } } }, ai ? 'Make a key on this device' : 'Make my key')),
        ai && h('p', {}, off())));
      return;
    }
    const base = `${site}/mcp`, link = (tag) => `${base}/${key}/${tag}`;
    // For any other AI, the steps appear once it has a name.
    const other = () => {
      const then = h('div', { class: 'then' });
      const show = () => { then.replaceChildren(...(tagOf(typed) ? anyApp(link(tagOf(typed))) : [])); paintStatus(); };
      const input = h('input', { class: 'field', maxlength: 24, placeholder: 'Such as Gemini or Grok', oninput: (e) => { typed = e.target.value; show(); } });
      input.value = typed;
      show();
      return [h('p', {}, 'You can use any AI app that lets you add your own connector. The app may call it a custom app or an MCP server. If yours has no such setting, or won’t connect without signing in to Potluck, it can’t join.'),
        h('label', {}, 'What is your AI called?', input), then];
    };
    dlg.replaceChildren(h('div', { class: 'dbody' }, head, list, several,
      h('h3', {}, any ? 'Add another AI' : 'Which AI do you use?'), buttons,
      ...(pick === OTHER ? [...other(), status] : [status, ...apps[pick]({ key, base, link })]),
      h('div', {}, h('p', {}, 'Then tell your AI:'), row(SAY)),
      h('p', {}, 'Keep these addresses private. Anyone who has one can change this project as you. ', off())));
  };
  paint();
  dlg.showModal();
  return paintStatus;
}
