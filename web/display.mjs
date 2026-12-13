import { durationParts } from './timer.mjs';

export function clockText(seconds, showHours = seconds >= 3600) {
  const parts = durationParts(seconds);
  return (showHours ? parts : parts.slice(1)).map((part) => String(part).padStart(2, '0')).join(':');
}

// The last active interval ends the session. For an open workout show one repeating cycle.
export function preview({ active, rest, rounds, prep }) {
  const open = rounds === Infinity;
  const total = open ? Infinity : prep + active * rounds + rest * (rounds - 1);
  const segments = [];
  if (prep && !open) segments.push(['prep', prep]);
  // Group long plans by phase so the ring stays legible at watch-sized widths.
  if (!open && rounds > 24) {
    segments.push(['active', active * rounds]);
    if (rest) segments.push(['rest', rest * (rounds - 1)]);
  } else {
    for (let i = 0; i < (open ? 1 : rounds); i++) {
      segments.push(['active', active]);
      if (rest && i + 1 < rounds) segments.push(['rest', rest]);
    }
  }
  return { total, segments };
}

export function nextInterval(plan, state) {
  if (state.kind === 'complete') return ['Total time', clockText(state.end / 1000)];
  if (state.kind === 'active') {
    if (state.round === plan.rounds) return ['Last interval', ''];
    if (plan.rest) return ['Next · Rest', clockText(plan.rest / 1000)];
  }
  return ['Next · Active', clockText(plan.active / 1000)];
}

export function drawPlan(group, segments) {
  const total = segments.reduce((sum, [, ms]) => sum + ms, 0);
  let offset = 0;
  const arcs = segments.map(([kind, ms], i) => {
    const arc = group.children[i] ?? document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    const size = ms / total;
    const gap = segments.length === 1 ? 0 : Math.min(size / 4, .004);
    arc.setAttribute('class', kind);
    arc.setAttribute('cx', 200);
    arc.setAttribute('cy', 200);
    arc.setAttribute('r', 181);
    arc.setAttribute('pathLength', 1);
    arc.setAttribute('stroke-dasharray', (size - gap) + ' 1');
    arc.setAttribute('stroke-dashoffset', -offset - gap / 2);
    offset += size;
    return arc;
  });
  if (group.children.length !== arcs.length) group.replaceChildren(...arcs);
}
