// The drawings: campers, the fire and the bits of camp around them. Each person's colour picks their animal.
const HEADS = {
  // fox
  tomato: '<path d="M22 46L14 4l34 20zM98 46l8-42-34 20z" fill="#e8792f"/><path d="M26 34l-6-20 17 11zM94 34l6-20-17 11z" fill="#3a1c1a"/><path d="M60 16c30 0 44 22 40 42-3 18-22 32-40 32S23 76 20 58c-4-20 10-42 40-42z" fill="#f08a3c"/><path d="M20 58c10-2 26 2 40 26 14-24 30-28 40-26-3 18-22 32-40 32S23 76 20 58z" fill="#fff3e4"/><circle cx="42" cy="52" r="5"/><circle cx="78" cy="52" r="5"/><path d="M53 74h14l-7 9z"/>',
  // owl
  blue: '<path d="M20 12l24 14h32l24-14-6 42H26z" fill="#6b4d8f"/><ellipse cx="60" cy="54" rx="42" ry="38" fill="#7d5ca6"/><circle cx="42" cy="50" r="19" fill="#f6e7ff"/><circle cx="78" cy="50" r="19" fill="#f6e7ff"/><circle cx="44" cy="51" r="8"/><circle cx="76" cy="51" r="8"/><circle cx="47" cy="48" r="2.5" fill="#fff"/><circle cx="79" cy="48" r="2.5" fill="#fff"/><path d="M53 64h14l-7 13z" fill="#ffb33c"/>',
  // frog
  mustard: '<circle cx="34" cy="24" r="17" fill="#5fae4e"/><circle cx="86" cy="24" r="17" fill="#5fae4e"/><ellipse cx="60" cy="58" rx="46" ry="34" fill="#76c65f"/><circle cx="34" cy="23" r="10" fill="#fff"/><circle cx="86" cy="23" r="10" fill="#fff"/><circle cx="36" cy="24" r="5"/><circle cx="84" cy="24" r="5"/><path d="M32 64q28 22 56 0" stroke="#1d3a1b" stroke-width="4" fill="none" stroke-linecap="round"/><circle cx="27" cy="62" r="6" fill="#f29c8f"/><circle cx="93" cy="62" r="6" fill="#f29c8f"/>',
  // raccoon
  green: '<circle cx="30" cy="24" r="15" fill="#6f7789"/><circle cx="90" cy="24" r="15" fill="#6f7789"/><circle cx="30" cy="25" r="8" fill="#2b2f3d"/><circle cx="90" cy="25" r="8" fill="#2b2f3d"/><ellipse cx="60" cy="56" rx="44" ry="35" fill="#98a1b3"/><path d="M17 52c12-14 30-14 43 0 13-14 31-14 43 0-4 20-28 24-43 8-15 16-39 12-43-8z" fill="#2b2f3d"/><circle cx="41" cy="54" r="7" fill="#fff"/><circle cx="79" cy="54" r="7" fill="#fff"/><circle cx="42" cy="55" r="4"/><circle cx="78" cy="55" r="4"/><ellipse cx="60" cy="75" rx="17" ry="13" fill="#f3f5f9"/><ellipse cx="60" cy="69" rx="6" ry="4.5"/><path d="M52 78q8 6 16 0" stroke="#2b2f3d" stroke-width="3" fill="none" stroke-linecap="round"/>',
  // rabbit
  plum: '<path d="M36 40C18 10 24-14 34-14s18 22 20 48zM84 40c18-30 12-54 2-54S68 8 66 34z" fill="#f3e9e4"/><path d="M38 30C28 10 30-4 34-4s10 16 12 34zM82 30c10-20 8-34 4-34s-10 16-12 34z" fill="#f2a3ad"/><ellipse cx="60" cy="58" rx="40" ry="33" fill="#fbf5f1"/><circle cx="43" cy="54" r="5.5"/><circle cx="77" cy="54" r="5.5"/><path d="M55 65h10l-5 6z" fill="#e0697c"/><path d="M60 71v5m0 0q-6 6-11 1m11-1q6 6 11 1" stroke="#4a3540" stroke-width="3" fill="none" stroke-linecap="round"/><circle cx="32" cy="67" r="6" fill="#f9c3c4"/><circle cx="88" cy="67" r="6" fill="#f9c3c4"/>',
  // hedgehog
  teal: '<path d="M60 4l9 11 13-8 3 14 15-2-3 14 14 4-8 12 11 9-12 7 5 14-14 1H27L13 79l5-14-12-7 11-9-8-12 14-4-3-14 15 2 3-14 13 8z" fill="#6b4632"/><path d="M60 34c26 0 38 16 36 30-2 16-18 26-36 26S26 80 24 64c-2-14 10-30 36-30z" fill="#f2cfa4"/><circle cx="43" cy="60" r="5.5"/><circle cx="77" cy="60" r="5.5"/><ellipse cx="60" cy="71" rx="7" ry="5.5"/><path d="M50 80q10 7 20 0" stroke="#3b2417" stroke-width="3" fill="none" stroke-linecap="round"/>',
};

export const camper = (color) => `<svg viewBox="0 0 120 170" class="camper" aria-hidden="true"><path d="M8 164c-4-50 18-82 52-82s56 32 52 82z" fill="var(--c)"/><path d="M60 88c-6 26-6 50-3 76M22 118l-9 40M98 118l9 40" stroke="#0003" stroke-width="5" fill="none"/><path d="M10 146h100M13 132h94" stroke="#fff6" stroke-width="5"/><g class="head">${HEADS[color] || HEADS.tomato}</g></svg>`;

export const fire = '<svg viewBox="0 0 260 260" class="fire" aria-hidden="true"><g class="blaze"><path class="f1" d="M130 28c14 44 66 66 60 122-4 38-30 60-60 60s-58-20-60-58c-2-34 24-44 28-74 14 10 20 22 20 36 14-22 20-50 12-86z" fill="#ff5a2a"/><path class="f2" d="M132 84c8 32 38 44 36 80-2 28-18 44-38 44s-38-16-38-40c0-22 14-28 18-46 10 6 12 14 12 22 10-16 12-36 10-60z" fill="#ffa928"/><path class="f3" d="M130 138c4 18 20 24 18 44-2 16-10 24-20 24s-20-8-20-22c0-12 8-16 10-26 6 4 6 8 6 12 6-8 8-20 6-32z" fill="#fff0a6"/></g><path d="M40 226l170-32 6 18L46 246z" fill="#7a4526"/><path d="M220 226L50 194l-6 18 170 34z" fill="#5d3219"/><circle cx="43" cy="236" r="11" fill="#e2ad74"/><circle cx="217" cy="236" r="11" fill="#e2ad74"/></svg>';

export const stump = '<svg viewBox="0 0 160 60" class="stump" aria-hidden="true"><path d="M16 14h128v36H16z" fill="#7a4526"/><circle cx="18" cy="32" r="18" fill="#e2ad74"/><circle cx="18" cy="32" r="9" fill="none" stroke="#a8713d" stroke-width="3"/></svg>';

// Turn one of the drawings above into an element.
export function draw(svg) {
  const t = document.createElement('template');
  t.innerHTML = svg;
  return t.content.firstElementChild;
}

// Fill in drawings that a page asks for in its HTML.
for (const el of document.querySelectorAll('[data-draw]')) {
  const what = el.dataset.draw;
  el.prepend(draw(what === 'fire' ? fire : what === 'stump' ? stump : camper(what)));
}
