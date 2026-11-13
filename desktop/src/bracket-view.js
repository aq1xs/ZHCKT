const cardWidth = 188;
const cardHeight = 104;
const gap = 48;
const stride = cardWidth + gap;
const positions = {
  W1: [0, 52], W2: [0, 168], W3: [0, 284], W4: [0, 400],
  W5: [1, 110], W6: [1, 342], W7: [2, 226],
  L1: [0, 584], L2: [0, 724], L3: [1, 584], L4: [1, 724], L5: [2, 654], L6: [3, 654],
  F1: [4, 440], F2: [5, 440],
};
const segment = (x1, y1, x2, y2, type) =>
  `<i class="wire ${type}" style="left:${Math.min(x1, x2)}px;top:${Math.min(y1, y2)}px;width:${Math.max(1, Math.abs(x1 - x2))}px;height:${Math.max(1, Math.abs(y1 - y2))}px"></i>`;

export function bracketView(tournament, nickname) {
  const double = tournament.format === 'double';
  const columns = double ? (tournament.matches.some(match => match.id === 'F2') ? 6 : 5) : 3;
  const heading = (title, x, y) => `<div class="bracket-label" style="left:${x}px;top:${y}px">${title}</div>`;
  const titles = (double ? ['Четвертьфинал', 'Полуфинал', 'Финал верхней', '', 'Гранд-финал', 'Повторный финал']
    : ['Четвертьфинал', 'Полуфинал', 'Финал']).slice(0, columns)
    .map((title, i) => heading(title, i * stride, i >= 4 ? 406 : 16)).join('');
  const lower = double ? ['Нижняя · раунд 1', 'Раунд 2', 'Раунд 3', 'Финал нижней']
    .map((title, i) => heading(title, i * stride, 550)).join('') : '';
  const wires = tournament.matches.flatMap(match => match.sources.map((source, index) => {
    if (typeof source !== 'string') return '';
    // The two slots of the reset final come from the same match.
    if (match.id === 'F2' && index === 1) return '';
    const [fromCol, fromY] = positions[source.slice(1)];
    const [toCol, toY] = positions[match.id];
    const start = fromCol * stride + cardWidth;
    const end = toCol * stride;
    if (source.startsWith('-') && match.id !== 'F2') {
      const lane = start + 8 + index * 10;
      const targetLane = end - 9 - index * 9;
      const bridge = 522 + (toCol * 2 + index) * 4;
      const targetY = toY + 32 + index * 28;
      return segment(start, fromY + 64, lane, fromY + 64, 'drop') +
        segment(lane, fromY + 64, lane, bridge, 'drop') +
        segment(lane, bridge, targetLane, bridge, 'drop') +
        segment(targetLane, bridge, targetLane, targetY, 'drop') +
        segment(targetLane, targetY, end, targetY, 'drop');
    }
    const bend = end - gap / 2;
    const type = 'advance';
    return segment(start, fromY + cardHeight / 2, bend, fromY + cardHeight / 2, type) +
      segment(bend, fromY + cardHeight / 2, bend, toY + cardHeight / 2, type) +
      segment(bend, toY + cardHeight / 2, end, toY + cardHeight / 2, type);
  })).join('');
  const slot = (player, score, source, match) => {
    const hint = typeof source === 'number' ? 'Посев ' + source :
      (source.startsWith('+') ? 'Победитель ' : 'Проигравший ') + source.slice(1);
    const name = player ? nickname(player) : hint;
    return `<span class="competitor ${player && player === match.winnerId ? 'winner' : ''}">
      <span title="${name}">${name}</span><b>${player ? score : '—'}</b></span>`;
  };
  const cards = tournament.matches.map(match => {
    const [column, y] = positions[match.id];
    return `<article class="match" style="left:${column * stride}px;top:${y}px">
      <div class="match-head"><span>${match.id}</span><span>BO${match.bestOf}</span></div>
      ${slot(match.playerA, match.scoreA, match.sources[0], match)}
      ${slot(match.playerB, match.scoreB, match.sources[1], match)}
      ${match.playerA && match.playerB ? `<button class="match-button" data-action="match" data-id="${match.id}" aria-label="Матч ${match.id}">
        ${match.status === 'completed' ? 'История игр' : 'Открыть матч'}</button>` : ''}
    </article>`;
  }).join('');
  return `<div class="bracket-scroll" tabindex="0" aria-label="Турнирная сетка с прокруткой">
    <div class="bracket-canvas" style="width:${(columns - 1) * stride + cardWidth}px;height:${double ? 850 : 525}px">
      ${titles}${lower}<div class="bracket-wires" aria-hidden="true">${wires}</div>${cards}
    </div></div>`;
}
