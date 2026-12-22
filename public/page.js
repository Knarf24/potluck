// The frame around a published project. The project itself runs cut off from this page.
import { $, h, toast } from './ui.js';

const slug = location.pathname.split('/')[2];
const stop = (...kids) => { $('site').hidden = true; $('stop').hidden = false; $('stop').replaceChildren(h('div', { class: 'card sheet' }, ...kids)); };

function show(v) {
  $('stop').hidden = true;
  $('site').hidden = false;
  $('site').src = `/p/${slug}/${v}/index.html`;
  $('site').focus(); // games get the keyboard right away
}

try {
  const r = await fetch(`/api/page/${slug}`);
  const d = await r.json();
  if (!r.ok) throw Object.assign(new Error(d.error), { told: true });
  document.title = d.name;
  $('site').title = d.name;
  if (d.warn) {
    stop(h('h2', {}, 'People have reported this page'), h('p', {}, 'It may try to trick you. Don’t type passwords, card numbers or anything private.'),
      h('button', { class: 'btn', onclick: () => show(d.v) }, 'Show it anyway'));
  } else show(d.v);
} catch (e) {
  $('report').hidden = true;
  stop(h('h2', {}, 'Nothing to see here'), h('p', {}, e.told ? e.message : 'The page did not load. Check your connection and try again.'), h('a', { href: '/' }, 'Go to Potluck'));
}

$('report').onclick = () => {
  const dlg = $('dlg');
  dlg.replaceChildren(h('div', { class: 'dbody' },
    h('h2', {}, 'Report this page?'),
    h('p', {}, 'Report it if it asks for passwords or money, pretends to be someone else, or is harmful. After several reports visitors see a warning, and after many it is taken down.'),
    h('div', { class: 'pick' },
      h('button', { class: 'btn main', onclick: async () => {
        const ok = await fetch('/api/report', { method: 'POST', body: JSON.stringify({ slug }) }).then((r) => r.ok, () => false);
        dlg.close();
        toast(ok ? 'Reported. Thank you.' : 'That did not send. Try again later.');
      } }, 'Report'),
      h('button', { class: 'btn', onclick: () => dlg.close() }, 'Cancel'))));
  dlg.showModal();
};
