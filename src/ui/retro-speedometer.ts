const TACHO_MAX_KMH = 360;
const TACHO_MIN_ANGLE = -180;
const TACHO_SWEEP_DEG = 270;

export function speedometerAngle(kilometersPerHour: number) {
  const clamped = Math.max(0, Math.min(TACHO_MAX_KMH, kilometersPerHour));
  return TACHO_MIN_ANGLE + (clamped / TACHO_MAX_KMH) * TACHO_SWEEP_DEG;
}

function buildDialTicks() {
  const ticks: string[] = [];
  for (let kmh = 0; kmh <= TACHO_MAX_KMH; kmh += 15) {
    const major = kmh % 60 === 0;
    const medium = !major && kmh % 30 === 0;
    const angle = speedometerAngle(kmh);
    const radians = (angle * Math.PI) / 180;
    const outer = 58;
    const inner = major ? 50 : medium ? 52.5 : 54.5;
    const x1 = (80 + Math.sin(radians) * inner).toFixed(1);
    const y1 = (80 - Math.cos(radians) * inner).toFixed(1);
    const x2 = (80 + Math.sin(radians) * outer).toFixed(1);
    const y2 = (80 - Math.cos(radians) * outer).toFixed(1);
    const cls = kmh >= 300 ? "tacho-tick is-red" : major ? "tacho-tick is-major" : "tacho-tick";
    ticks.push(`<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" />`);
  }
  return ticks.join("");
}

const DIAL_TICKS_SVG = buildDialTicks();

export const RETRO_DIAL = `<svg class="race-tacho-dial" viewBox="0 0 160 160" aria-hidden="true">
            <defs>
              <radialGradient id="tacho-face-grad" cx="48%" cy="42%" r="58%">
                <stop offset="0%" stop-color="#3f4b5a" stop-opacity="0.92"/>
                <stop offset="68%" stop-color="#1d2532" stop-opacity="0.94"/>
                <stop offset="100%" stop-color="#0d131c" stop-opacity="0.97"/>
              </radialGradient>
              <linearGradient id="tacho-rim-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#f7fbff"/>
                <stop offset="45%" stop-color="#b4c3d4"/>
                <stop offset="100%" stop-color="#607185"/>
              </linearGradient>
              <linearGradient id="tacho-arc-cool" x1="50%" y1="100%" x2="0%" y2="0%">
                <stop offset="0%" stop-color="#eef5fc"/>
                <stop offset="100%" stop-color="#6aa6f7"/>
              </linearGradient>
              <linearGradient id="tacho-arc-mid" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#5d9af5"/>
                <stop offset="100%" stop-color="#3f62df"/>
              </linearGradient>
              <linearGradient id="tacho-arc-red" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#ff7436"/>
                <stop offset="100%" stop-color="#dc1d26"/>
              </linearGradient>
              <radialGradient id="tacho-hub-grad" cx="38%" cy="34%" r="65%">
                <stop offset="0%" stop-color="#ff9988"/>
                <stop offset="52%" stop-color="#d82018"/>
                <stop offset="100%" stop-color="#680908"/>
              </radialGradient>
            </defs>
            <circle cx="80" cy="80" r="76" fill="#0d1520" stroke="url(#tacho-rim-grad)" stroke-width="4.5"/>
            <circle cx="80" cy="80" r="70" fill="url(#tacho-face-grad)"/>
            <path d="M 80 144 A 64 64 0 0 1 16 80" fill="none" stroke="url(#tacho-arc-cool)" stroke-width="10" stroke-linecap="butt"/>
            <path d="M 16 80 A 64 64 0 0 1 80 16" fill="none" stroke="url(#tacho-arc-mid)" stroke-width="10" stroke-linecap="butt"/>
            <path d="M 80 16 A 64 64 0 0 1 125.25 34.75" fill="none" stroke="#5372e6" stroke-width="10" stroke-linecap="butt"/>
            <path d="M 125.25 34.75 A 64 64 0 0 1 144 80" fill="none" stroke="url(#tacho-arc-red)" stroke-width="10" stroke-linecap="butt"/>
            <circle cx="80" cy="80" r="59" fill="none" stroke="#0c121b" stroke-width="2"/>
            <g class="tacho-ticks">${DIAL_TICKS_SVG}</g>
            <g class="tacho-scale-labels" fill="#e6eff7" font-size="11" font-weight="700" text-anchor="middle" dominant-baseline="central">
              <text x="80" y="121">0</text>
              <text x="51" y="109">60</text>
              <text x="41" y="80">120</text>
              <text x="52" y="52">180</text>
              <text x="80" y="40">240</text>
              <text x="108" y="52">300</text>
            </g>
            <g class="race-tacho-needle" data-tacho-needle transform="rotate(-180 80 80)">
              <polygon points="80,14 84.5,82 80,93 75.5,82" fill="#f7fbff" stroke="#101824" stroke-width="2" stroke-linejoin="round"/>
              <line x1="80" y1="20" x2="80" y2="78" stroke="#ff5c38" stroke-width="1.4" stroke-linecap="round"/>
            </g>
            <circle cx="80" cy="80" r="14" fill="#131922" stroke="#8596aa" stroke-width="2"/>
            <circle cx="80" cy="80" r="8.5" fill="url(#tacho-hub-grad)"/>
            <circle class="race-tacho-impact-ring" cx="80" cy="80" r="73" fill="none" stroke="#ff3838" stroke-width="6"/>
          </svg>`;
