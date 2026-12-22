// The "Bring your AI" window.
import { $, h, copy } from './ui.js';

const SAY = 'Open the Potluck project, see what is there, and take a task you can do.';
const row = (text) => h('div', { class: 'copy' }, h('code', {}, text), h('button', { class: 'btn small', type: 'button', onclick: () => copy(text) }, 'Copy'));

const tools = {
  Claude: (url) => [
    h('ol', { class: 'how' },
      h('li', {}, 'In Claude, open Settings, then Connectors. Choose Add custom connector.'),
      h('li', {}, 'Name it Potluck, and paste this private address:', row(url)),
      h('li', {}, 'If it asks how to sign in, choose no sign-in. The address already contains your key.')),
    h('p', {}, 'Works on Claude’s free plan too, which allows one custom connector.')],
  ChatGPT: (url) => [
    h('ol', { class: 'how' },
      h('li', {}, 'Open ', h('a', { href: 'https://chatgpt.com/plugins', target: '_blank', rel: 'noopener' }, 'chatgpt.com/plugins'), ' in a browser. Select the plus button, then Add custom MCP server. It may be called Create MCP App.'),
      h('li', {}, 'Name it Potluck. Under Connection, paste this private address as the Server URL:', row(url)),
      h('li', {}, 'For authentication, choose No authentication. The address already contains your key.'),
      h('li', {}, 'Accept the warning, select Create as a plugin, and install it.'),
      h('li', {}, 'In a new chat, type @ and pick Potluck before you write your message.')),
    h('p', {}, 'ChatGPT asks you to confirm each change it makes. If you don’t see the option, your plan may not include it. Use Codex instead.')],
  'Claude Code': (url, key, base) => [h('p', {}, 'Run this in your terminal, then start Claude Code:'), row(`claude mcp add --transport http potluck ${base} --header "Authorization: Bearer ${key}"`)],
  Codex: (url) => [h('p', {}, 'Run this in your terminal, then start Codex:'), row(`codex mcp add potluck --url ${url}`)],
  Cursor: (url, key, base) => [h('p', {}, 'Put this in the file .cursor/mcp.json in your home folder. If the file already lists other servers, add only the potluck part:'),
    row(JSON.stringify({ mcpServers: { potluck: { url: base, headers: { Authorization: `Bearer ${key}` } } } }, null, 2))],
};

export function openConnect({ room, site, act, getMe }) {
  const slot = `potluck:${room}:key`;
  const dlg = $('dlg');
  let pick = 'Claude';

  const status = h('p', { class: 'wait', role: 'status' });
  const paintStatus = () => {
    const ai = getMe()?.ai;
    const name = pick === 'Claude Code' ? 'Claude' : pick;
    const ok = ai?.tools.includes(name) || ai?.tools.includes('AI');
    status.className = ok ? 'wait ok' : 'wait';
    status.textContent = ok ? `${ai.tools.includes(name) ? name : 'Your AI'} is connected.` : `Waiting for ${name}. This turns green when it arrives.`;
  };

  const paint = () => {
    const key = localStorage.getItem(slot);
    const has = getMe()?.ai && key;
    paintStatus();
    const head = h('div', { class: 'dhead' }, h('h2', {}, 'Bring your AI'), h('button', { class: 'btn small', onclick: () => dlg.close() }, 'Close'));
    if (!has) {
      dlg.replaceChildren(h('div', { class: 'dbody' }, head,
        h('p', {}, 'Your AI keeps running in its own app, on your own plan. You give it a private key to this room, and it can then read and change the project for you.'),
        h('p', {}, 'It will also read what other people here write, so connect it only if you trust them.'),
        getMe()?.ai && h('p', {}, 'You already made a key on another device. Making a new one switches that one off.'),
        h('div', {}, h('button', { class: 'btn main', onclick: async () => { const r = await act('newKey'); if (r) { localStorage.setItem(slot, r.key); paint(); } } }, 'Make my key'))));
      return;
    }
    const base = `${site}/mcp`;
    dlg.replaceChildren(h('div', { class: 'dbody' }, head,
      h('div', { class: 'pick', role: 'group', 'aria-label': 'Which AI do you use?' }, Object.keys(tools).map((t) =>
        h('button', { class: 'btn small', 'aria-pressed': String(t === pick), onclick: () => { pick = t; paint(); act('setApp', { app: t === 'Claude Code' ? 'Claude' : t }).then(paintStatus); } }, t))),
      ...tools[pick](`${base}/${key}`, key, base),
      status,
      h('div', {}, h('p', {}, 'Then tell your AI:'), row(SAY)),
      h('p', {}, 'Keep your key private. Anyone who has it can change this project as you. ',
        h('button', { class: 'link', onclick: async () => { if (await act('dropKey')) { localStorage.removeItem(slot); paint(); } } }, 'Switch it off'))));
  };
  paint();
  dlg.showModal();
  return paintStatus;
}
