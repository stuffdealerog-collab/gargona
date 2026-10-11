/**
 * Stand-in "footage" for the product mock-ups: four stylized 16:9 frames drawn as SVG and used as
 * data: URIs (CSP allows img-src data:). They play the role of the creator's video, so they are the
 * most saturated pixels on the page (DESIGN.md §2.1) and avoid the lilac family (Claude's colour).
 * Each frame keeps its subject near the centre, so a 9:16 centre crop (the Shorts layout) still reads.
 */

export type ShotId = "talk" | "city" | "hills" | "desk";

const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice">${body}</svg>`;

const VIGNETTE = `<radialGradient id="vg" cx="50%" cy="48%" r="72%"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient>`;

// A creator talking to camera, rim-lit by a warm practical lamp in a teal room.
const PERSON =
  "M92 180C96 156 116 140 142 133L146 121C134 112 130 98 131 84C132 62 145 47 161 47C178 47 191 61 191 83C191 99 186 112 175 121L178 133C204 140 224 156 228 180Z";
const talk = svg(`
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#15474D"/><stop offset=".55" stop-color="#0B2A2F"/><stop offset="1" stop-color="#051113"/></linearGradient>
  <radialGradient id="lamp" cx="20%" cy="30%" r="62%"><stop offset="0" stop-color="#FFC07A"/><stop offset=".28" stop-color="#E07B42" stop-opacity=".62"/><stop offset=".7" stop-color="#7A3A22" stop-opacity=".12"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
  <linearGradient id="win" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3FB7B2" stop-opacity=".55"/><stop offset="1" stop-color="#1D6D70" stop-opacity=".1"/></linearGradient>
  <linearGradient id="rim" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#FFB36E"/><stop offset=".55" stop-color="#E0723F"/><stop offset="1" stop-color="#5BC7C0"/></linearGradient>
  ${VIGNETTE}
</defs>
<rect width="320" height="180" fill="url(#bg)"/>
<rect x="232" y="18" width="70" height="104" rx="2" fill="url(#win)"/>
<path d="M267 18V122M232 70H302" stroke="#0A2528" stroke-width="3" opacity=".8"/>
<rect width="320" height="180" fill="url(#lamp)"/>
<g fill="#FFD29A"><circle cx="58" cy="58" r="5.5" opacity=".95"/><circle cx="34" cy="98" r="9" opacity=".18"/><circle cx="84" cy="30" r="6" opacity=".2"/><circle cx="20" cy="40" r="4" opacity=".25"/></g>
<rect x="0" y="146" width="320" height="34" fill="#071416" opacity=".55"/>
<path d="${PERSON}" fill="url(#rim)" transform="translate(-2.2 -1.2)"/>
<path d="${PERSON}" fill="#071012"/>
<rect width="320" height="180" fill="url(#vg)"/>`);

// A city at dusk: a warm horizon under a deep blue sky, lit windows.
const city = svg(`
<defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0C1B44"/><stop offset=".42" stop-color="#28508C"/><stop offset=".68" stop-color="#E77E52"/><stop offset=".8" stop-color="#FFCB8C"/></linearGradient>
  <radialGradient id="sun" cx="61%" cy="72%" r="30%"><stop offset="0" stop-color="#FFE7B5"/><stop offset=".25" stop-color="#FFB877" stop-opacity=".7"/><stop offset="1" stop-color="#FF8A4F" stop-opacity="0"/></radialGradient>
  <linearGradient id="water" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1A2340"/><stop offset="1" stop-color="#070B16"/></linearGradient>
  ${VIGNETTE}
</defs>
<rect width="320" height="180" fill="url(#sky)"/>
<rect width="320" height="180" fill="url(#sun)"/>
<ellipse cx="196" cy="136" rx="120" ry="16" fill="#FFD9A0" opacity=".35"/>
<path d="M0 140V112H14V102H26V116H38V92H52V104H62V84H78V110H90V100H104V120H118V96H130V108H142V140Z" fill="#33406A"/>
<path d="M146 140V108H160V96H172V114H184V104H198V112H212V100H230V88H242V116H256V96H270V106H284V90H298V112H320V140Z" fill="#33406A"/>
<path d="M0 150V120H18V98H30V86H42V124H58V106H72V70H80V60H88V70H96V118H112V100H126V128H140V112H150V150Z" fill="#0C1426"/>
<path d="M214 150V118H226V96H236V80H246V96H256V124H270V102H286V74H292V64H298V74H304V114H320V150Z" fill="#0C1426"/>
<g fill="#FFC56E" opacity=".9">
  <rect x="74" y="78" width="2" height="2"/><rect x="82" y="86" width="2" height="2"/><rect x="74" y="94" width="2" height="2"/><rect x="88" y="102" width="2" height="2"/>
  <rect x="34" y="104" width="2" height="2"/><rect x="22" y="110" width="2" height="2"/><rect x="116" y="110" width="2" height="2"/>
  <rect x="240" y="90" width="2" height="2"/><rect x="250" y="104" width="2" height="2"/><rect x="290" y="84" width="2" height="2"/><rect x="296" y="96" width="2" height="2"/><rect x="276" y="112" width="2" height="2"/>
</g>
<rect x="0" y="150" width="320" height="30" fill="url(#water)"/>
<path d="M150 154H250" stroke="#FFC98A" stroke-width="1" opacity=".35"/>
<rect width="320" height="180" fill="url(#vg)"/>`);

// Morning hills: mint and cream, layered ridges in greens.
const hills = svg(`
<defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9FD6CB"/><stop offset=".55" stop-color="#E9EDC9"/><stop offset=".8" stop-color="#FBE3AE"/></linearGradient>
  <radialGradient id="sun" cx="58%" cy="40%" r="34%"><stop offset="0" stop-color="#FFF8DD"/><stop offset=".3" stop-color="#FFF1C2" stop-opacity=".7"/><stop offset="1" stop-color="#FFE9B0" stop-opacity="0"/></radialGradient>
  <linearGradient id="mist" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  ${VIGNETTE}
</defs>
<rect width="320" height="180" fill="url(#sky)"/>
<rect width="320" height="180" fill="url(#sun)"/>
<circle cx="186" cy="70" r="13" fill="#FFFBEA"/>
<path d="M0 110L36 92L70 104L108 80L146 100L186 86L226 100L266 78L320 98V180H0Z" fill="#86BBA6"/>
<rect x="0" y="96" width="320" height="34" fill="url(#mist)"/>
<path d="M0 128L48 108L92 124L138 102L180 122L228 104L278 126L320 110V180H0Z" fill="#4F8F78"/>
<path d="M0 148L58 126L108 144L160 122L214 146L262 130L320 148V180H0Z" fill="#2B6553"/>
<path d="M0 166L78 148L150 164L222 150L320 168V180H0Z" fill="#153E33"/>
<rect width="320" height="180" fill="url(#vg)"/>`);

// A creator's desk from above: warm wood, a laptop with a blue screen, a phone with a vertical preview.
const desk = svg(`
<defs>
  <linearGradient id="wood" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5A3A24"/><stop offset=".6" stop-color="#3A2517"/><stop offset="1" stop-color="#20140C"/></linearGradient>
  <radialGradient id="pool" cx="50%" cy="46%" r="60%"><stop offset="0" stop-color="#FFB774" stop-opacity=".35"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
  <linearGradient id="scr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#58B4FF"/><stop offset=".6" stop-color="#2D72E0"/><stop offset="1" stop-color="#1A47A8"/></linearGradient>
  <linearGradient id="ph" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF8A5C"/><stop offset="1" stop-color="#FFD07A"/></linearGradient>
  <radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#4FA6FF" stop-opacity=".45"/><stop offset="1" stop-color="#4FA6FF" stop-opacity="0"/></radialGradient>
  ${VIGNETTE}
</defs>
<rect width="320" height="180" fill="url(#wood)"/>
<path d="M0 34C80 30 200 40 320 30M0 92C90 98 210 86 320 94M0 150C100 146 220 156 320 148" stroke="#2A1A10" stroke-width="1.2" opacity=".55" fill="none"/>
<rect width="320" height="180" fill="url(#pool)"/>
<ellipse cx="160" cy="86" rx="110" ry="70" fill="url(#glow)"/>
<rect x="96" y="36" width="128" height="88" rx="6" fill="#121418"/>
<rect x="101" y="41" width="118" height="70" rx="3" fill="url(#scr)"/>
<rect x="108" y="48" width="58" height="34" rx="2" fill="#0D1F3F" opacity=".55"/>
<rect x="170" y="48" width="42" height="34" rx="2" fill="#fff" opacity=".18"/>
<path d="M108 90H212M108 96H180M108 102H196" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".45"/>
<rect x="96" y="124" width="128" height="10" rx="3" fill="#2A2C33"/>
<g transform="rotate(-10 52 120)"><rect x="38" y="94" width="28" height="52" rx="5" fill="#0D0E11"/><rect x="41" y="98" width="22" height="44" rx="3" fill="url(#ph)"/></g>
<circle cx="266" cy="118" r="18" fill="#EDE6D6"/><circle cx="266" cy="118" r="13" fill="#3E2416"/><ellipse cx="262" cy="114" rx="5" ry="3" fill="#8A5A3A" opacity=".7"/>
<g transform="rotate(8 268 52)"><rect x="248" y="26" width="40" height="52" rx="2" fill="#EADFC6"/><path d="M254 38H282M254 46H282M254 54H276M254 62H280" stroke="#B8A888" stroke-width="1.2"/></g>
<rect width="320" height="180" fill="url(#vg)"/>`);

const uri = (s: string) => `url("data:image/svg+xml,${encodeURIComponent(s.replace(/\s*\n\s*/g, ""))}")`;

/** CSS `url(...)` values for background-image. */
export const SHOT: Record<ShotId, string> = {
  talk: uri(talk),
  city: uri(city),
  hills: uri(hills),
  desk: uri(desk),
};

export const SHOT_ORDER: ShotId[] = ["talk", "city", "hills", "desk"];

/** Ambient glow per frame (DESIGN.md §5.5: the only decorative colour comes from the footage). */
export const SHOT_GLOW: Record<ShotId, string> = {
  talk: "radial-gradient(closest-side, rgba(226, 124, 66, .42), rgba(21, 71, 77, .26) 55%, rgba(21, 71, 77, 0))",
  city: "radial-gradient(closest-side, rgba(231, 126, 82, .38), rgba(40, 80, 140, .3) 55%, rgba(40, 80, 140, 0))",
  hills: "radial-gradient(closest-side, rgba(134, 187, 166, .34), rgba(233, 237, 201, .14) 55%, rgba(233, 237, 201, 0))",
  desk: "radial-gradient(closest-side, rgba(79, 166, 255, .34), rgba(90, 58, 36, .26) 55%, rgba(90, 58, 36, 0))",
};
