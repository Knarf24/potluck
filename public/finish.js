// The end of a project: who did what, a video, and the post on Devpost.
import { h, copy } from './ui.js';
import { camper, draw } from './art.js';

const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const out = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
const head = (dlg, title) => h('div', { class: 'dhead' }, h('h2', {}, title), h('button', { class: 'btn small', onclick: () => dlg.close() }, 'Close'));
const work = ({ tasks, changes }) => [tasks && some(tasks, 'finished task'), changes && some(changes, 'file change')].filter(Boolean).join(' and ') || 'nothing yet';

export function openCredits(dlg, { me, act, getState }) {
  let editing = false;
  const paint = () => {
    const { credits: c, members } = getState();
    dlg.replaceChildren(h('div', { class: 'dbody' }, head(dlg, 'Team credits'),
      h('ul', { class: 'team' }, c.people.map((p) => {
        const m = members.find((x) => x.id === p.id), mine = p.id === me;
        const own = p.own.tasks + p.own.changes, ai = p.ai.tasks + p.ai.changes;
        // Each AI on its own. Work from before Potluck kept them apart is left over at the end.
        const each = Object.entries(p.by || {}).filter(([, w]) => w.tasks + w.changes);
        const rest = { tasks: p.ai.tasks, changes: p.ai.changes };
        for (const [, w] of each) { rest.tasks -= w.tasks; rest.changes -= w.changes; }
        const left = Math.max(0, rest.tasks) + Math.max(0, rest.changes);
        const byAi = [...each.map(([t, w]) => [t === 'AI' ? 'an AI' : t, w]), ...(left ? [[each.length ? 'an AI, earlier' : m.ai?.tools[0] && m.ai.tools.length === 1 && m.ai.tools[0] !== 'AI' ? m.ai.tools[0] : 'an AI', { tasks: Math.max(0, rest.tasks), changes: Math.max(0, rest.changes) }]] : [])];
        const box = editing && mine && h('textarea', { class: 'field', rows: 3, maxlength: 300, 'aria-label': 'Your part in the project' });
        if (box) box.value = p.part;
        return h('li', { 'data-c': m.color }, draw(camper(m.avatar)), h('div', {},
          h('div', { class: 'dhead' }, h('h3', {}, mine ? `${m.name} (you)` : m.name), h('b', { class: 'share' }, `${p.share}%`)),
          h('div', { class: 'meter', 'aria-hidden': 'true' }, h('i', { class: 'own', style: `width:${c.total ? (100 * own) / c.total : 0}%` }), h('i', { class: 'ai', style: `width:${c.total ? (100 * ai) / c.total : 0}%` })),
          h('p', { class: 'hint' }, h('span', {}, h('i', { class: 'dot own' }), `By hand: ${work(p.own)}. `), byAi.map(([t, w]) => h('span', {}, h('i', { class: 'dot ai' }), `With ${t}: ${work(w)}. `))),
          box ? [box, h('div', { class: 'pick' },
            h('button', { class: 'btn small main', onclick: async () => { if (await act('setPart', { part: box.value })) { editing = false; paint(); } } }, 'Save'),
            h('button', { class: 'btn small', onclick: () => { editing = false; paint(); } }, 'Cancel'))]
            : h('p', {}, p.part || 'Nothing counted yet.', ' ', mine && h('button', { class: 'link', onclick: () => { editing = true; paint(); dlg.querySelector('textarea').focus(); } }, p.written ? 'Edit' : 'Write your own'))));
      })),
      h('p', { class: 'hint' }, 'The percentage counts finished tasks and file changes. Saving the same file again within 10 minutes counts once. It can’t see talking, planning or design, so write those in your part.'),
      c.partial && h('p', { class: 'hint' }, 'This room is older than team credits, so some early work is missing.')));
  };
  paint();
  dlg.showModal();
}

const KINDS = { html: 'html', css: 'css', js: 'javascript', mjs: 'javascript', py: 'python', ts: 'typescript', json: 'json', svg: 'svg' };

// Text for Devpost's own boxes. It fills in what the room knows and leaves the rest open.
export function devpostText(s, link) {
  const name = (id) => s.members.find((m) => m.id === id)?.name;
  const done = s.tasks.filter((t) => t.status === 'done').map((t) => `- ${t.title}`);
  const next = s.tasks.filter((t) => t.status !== 'done').map((t) => `- ${t.title}`);
  const ais = s.members.filter((m) => m.ai?.tools.length).map((m) => `${m.name} worked with ${m.ai.tools.map((t) => (t === 'AI' ? 'an AI' : t)).join(', ').replace(/, ([^,]*)$/, ' and $1')}.`);
  const parts = s.credits.people.filter((p) => p.part).map((p) => `- ${name(p.id)}: ${p.part}`);
  const part = (title, ...lines) => `## ${title}\n\n${lines.filter(Boolean).join('\n\n')}`;
  const built = [...new Set([...Object.keys(s.files).map((p) => KINDS[p.split('.').at(-1).toLowerCase()]), ...s.members.flatMap((m) => m.ai?.tools || []).filter((t) => t !== 'AI').map((t) => t.toLowerCase())].filter(Boolean))].slice(0, 25);
  return {
    story: [
      part('Inspiration', '[Why did you make this?]'),
      part('What it does', s.goal || '[What can people do with it?]'),
      part('How we built it', done.join('\n'), `We built it together in Potluck, a shared room for people and their AI tools. ${ais.join(' ')}`.trim()),
      part('Challenges we ran into', '[What was hard, and how did you solve it?]'),
      part('Accomplishments that we’re proud of', '[What went well?]'),
      part('What we learned', '[What do you know now that you didn’t before?]'),
      part('What’s next', next.join('\n') || '[What would you add?]'),
      parts.length ? part('Who did what', parts.join('\n')) : '',
    ].filter(Boolean).join('\n\n'),
    built: built.join(', '),
    links: [link, s.github && `https://github.com/${s.github.repo}`].filter(Boolean),
  };
}

export function openFinish(dlg, ctx) {
  const { act, getState, publicLink, open } = ctx;
  const row = (label, text) => h('div', {}, h('p', {}, h('b', {}, label)), h('div', { class: 'copy' }, h('code', {}, text), h('button', { class: 'btn small', onclick: () => copy(text) }, 'Copy')));

  const paint = () => {
    const s = getState(), link = publicLink(), text = devpostText(s, link);
    const step = (title, done, ...kids) => h('section', { class: 'step' }, h('h3', {}, title, done && h('span', { class: 'did-it' }, 'Done')), kids);
    // One box to paste a finished link into. It shows the link once it is saved.
    const saved = (which, label, hint) => {
      if (s.links[which]) {
        return h('p', {}, out(s.links[which], s.links[which].replace(/^https:\/\/(www\.)?/, '').slice(0, 60)), ' ',
          h('button', { class: 'link', onclick: async () => { if (await act('setLink', { which, url: '' })) paint(); } }, 'Remove'));
      }
      const input = h('input', { class: 'field', required: true, maxlength: 500, inputmode: 'url', placeholder: hint });
      return h('form', { onsubmit: async (e) => { e.preventDefault(); if (await act('setLink', { which, url: input.value })) paint(); } },
        h('label', {}, label, h('span', { class: 'copy' }, input, h('button', { class: 'btn small main' }, 'Add'))));
    };
    const show = h('input', { type: 'checkbox', onchange: async (e) => { await act('setShowTeam', { on: e.target.checked }); paint(); } });
    show.checked = s.showTeam;

    dlg.replaceChildren(h('div', { class: 'dbody' }, head(dlg, 'Finish your project'),
      step('Say who did what', s.credits.people.every((p) => p.written),
        h('p', {}, 'Each person can write their own part.'),
        h('div', {}, h('button', { class: 'btn small', onclick: () => open('credits') }, 'Open team credits')),
        h('label', { class: 'tick' }, show, h('span', {}, 'Show everyone’s name, part and percentage on the public page'))),
      step('Put it online', Boolean(link),
        h('p', {}, link ? out(link, link.replace('https://', '')) : 'Judges need a link they can open.'),
        h('div', { class: 'pick' },
          h('button', { class: 'btn small', onclick: () => open('publish') }, link ? 'Public page' : 'Publish'),
          h('button', { class: 'btn small', onclick: () => open('github') }, s.github ? 'Update GitHub' : 'Send to GitHub'))),
      step('Make a video', Boolean(s.links.video),
        h('p', {}, 'Record your screen while you use the project and say what it does. Then put it on ', out('https://www.youtube.com/upload', 'YouTube'), ' and make it public. For an AI voice or AI scenes, try ', out('https://elevenlabs.io/video', 'ElevenLabs'), ' first. It needs its own account, and some features cost money.'),
        saved('video', 'Paste the video link', 'https://youtu.be/…')),
      step('Post it on Devpost', Boolean(s.links.devpost),
        h('p', {}, 'Open your hackathon’s page on ', out('https://devpost.com/', 'Devpost'), ', join it and create a project. Devpost can’t be filled in from here, so copy these into its boxes and finish the parts in [brackets].'),
        row('Project name', s.name),
        s.goal && row('Tagline', s.goal),
        row('Project story', text.story),
        text.built && row('Built with', text.built),
        text.links.map((l, i) => row(i || !link ? 'Try it out, code' : 'Try it out', l)),
        s.links.video && row('Video demo link', s.links.video),
        saved('devpost', 'Paste your Devpost link', 'https://devpost.com/software/…')),
      step('Celebrate', false,
        h('p', {}, 'Look back at what you built, and open a reward card for each person.'),
        h('div', {}, h('button', { class: 'btn small main', onclick: () => open('recap') }, 'Open the reward cards'))),
      h('p', { class: 'hint' }, 'The video and Devpost links also show at the bottom of your public page.')));
  };
  paint();
  dlg.showModal();
}
