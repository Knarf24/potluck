// Picking an animal, in the room and on the way in. Each animal sits at the fire only once.
import { h, toast } from './ui.js';
import { ANIMALS, camper, draw } from './art.js';

const label = (a) => a[0].toUpperCase() + a.slice(1);

export function openAvatars(dlg, { me, act, getState }) {
  const paint = () => {
    const { members } = getState();
    dlg.replaceChildren(h('div', { class: 'dbody' },
      h('div', { class: 'dhead' }, h('h2', {}, 'Choose your avatar'), h('button', { class: 'btn small', onclick: () => dlg.close() }, 'Close')),
      h('div', { class: 'animals' }, ANIMALS.map((a) => {
        const owner = members.find((m) => m.avatar === a), mine = owner?.id === me;
        return h('button', {
          'aria-pressed': String(mine), disabled: Boolean(owner) && !mine,
          onclick: async () => { if (mine) return dlg.close(); if (await act('setAvatar', { avatar: a })) { dlg.close(); toast(`You are the ${a} now`); } else paint(); },
        }, draw(camper(a)), h('b', {}, label(a)), owner && h('small', {}, mine ? 'You' : owner.name));
      }))));
  };
  paint();
  dlg.showModal();
}

// The same choice as part of a form.
export function avatarChoice(members) {
  const free = ANIMALS.filter((a) => !members.some((m) => m.avatar === a));
  const el = h('fieldset', { class: 'animals' }, h('legend', {}, 'Your avatar'), free.map((a, i) => h('label', {},
    h('input', { type: 'radio', name: 'avatar', value: a, checked: i === 0 }), draw(camper(a)), h('b', {}, label(a)))));
  return { el, value: () => el.querySelector('input:checked')?.value };
}
