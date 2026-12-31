import fs from "node:fs";
import { agents } from "./catalog.mjs";
const icons =
  "banknote shuffle workflow link timer bell plug user-check mouse-pointer-click briefcase-business users-round badge-check user-minus user-plus thumbs-up thumbs-down clipboard-check gauge accessibility palette languages database package rocket image braces layout-dashboard bot history scan-search list-checks settings-2 circle-help panels-top-left smartphone credit-card server activity globe flask-conical chevron-down chevron-right chevrons-up-down shield-check circle-check check circle-alert triangle-alert info play pause plus x ellipsis refresh-cw panel-left arrow-right arrow-up-right arrow-left bug zap clock-3 square square-check check-check copy rotate-ccw search folder folder-open cpu layers-3 network wifi settings sliders-horizontal git-branch code-xml command circle-dot octagon-x file-code-2 files menu sun sunrise monitor dot clipboard-list circle-pause circle-play lock-keyhole book-open download eye power toggle-right terminal square-terminal inbox list-filter list restart loader loader-circle radar pause-circle list-check folder-git-2 calendar-days calendar laptop laptop-minimal wrench boxes".split(
    " ",
  );
const sprite = fs.readFileSync("node_modules/lucide-static/sprite.svg", "utf8");
const symbols = [
  ...sprite.matchAll(/<symbol id="([^"]+)">([\s\S]*?)<\/symbol>/g),
]
  .filter((m) => icons.includes(m[1]))
  .map((m) => m[0].replace("<symbol", '<symbol viewBox="0 0 24 24"'))
  .join("");
fs.writeFileSync(
  "public/icons.svg",
  '<svg xmlns="http://www.w3.org/2000/svg"><defs>' + symbols + "</defs></svg>",
);
const palettes = [
  ["#6845c2", "#9465ef", "#c6aefc"],
  ["#007d74", "#16b29b", "#8ae3cb"],
  ["#c56017", "#fa9133", "#ffc477"],
  ["#2665c7", "#5195fa", "#a6d1ff"],
];
const faces = [
  [
    "    D     D    ",
    "    B     B    ",
    "   DDDDDDDDD   ",
    "  DBBBBBBBBBD  ",
    " DBBBBBBBBBBBD ",
    " DBWWWWWWWWWBD ",
    "DDBWDDWWWD DWBDD".replace(" ", ""),
    "DDBWDDWWWDDWBDD",
    "DDBWWWWWWWWWBDD",
    " DBBBBBBBBBBBD ",
    "  DDDBBBBBDDD  ",
    "   BBBDBDBBB   ",
    "  DDBBBBBBBDD  ",
    "    DD   DD    ",
  ],
  [
    "       D       ",
    "      BBB      ",
    "       D       ",
    "    DDDDDDD    ",
    "  DDBBBBBBBDD  ",
    " DBBLLLLLLLBBD ",
    " DBBDDDDDDDBBD ",
    "DDBDLDDLDDLD BDD".replace(" ", ""),
    "DDBDLDDLDDLD BDD".replace(" ", ""),
    " DBDDDDDDDDDBD ",
    "  DBBBBBBBBBD  ",
    "   DDDBBBDDD   ",
    "   BBBDLDBBB   ",
    "   DD BBB DD   ",
  ],
  [
    "    B    BB    ",
    "   DBB  BBD    ",
    "   DBBBBBBD    ",
    "  DBBLLLLBBD   ",
    " DBBLLLLLBBBD  ",
    "DBBBBBBBBBBBBD ",
    "DDBDDDDDDDBBDD ",
    " LDWLDDDLWD DL  ".replace(" ", ""),
    " LDWLDDDLWDDL  ",
    "  DDDDDDDDD    ",
    "   DBBBBBBD    ",
    "  DBBLDBLBBD   ",
    "  DDDBBBBDDD   ",
    "    DD  DD     ",
  ],
  [
    "      DDD      ",
    "      BLB      ",
    "       D       ",
    "   DDDDDDDDD   ",
    "  DBBLLLLLBBD  ",
    "  DBBBBBBBBBD  ",
    "LDDWWWWWWWWWDDL",
    "BDDWDDWWWDDWDDB",
    "BDDWDDWWWDDWDDB",
    " DDWWWWWWWWWDD ",
    "  DBBBBBBBBBD  ",
    "   DDDBBBDDD   ",
    "  DBBLBLBLBBD  ",
    "  DD BBBBB DD  ",
  ],
];
// Pixel silhouettes identify each specialty while preserving the team palette.
const paletteOrder = [
  0, 1, 2, 3, 0, 1, 2, 3, 1, 3, 0, 2, 2, 0, 3, 1, 3, 2, 1, 0, 1, 0,
];
const crests = [
  ["       B       ", "      BWB      ", "       D       "],
  ["     D   D     ", "    DBB BBD    ", "    DDBBBDD    "],
  ["       BB      ", "      BB       ", "      BBB      "],
  ["    BBBBBBB    ", "   DBLLBLLBD   ", "   DDDDDDDDD   "],
  ["  BB       BB  ", "  DBB     BBD  ", "  DDBBBBBBBDD  "],
  ["    BBBBBBB    ", "    BLLLLLB    ", "  BBBBBBBBBBB  "],
  ["       B       ", "    BBBBBBB    ", "   BBLLLLLBB   "],
  ["   BB     BB   ", "   DD     DD   ", "   DDBBBBBDD   "],
  ["  B    B    B  ", "  BB  BBB  BB  ", "  BBBBBBBBBBB  "],
  ["     LLLLL     ", "    BBBBBBB    ", "    DDDDDDD    "],
];
// Faces 20 and 21 are the manager and HR. AI-only specialists follow from 22
// and reuse a crest with the eye pair its first two owners do not have.
for (let i = 4; i < agents.length + 2; i++) {
  const extra = i - 22,
    lead = i === 20 || i === 21;
  const crest =
    extra >= 0
      ? Math.floor(extra / 2) % 8
      : lead
        ? i - 12
        : Math.floor((i - 4) / 2);
  const eyes = [
    "DBWDDWWWWWDDWBD",
    "DBWDDWDDDWDDWBD",
    "DBDLLDDDDDLLDBD",
    "DBWDWWWDWWWDWBD",
  ][extra >= 0 ? (crest % 2 ? 0 : 2) + (extra % 2) : i % 4];
  faces.push([
    ...crests[crest],
    "   DDDDDDDDD   ",
    "  DBBLLLLLBBD  ",
    " DBBBBBBBBBBBD ",
    " DBWWWWWWWWWBD ",
    eyes,
    eyes,
    " DBWWWWWWWWWBD ",
    "  DBBBBBBBBBD  ",
    "   DDDDDDDDD   ",
    lead ? "  DBBWWDWWBBD  " : "  DBBLBBBLBBD  ",
    lead ? "  DDBBDWDBBDD  " : "  DD BBBBB DD  ",
    "    DD   DD    ",
  ]);
}
for (let k = 0; k < faces.length; k++) {
  let svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 15 15" shape-rendering="crispEdges">';
  const [D, B, L] = palettes[paletteOrder[k] ?? (k - 22) % 4];
  faces[k].forEach((row, y) =>
    [...row].forEach((c, x) => {
      if (c !== " ")
        svg +=
          '<rect x="' +
          x +
          '" y="' +
          y +
          '" width="1" height="1" fill="' +
          { D, B, L, W: "#fff" }[c] +
          '"/>';
    }),
  );
  fs.writeFileSync("public/bot" + k + ".svg", svg + "</svg>");
}
let art =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 200"><defs><linearGradient id="side"><stop stop-color="#9ad3c5"/><stop offset=".49" stop-color="#c0ece0"/><stop offset=".51" stop-color="#87c9b8"/><stop offset="1" stop-color="#55ad98"/></linearGradient><linearGradient id="top" x2="0.85" y2="1"><stop stop-color="#24b7a0"/><stop offset="1" stop-color="#006455"/></linearGradient><filter id="shadow" x="-50%" y="-75%" width="200%" height="300%"><feGaussianBlur stdDeviation="5"/></filter></defs>';
function tile(x, y, r, h, fill, side, edge) {
  const q = r * 0.53;
  return (
    '<g transform="translate(' +
    x +
    " " +
    y +
    ')"><path d="M-' +
    r +
    " 0V" +
    h +
    "L0 " +
    (q + h) +
    " " +
    r +
    " " +
    h +
    'V0" fill="' +
    side +
    '" stroke="' +
    edge +
    '" stroke-width="1.5" stroke-linejoin="round"/><path d="M0 -' +
    q +
    " " +
    r +
    " 0 0 " +
    q +
    " -" +
    r +
    ' 0Z" fill="' +
    fill +
    '" stroke="' +
    edge +
    '" stroke-width="1.5" stroke-linejoin="round"/></g>'
  );
}
const nodes = [
  [112, 61],
  [380, 57],
  [112, 142],
  [380, 142],
];
for (let i = 0; i < 12; i++) {
  const t = i * 42;
  art +=
    '<path d="M' +
    (t - 180) +
    " 0l380 202M" +
    (t + 180) +
    ' 0l-380 202" fill="none" stroke="#bce4d8" opacity=".36" stroke-width=".7"/>';
}
nodes.forEach(([x, y], i) => {
  const a = i % 2 ? 1 : -1,
    b = i < 2 ? -1 : 1;
  const p =
    "M247 112l" +
    a * 90 +
    " " +
    b * 47 +
    " " +
    a * 25 +
    " 0L" +
    x +
    " " +
    (y + 9);
  art +=
    '<path d="' +
    p +
    '" fill="none" stroke="#fff" stroke-width="6"/><path d="' +
    p +
    '" fill="none" stroke="#63b6a1" stroke-width="1.6"/>';
  art +=
    '<path d="M' +
    x +
    " " +
    (y + 9) +
    "l" +
    a * 80 +
    " " +
    b * 42 +
    "h" +
    a * 60 +
    '" fill="none" stroke="#97d6c5" stroke-width="1.5"/>';
  art +=
    '<circle cx="' +
    (247 + a * 90) +
    '" cy="' +
    (112 + b * 47) +
    '" r="3.6" fill="white" stroke="#4bab95" stroke-width="2"/>';
  art +=
    '<ellipse cx="' +
    x +
    '" cy="' +
    (y + 14) +
    '" rx="33" ry="13" fill="#06664c" opacity=".2" filter="url(#shadow)"/>';
  art += tile(x, y, 34, 7, "#fafffd", "url(#side)", "#91caba");
  const [D, B, L] = palettes[i];
  art += tile(x, y - 6, 20, 5, L, B, D);
  art +=
    '<path d="M' +
    x +
    " " +
    (y - 11) +
    'l9 5-9 5-9-5Z" fill="white" opacity=".87"/>';
});
art +=
  '<ellipse cx="247" cy="126" rx="77" ry="33" fill="#0d7961" opacity=".25" filter="url(#shadow)"/>';
art += tile(247, 108, 78, 12, "#e5faf5", "url(#side)", "#69b9a5");
art += tile(247, 95, 72, 10, "#f9fffd", "url(#side)", "#5db7a1");
art += tile(247, 77, 64, 14, "url(#top)", "#075f53", "#0a796b");
art +=
  '<path d="M247 50l50 27-50 27-50-27Z" fill="none" stroke="#73dac7" opacity=".6"/><g fill="none" stroke="white" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round"><path d="m226 72 21-11 21 11-21 11z"/><path d="m226 79 21 11 21-11m-42 7 21 11 21-11" opacity=".9"/></g>';
for (let i = 0; i < 3; i++)
  art +=
    '<circle cx="' +
    (259 + i * 6) +
    '" cy="' +
    (112 - i * 3.2) +
    '" r="1.55" fill="#92fcbb"/>';
fs.writeFileSync("public/network.svg", art + "</svg>");
