// Draws a muggu: one or more endless lines looping around a diamond of dots.
// Each line travels diagonally. At the outer edge, and at a few inner "walls",
// it bends back. Placing the walls symmetrically is what makes the pattern.

const DIRS = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
const BACK = { N: "S", S: "N", E: "W", W: "E" };

function chance(seed, a, b) {
  let h = Math.imul(seed * 7919 + a * 131 + b * 17 + 11, 2654435761);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

export function muggu(size, pattern) {
  const inside = (x, y) => Math.abs(x) + Math.abs(y) <= size;
  const bends = (x, y, side) => {
    const [dx, dy] = DIRS[side];
    if (!inside(x + dx, y + dy)) return true;
    const a = Math.abs(2 * x + dx);
    const b = Math.abs(2 * y + dy);
    return chance(pattern, Math.max(a, b), Math.min(a, b)) < 0.34;
  };

  const dots = [];
  for (let y = -size; y <= size; y++) for (let x = -size; x <= size; x++) if (inside(x, y)) dots.push([x, y]);

  const seen = new Set();
  const lines = [];
  const loops = new Map(); // the four curves around each dot
  const f = n => n.toFixed(3);

  function curve(x, y, from, to) {
    const [ax, ay] = DIRS[from];
    const [bx, by] = DIRS[to];
    const travel = [bx - ax, by - ay];
    // Along a wall the line runs level with it; otherwise it crosses diagonally.
    const lean = (side, [dx, dy]) => bends(x, y, side) ? (dx ? [0, travel[1]] : [travel[0], 0]) : travel;
    const s = lean(from, DIRS[from]);
    const e = lean(to, DIRS[to]);
    const p = [x + ax / 2, y + ay / 2];
    const q = [x + bx / 2, y + by / 2];
    const k = 0.27;
    return { start: p, rest: `C${f(p[0] + s[0] * k)} ${f(p[1] + s[1] * k)} ${f(q[0] - e[0] * k)} ${f(q[1] - e[1] * k)} ${f(q[0])} ${f(q[1])}` };
  }

  const key = (x, y, a, b) => `${x},${y},${[a, b].sort().join("")}`;
  for (const [sx, sy] of dots) {
    for (const [a0, b0] of [["N", "E"], ["E", "S"], ["S", "W"], ["W", "N"]]) {
      let [x, y, from, to] = [sx, sy, a0, b0];
      if (seen.has(key(x, y, from, to))) continue;
      let path = "";
      while (!seen.has(key(x, y, from, to))) {
        seen.add(key(x, y, from, to));
        const { start, rest } = curve(x, y, from, to);
        const move = `M${f(start[0])} ${f(start[1])}`;
        path += path ? rest : move + rest;
        loops.set(`${x},${y}`, `${loops.get(`${x},${y}`) || ""}${move}${rest}`);
        if (bends(x, y, to)) {
          [from, to] = [to, BACK[from]];
        } else {
          const [dx, dy] = DIRS[to];
          [x, y, from, to] = [x + dx, y + dy, BACK[to], BACK[from]];
        }
      }
      lines.push(`${path}Z`);
    }
  }
  return { dots, lines, loops };
}

/** Put a muggu inside an element. With `filled` (0 to 1), it colours in from the centre. */
export function drawMuggu(host, { size, pattern, animate = false, filled = null }) {
  const { dots, lines, loops } = muggu(size, pattern);
  const edge = size + 0.75;
  const near = [...dots].sort((a, b) => Math.hypot(...a) - Math.hypot(...b) || Math.atan2(...a) - Math.atan2(...b));
  const done = filled === null ? [] : near.slice(0, Math.floor(filled * near.length + 1e-9));
  const doneKeys = new Set(done.map(String));
  host.innerHTML = `<svg viewBox="${-edge} ${-edge} ${edge * 2} ${edge * 2}" aria-hidden="true" class="muggu">
    ${lines.map(d => `<path class="muggu-line" pathLength="1" d="${d}"/>`).join("")}
    ${done.map(d => `<path class="muggu-done" d="${loops.get(String(d))}"/>`).join("")}
    ${dots.map(([x, y]) => `<circle class="muggu-dot${doneKeys.has(`${x},${y}`) ? " on" : ""}" cx="${x}" cy="${y}" r=".085"/>`).join("")}
  </svg>`;
  if (animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    host.querySelectorAll(".muggu-line").forEach(line => line.animate(
      [{ strokeDasharray: "1 1", strokeDashoffset: 1 }, { strokeDasharray: "1 1", strokeDashoffset: 0 }],
      { duration: 1800, easing: "ease-in-out" }
    ));
  }
}
