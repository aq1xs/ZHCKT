// Original vector artwork. Inherits foreground colour and stays sharp in OBS.
const paths = {
  vision: '<path d="M1 16S6 6 16 6s15 10 15 10-5 10-15 10S1 16 1 16Zm5 0s4 6 10 6 10-6 10-6-4-6-10-6S6 16 6 16Z" fill-rule="evenodd"/><circle cx="16" cy="16" r="4"/>',
  tower: '<path d="M8 3v5h3V3h4v5h3V3h4v9l-3 3v9h4v5H7v-5h4v-9l-3-3V3Z"/><path class="cut" d="M14 17h2v7h-2z"/>',
  plates: '<path d="M3 5h7v20H3zm10 0h6v24h-6zm9 0h7v20h-7z"/><path class="cut" d="M5 9h3v2H5zm10 0h2v2h-2zm9 0h3v2h-3zM5 19h3v2H5zm10 4h2v2h-2zm9-4h3v2h-3z"/>',
  grubs: '<path d="M16 3 22 9 21 16 16 21 11 16 10 9Z M5 15l6 6-1 6-5 3-4-5 1-6Z M27 15l4 4 1 6-5 5-5-3-1-6Z"/><path class="cut" d="m13 10 3 2 3-2-1 5h-4z"/>',
  herald: '<path d="m3 5 8 5 5-7 5 7 8-5-3 13-10 12L6 18Z"/><path class="cut" d="M7 16q9-10 18 0-9 10-18 0Z"/><path d="m16 12 3 4-3 4-3-4Z"/>',
  baron: '<path d="m2 2 9 7 5-7 5 7 9-7-4 17-6 10h-8L6 19Z"/><path class="cut" d="m7 13 7 2-3 4Zm18 0-7 2 3 4ZM13 23h6l-3 4Z"/>',
  dragon: '<path d="m2 3 10 5 8-5-1 8 10 5-5 4h-7l-4 10-6-5 4-10-6-3Z"/><path class="cut" d="m18 12 3 2-4 2Z"/>',
  Infernal: '<path d="M17 1c4 10-4 10 2 16l4-7c10 12 4 21-8 21C2 31-2 19 8 10c-1 6 3 7 4 5C16 10 12 6 17 1Z"/><path class="cut" d="M16 17c-5 7-5 10 0 12 6-3 3-7 0-12Z"/>',
  Mountain: '<path d="m16 2 15 27H1Z"/><path class="cut" d="m16 8-6 12 6-4 6 4Zm0 13-3 8h6Z"/>',
  Ocean: '<path d="M16 1S3 15 3 22a13 10 0 0 0 26 0C29 15 16 1 16 1Z"/><path class="cut" d="M8 21q5-5 9 0t9-1v4q-5 5-9 1t-9 1Z"/>',
  Cloud: '<path d="M2 10h18q4-1 2-4-2-3-5 0l-3-2q7-8 12-1 5 8-6 11H2Zm0 8h25q8 0 3 7-5 6-10-1l3-2q3 3 4 0H2Zm3 8h9v4H5Z"/>',
  Hextech: '<path d="m16 1 13 7v16l-13 7-13-7V8Zm0 5-9 5v11l9 5 9-5V11Z" fill-rule="evenodd"/><path d="m17 7-7 11h6l-1 8 8-13h-6Z"/>',
  Chemtech: '<path d="M11 2h10v4h-2v6l10 14q2 4-3 4H6q-5 0-3-4l10-14V6h-2Zm5 12L7 26h18Z" fill-rule="evenodd"/><path d="M13 20h3v3h-3zm6 3h3v3h-3z"/>',
  Elder: '<path d="m1 3 11 6 4-8 4 8 11-6-5 14-6 3-4 12-4-12-6-3Z"/><path class="cut" d="m8 12 6 3-3 3zm16 0-6 3 3 3ZM14 21h4l-2 5Z"/>'
};
export function objectiveIcon(name, title = name) {
  const path = paths[name] || paths.dragon;
  const safe = String(title).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  return `<svg class="objective-icon ${Object.hasOwn(paths, name) ? name : 'dragon'}" viewBox="0 0 32 32" role="img" aria-label="${safe}"><title>${safe}</title>${path}</svg>`;
}
