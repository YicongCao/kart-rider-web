export const EARLY_DIAL = `<svg class="race-tacho-dial" viewBox="0 0 230 160" aria-hidden="true">
  <defs>
    <linearGradient id="early-steel" x2="0" y2="1">
      <stop stop-color="#fcfbff"/><stop offset=".23" stop-color="#e0e5f5"/>
      <stop offset=".48" stop-color="#8596ad"/><stop offset=".53" stop-color="#7389a6"/>
      <stop offset=".88" stop-color="#cfdae7"/><stop offset="1" stop-color="white"/>
    </linearGradient>
    <linearGradient id="early-window" x2="0" y2="1">
      <stop stop-color="#151e28"/><stop offset=".08" stop-color="#5c7389"/>
      <stop offset=".45" stop-color="#415369"/><stop offset=".49" stop-color="#2e4157"/>
      <stop offset="1" stop-color="#1b2c41"/>
    </linearGradient>
    <radialGradient id="early-blue" gradientUnits="userSpaceOnUse" cx="80" cy="80" r="73">
      <stop offset=".78" stop-color="#12173e"/><stop offset=".83" stop-color="#182f78"/>
      <stop offset=".9" stop-color="#496acb"/><stop offset=".94" stop-color="#98b3ff"/>
      <stop offset=".965" stop-color="#ceddff"/><stop offset="1" stop-color="#3f487f"/>
    </radialGradient>
    <radialGradient id="early-red" gradientUnits="userSpaceOnUse" cx="80" cy="80" r="73">
      <stop offset=".8" stop-color="#510012"/><stop offset=".9" stop-color="#ef250e"/>
      <stop offset=".955" stop-color="#ffb1a3"/><stop offset="1" stop-color="#9d033d"/>
    </radialGradient>
    <linearGradient id="early-tint" x2="0" y2="1">
      <stop stop-color="#8a70ed" stop-opacity=".17"/><stop offset=".4" stop-color="#789cff" stop-opacity="0"/>
      <stop offset="1" stop-color="#f7ffff" stop-opacity=".99"/>
    </linearGradient>
    <radialGradient id="early-face" cx=".44" cy=".53" r=".56">
      <stop stop-color="#40576e"/><stop offset=".78" stop-color="#31455a"/>
      <stop offset=".94" stop-color="#243748"/><stop offset="1" stop-color="#060f1e"/>
    </radialGradient>
    <radialGradient id="early-pivot" cx=".35" cy=".2" r=".78">
      <stop stop-color="#fff7dd"/><stop offset=".28" stop-color="#ff9880"/>
      <stop offset=".5" stop-color="#f34a2a"/><stop offset=".6" stop-color="#9c1204"/>
      <stop offset="1" stop-color="#240000"/>
    </radialGradient>
    <linearGradient id="early-hand" x2="0" y2="1">
      <stop stop-color="#fff6ce"/><stop offset=".45" stop-color="#ffbc79"/>
      <stop offset=".8" stop-color="#f23a17"/><stop offset="1" stop-color="#9e1a0d"/>
    </linearGradient>
    <path id="early-rim" d="M80 158A78 78 0 1 1 158 80H134A54 54 0 1 0 80 134Z"/>
    <path id="early-band" d="M78 152A72 72 0 1 1 152 78H140A60 60 0 1 0 78 140Z"/>
    <path id="early-pointer" d="M79 10Q80 6 81 10L87 74H73Z"/>
  </defs>
  <path d="M80 84H226V130H80Z" fill="url(#early-window)" stroke="#06080e" stroke-width="2.3"/>
  <path d="M130 86H224V128" fill="none" stroke="#acbacc" stroke-width="1.7"/>
  <circle cx="80" cy="80" r="53" fill="url(#early-face)" stroke="#050710" stroke-width="2"/>
  <use href="#early-rim" fill="url(#early-steel)" stroke="#0a0911" stroke-width="2.2"/>
  <use href="#early-band" fill="url(#early-blue)"/>
  <use href="#early-band" fill="url(#early-tint)"/>
  <path d="M131 29A72 72 0 0 1 152 78H140A60 60 0 0 0 122.4 37.6Z" fill="url(#early-red)"/>
  <use href="#early-band" fill="none" stroke="#0c1235" stroke-width="1.3"/>
  <path d="M80 18V5M35 35L28 28M18 80H5M35 125L30 130M125 35L132 28" stroke="white" stroke-width="3.1"/>
  <path d="M80 136A56 56 0 1 1 136 80" fill="none" stroke="white" stroke-width="2.7"/>
  <g fill="#bac9dd" font-family="Arial,sans-serif" font-size="9" font-weight="400" text-anchor="middle">
    <text x="80" y="124">0</text><text x="51" y="112">60</text>
    <text x="43" y="83">120</text><text x="53" y="59">180</text>
    <text x="80" y="45">240</text><text x="108" y="59">300</text>
  </g>
  <circle cx="80" cy="80" r="23" fill="#090910" stroke="#1e2834"/>
  <path d="M58 80A22 22 0 0 1 102 80Z" fill="url(#early-steel)"/>
  <circle cx="80" cy="81" r="15" fill="#000"/>
  <g class="race-tacho-needle" data-tacho-needle transform="rotate(-180 80 80)">
    <use href="#early-pointer" transform="translate(2 2)" fill="#080505" stroke="#050505" stroke-width="3" opacity=".65"/>
    <use href="#early-pointer" fill="url(#early-hand)" stroke="#110906" stroke-width="2" stroke-linejoin="round"/>
    <path d="M80 10L86 72L81 70Z" fill="#782614" opacity=".7"/>
    <path d="M80 14L76 67" stroke="#fff0d9" stroke-width="1.3"/>
  </g>
  <circle cx="80" cy="80" r="12" fill="url(#early-pivot)" stroke="#050204" stroke-width="2.6"/>
  <circle class="race-tacho-impact-ring" cx="80" cy="80" r="52" fill="none" stroke="#ff3838" stroke-width="4"/>
</svg>`;
