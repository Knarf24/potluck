// Sends the project to someone's own GitHub. This happens between their browser and
// GitHub. The access token is never sent to Potluck, and is forgotten when the tab closes.
import { h } from './ui.js';

let token = '';

const base64 = (bytes) => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = no;
  r.readAsDataURL(new Blob([bytes]));
});

async function gh(method, path, body) {
  const r = await fetch(`https://api.github.com${path}`, {
    method, cache: 'no-store', headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}` }, ...(body && { body: JSON.stringify(body) }),
  });
  const d = await r.json().catch(() => ({}));
  if (r.ok) return d;
  const say = r.status === 401 ? 'GitHub did not accept that token. Make a new one and paste all of it.'
    : r.status === 403 || (r.status === 404 && method !== 'GET') ? 'That token isn’t allowed to do this. Make a new one with the link above.'
      : `GitHub said: ${d.message || r.status}`;
  throw Object.assign(new Error(say), { status: r.status, told: true });
}

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

// files: [[path, text or bytes]]. last: { repo, paths } from the previous time, or null.
// Returns { repo, paths, url, same } or null if the person changed their mind.
export async function send({ name, hidden, about, message, files, last, sure }) {
  const { login } = await gh('GET', '/user');
  const missing = (e) => { if (e.status === 404) return null; throw e; };
  let repo = await gh('GET', `/repos/${login}/${name}`).catch(missing);
  const full = repo?.full_name || `${login}/${name}`;
  if (repo && last?.repo !== full && !sure(`${full} already exists. Add the project to it? Files with the same name will be replaced.`)) return null;
  repo ||= await gh('POST', '/user/repos', { name, private: hidden, description: about.replace(/\s+/g, ' ').slice(0, 300), auto_init: true });
  const at = `/repos/${repo.full_name}`, ref = `heads/${repo.default_branch}`;

  // A new repository needs a moment. One that has no files at all needs a first file.
  let head = null;
  for (let i = 0; i < 6 && !head; i++) {
    head = await gh('GET', `${at}/git/ref/${ref}`).catch((e) => { if (e.status === 404 || e.status === 409) return null; throw e; });
    if (!head && i === 3) await gh('PUT', `${at}/contents/README.md`, { message: 'Start the project', content: await base64(`# ${repo.name}\n`) }).catch(() => {});
    if (!head) await wait(700);
  }
  if (!head) throw Object.assign(new Error('GitHub is still setting up the repository. Try again in a minute.'), { told: true });
  const parent = await gh('GET', `${at}/git/commits/${head.object.sha}`);
  const before = await gh('GET', `${at}/git/trees/${parent.tree.sha}?recursive=1`);

  const tree = [];
  for (const [path, content] of files) {
    if (typeof content === 'string') tree.push({ path, mode: '100644', type: 'blob', content });
    else tree.push({ path, mode: '100644', type: 'blob', sha: (await gh('POST', `${at}/git/blobs`, { encoding: 'base64', content: await base64(content) })).sha });
  }
  // Files we sent last time that are gone from the project go from GitHub too. Nothing else is deleted.
  const paths = files.map(([p]) => p);
  if (last?.repo === repo.full_name) {
    for (const p of last.paths) if (!paths.includes(p) && before.tree.some((t) => t.path === p && t.type === 'blob')) tree.push({ path: p, mode: '100644', type: 'blob', sha: null });
  }
  const made = await gh('POST', `${at}/git/trees`, { base_tree: parent.tree.sha, tree });
  const out = { repo: repo.full_name, hidden: repo.private, url: `https://github.com/${repo.full_name}` };
  if (made.sha === parent.tree.sha) return { ...out, same: true };
  const commit = await gh('POST', `${at}/git/commits`, { message, tree: made.sha, parents: [head.object.sha] });
  await gh('PATCH', `${at}/git/refs/${ref}`, { sha: commit.sha }).catch((e) => {
    throw e.status === 422 ? Object.assign(new Error('Someone else changed the repository just now. Send it again.'), { told: true }) : e;
  });
  return out;
}

// getFiles() reads the whole project. done(result) lets the room remember where it went.
export function openGithub(dlg, { state, getFiles, done }) {
  const last = state.github;
  const name = h('input', { class: 'field', required: true, maxlength: 100, pattern: '[A-Za-z0-9._\\-]+', title: 'Letters, numbers, dots, dashes and underscores', value: last?.repo.split('/')[1] || state.name.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'our-project' });
  const hidden = h('input', { type: 'checkbox' });
  const key = h('input', { class: 'field', type: 'password', required: true, autocomplete: 'off', spellcheck: 'false', placeholder: 'ghp_…', value: token || null });
  const note = h('input', { class: 'field', maxlength: 200, required: true, value: last ? 'Update the project' : 'Add the project' });
  const link = h('a', { target: '_blank', rel: 'noopener' }, 'Make a token on GitHub');
  const aim = () => { link.href = `https://github.com/settings/tokens/new?description=Potluck&scopes=${hidden.checked ? 'repo' : 'public_repo'}`; };
  hidden.onchange = aim;
  aim();
  const err = h('p', { class: 'error', role: 'alert', hidden: true });
  const label = last ? 'Update GitHub' : 'Send to GitHub';
  const go = h('button', { class: 'btn main' }, label);
  dlg.replaceChildren(h('form', { class: 'dbody', onsubmit: async (e) => {
    e.preventDefault();
    go.disabled = true; go.textContent = 'Sending'; err.hidden = true;
    try {
      token = key.value.trim();
      const r = await send({ name: name.value.trim(), hidden: hidden.checked, about: state.goal, message: note.value.trim(), files: await getFiles(), last, sure: (q) => confirm(q) });
      if (r) {
        await done(r);
        dlg.replaceChildren(h('div', { class: 'dbody' },
          h('div', { class: 'dhead' }, h('h2', {}, r.same ? 'Nothing new to send' : 'Your project is on GitHub'), h('button', { class: 'btn small', type: 'button', onclick: () => dlg.close() }, 'Close')),
          h('p', {}, h('a', { class: 'btn main', href: r.url, target: '_blank', rel: 'noopener' }, 'Open it on GitHub')),
          h('p', {}, r.same ? 'GitHub already has this version of the project.' : 'This is a copy. When the project changes, press Update GitHub under Files to send the new version.'),
          r.hidden && h('p', {}, 'The repository is private, so only people you add to it on GitHub can open it.')));
        return;
      }
    } catch (x) {
      if (!x.told) console.error(x);
      err.textContent = x.told ? x.message : 'That did not finish. Check your connection and try again.';
      err.hidden = false;
    }
    go.disabled = false; go.textContent = label;
  } },
  h('div', { class: 'dhead' }, h('h2', {}, label), h('button', { class: 'btn small', type: 'button', onclick: () => dlg.close() }, 'Close')),
  last && h('p', {}, 'Last sent to ', h('a', { href: `https://github.com/${last.repo}`, target: '_blank', rel: 'noopener' }, last.repo), '.'),
  h('label', {}, 'Repository name', name),
  h('label', { class: 'tick' }, hidden, h('span', {}, 'If it’s new, make it private')),
  h('label', {}, 'What changed', note),
  h('label', {}, 'Your GitHub token', key),
  h('p', {}, link, '. The right box is already ticked, so scroll down, press Generate token and paste it here. A short expiry is fine.'),
  h('p', {}, 'The token goes from this browser straight to GitHub. Potluck never gets it, and forgets it when you close this tab.'),
  err, go));
  dlg.showModal();
}
