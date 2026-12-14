const scaleMarks = [
  ["0", 80, 120], ["60", 55, 108], ["120", 45, 80],
  ["180", 54, 56], ["240", 80, 42], ["300", 107, 56],
] as const;

const engraving = scaleMarks.map(([value, center, height]) =>
  `<g transform="translate(${center - (value.length * 5 - 1) / 2} ${height - 3.5})">${
    Array.from(value, (digit, index) => `<use href="#early-num-${digit}" x="${index * 5}"/>`).join("")
  }</g>`,
).join("");

export const EARLY_DIAL = `<svg class="race-tacho-dial" viewBox="0 0 230 160" aria-hidden="true">
  <defs>
    <linearGradient id="early-steel" x2="0" y2="1">
      <stop stop-color="#fff"/><stop offset=".4" stop-color="#f4f8ff"/>
      <stop offset=".57" stop-color="#b6c7da"/><stop offset=".83" stop-color="#dfe9ee"/>
      <stop offset="1" stop-color="#afb6bb"/>
    </linearGradient>
    <linearGradient id="early-window" x2="0" y2="1">
      <stop stop-color="#17212e"/><stop offset=".1" stop-color="#e1e6e9" stop-opacity=".68"/>
      <stop offset=".55" stop-color="#a8b6c5" stop-opacity=".18"/><stop offset=".56" stop-color="#091520" stop-opacity=".5"/>
      <stop offset="1" stop-color="#101b28" stop-opacity=".62"/>
    </linearGradient>
    <linearGradient id="early-blue" x2="0" y2="1">
      <stop stop-color="#5258bb"/><stop offset=".26" stop-color="#546dcf"/>
      <stop offset=".48" stop-color="#466ec7"/><stop offset=".61" stop-color="#5797da"/>
      <stop offset=".84" stop-color="#b4d0ee"/><stop offset="1" stop-color="#f2f6f8"/>
    </linearGradient>
    <linearGradient id="early-red" x2="0" y2="1">
      <stop stop-color="#ff631f"/><stop offset=".38" stop-color="#f83809"/>
      <stop offset=".65" stop-color="#c21e30"/><stop offset=".9" stop-color="#81325b"/>
      <stop offset="1" stop-color="#3b153b"/>
    </linearGradient>
    <linearGradient id="early-reflection" gradientUnits="userSpaceOnUse" x2="0" y2="147">
      <stop stop-color="#fff" stop-opacity=".78"/><stop offset=".21" stop-color="#eceeff" stop-opacity=".41"/>
      <stop offset=".54" stop-color="#e7efff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".2"/>
    </linearGradient>
    <radialGradient id="early-edge" gradientUnits="userSpaceOnUse" cx="80" cy="80" r="72">
      <stop offset=".775" stop-color="#090d24" stop-opacity=".83"/>
      <stop offset=".85" stop-color="#101029" stop-opacity="0"/>
      <stop offset=".955" stop-color="#17112c" stop-opacity=".04"/>
      <stop offset="1" stop-color="#080818" stop-opacity=".63"/>
    </radialGradient>
    <radialGradient id="early-face" cx=".45" cy=".63" r=".65">
      <stop stop-color="#394254" stop-opacity=".23"/><stop offset=".69" stop-color="#151e2d" stop-opacity=".39"/>
      <stop offset="1" stop-color="#0a1224" stop-opacity=".86"/>
    </radialGradient>
    <linearGradient id="early-hub" x2="0" y2="1">
      <stop stop-color="#d7d9d8"/><stop offset=".48" stop-color="#5e6063"/>
      <stop offset=".51" stop-color="#090704"/><stop offset="1" stop-color="#020205"/>
    </linearGradient>
    <linearGradient id="early-pivot" x2="0" y2="1">
      <stop stop-color="#fff9ed"/><stop offset=".27" stop-color="#ffaa99"/>
      <stop offset=".49" stop-color="#f3786b"/><stop offset=".52" stop-color="#be2314"/>
      <stop offset=".8" stop-color="#9f1606"/><stop offset="1" stop-color="#390200"/>
    </linearGradient>
    <radialGradient id="early-bevel" cx=".46" cy=".42" r=".53">
      <stop offset=".54" stop-color="#4e0000" stop-opacity="0"/>
      <stop offset=".83" stop-color="#4e0000" stop-opacity=".14"/>
      <stop offset="1" stop-color="#120000" stop-opacity=".92"/>
    </radialGradient>
    <linearGradient id="early-hand" x2="0" y2="1">
      <stop stop-color="#fff6ce"/><stop offset=".45" stop-color="#ffa17b"/>
      <stop offset=".8" stop-color="#eb493b"/><stop offset="1" stop-color="#8c0d09"/>
    </linearGradient>
    <path id="early-rim" d="M80 158A78 78 0 1 1 158 80H132A52 52 0 1 0 80 132Z"/>
    <path id="early-band" d="M77 152A72 72 0 1 1 152 77H136A56 56 0 1 0 77 136Z"/>
    <path id="early-pointer" d="M78.6 10Q80 6 81.4 10L87.4 75H72.6Z"/>
    <path id="early-num-0" d="M2 0C-.6 0-.6 7 2 7S4.6 0 2 0Z"/>
    <path id="early-num-1" d="M.6 1.6 2 0V7"/>
    <path id="early-num-2" d="M.2 1.8C.2-.8 4-.6 3.7 1.9Q3.7 3.2 1 5.4L.1 7H4"/>
    <path id="early-num-3" d="M.2 1.2C1-1 5 0 3.2 2.7L1.5 3.4C5 3 4.2 8.7 0 6.3"/>
    <path id="early-num-4" d="M3 7V0L0 4.8H4"/>
    <path id="early-num-6" d="M3.5.7C1-1.6-.4 2.1.2 5.1C1 8.9 5.1 6.4 3.5 3.9Q2 2 .2 4.3"/>
    <path id="early-num-8" d="M2 3.2C-.5 3.2 0 0 2 0S4.5 3.2 2 3.2C-.6 3.2-.6 7 2 7S4.6 3.2 2 3.2Z"/>
  </defs>
  <circle cx="80" cy="80" r="52" fill="url(#early-face)"/>
  <path d="M132 84H227V130H95Q130 119 132 84Z" fill="url(#early-window)" stroke="#070b12" stroke-width="1.7"/>
  <use href="#early-rim" fill="url(#early-steel)" stroke="#0a0911" stroke-width="1.8"/>
  <use href="#early-band" fill="url(#early-blue)"/>
  <path d="M131 29A72 72 0 0 1 152 77H136A56 56 0 0 0 119.6 40.4Z" fill="url(#early-red)"/>
  <path d="M77 152A72 72 0 1 1 152 77H143A63 63 0 1 0 77 143Z" fill="url(#early-reflection)"/>
  <use href="#early-band" fill="url(#early-edge)" stroke="#191732" stroke-width=".7"/>
  <path d="M80 136A56 56 0 1 1 136 80" fill="none" stroke="white" stroke-width="1.4" opacity=".62"/>
  <path d="M80 20V6M20 80H7" stroke="#fff" stroke-width="3.4" opacity=".93"/>
  <path d="M36 36 32 32M36 124 32 128M124 36 128 32" stroke="#eff7ff" stroke-width="2.6" opacity=".58"/>
  <g fill="none" stroke="#d0dfec" stroke-width=".95" stroke-linejoin="round" opacity=".84">
    ${engraving}
  </g>
  <circle cx="80" cy="80" r="22" fill="url(#early-hub)" stroke="#050509" stroke-width="1.6"/>
  <circle cx="80" cy="80" r="21.5" fill="url(#early-bevel)" opacity=".46"/>
  <g class="race-tacho-needle" data-tacho-needle transform="rotate(-180 80 80)">
    <use href="#early-pointer" transform="translate(2 2)" fill="#080505" stroke="#050505" stroke-width="3" opacity=".65"/>
    <use href="#early-pointer" fill="url(#early-hand)" stroke="#110906" stroke-width="2" stroke-linejoin="round"/>
    <path d="M80 10L86.7 72H82Z" fill="#611008" opacity=".76"/>
    <path d="M80 11L77 56" stroke="#fff0d9" stroke-width="1"/>
  </g>
  <circle cx="80" cy="80" r="11.8" fill="url(#early-pivot)" stroke="#050204" stroke-width="2.5"/>
  <circle cx="80" cy="80" r="11.7" fill="url(#early-bevel)"/>
  <circle class="race-tacho-impact-ring" cx="80" cy="80" r="52" fill="none" stroke="#ff3838" stroke-width="4"/>
</svg>`;
