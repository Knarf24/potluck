// The pictures around the camp. Each person's colour picks their animal. Files are in /art.
const ANIMALS = { tomato: 'fox', blue: 'owl', mustard: 'frog', green: 'raccoon', plum: 'rabbit', teal: 'hedgehog' };

const img = (name, cls) => `<img class="${cls}" src="/art/${name}.webp" alt="" draggable="false">`;

export const camper = (color) => img(ANIMALS[color] || 'fox', 'camper');
export const stump = img('stump', 'stump');
// Two copies of the flame move at different speeds. The second one burns in front of the logs.
export const fire = `<div class="fire">${img('pit', 'pit')}<div class="blaze">${img('flame', 'f1')}${img('flame', 'f2')}</div></div>`;

// Turn one of the pictures above into an element.
export function draw(html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  return t.content.firstElementChild;
}

// Fill in pictures that a page asks for in its HTML.
for (const el of document.querySelectorAll('[data-draw]')) {
  const what = el.dataset.draw;
  el.prepend(draw(what === 'fire' ? fire : what === 'stump' ? stump : camper(what)));
}
