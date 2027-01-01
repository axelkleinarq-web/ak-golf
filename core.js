// Pure golf and geometry logic: no browser APIs, so it can be tested on its own.
const RAD = Math.PI / 180
const KY = 110900

// Starting ranges in metres, changed under Card > My clubs. s: the swing it was recorded with. t: tee only.
// No lo/hi = in the bag, not suggested until it has a distance.
export const DEFAULT_CLUBS = [
  { n: 'Driver', lo: 230, hi: 240, t: 1 },
  { n: '3 hybrid', lo: 190, hi: 200 },
  { n: '3 iron' },
  { n: '4 iron', lo: 170, hi: 180 },
  { n: '5 iron', lo: 160, hi: 175 },
  { n: '6 iron', lo: 140, hi: 165 },
  { n: '7 iron', lo: 135, hi: 150 },
  { n: '8 iron', lo: 115, hi: 130 },
  { n: '9 iron', lo: 110, hi: 115, s: '3/4 swing' },
  { n: 'P wedge', lo: 110, hi: 120 },
  { n: 'S wedge', lo: 80, hi: 90, s: 'mid swing' },
]

// Local flat metres around an origin: [east, north]. Accurate to centimetres across one hole.
export const xy = (o, p) => [(p[1] - o[1]) * 111320 * Math.cos(o[0] * RAD), (p[0] - o[0]) * KY]
export const ll = (o, v) => [o[0] + v[1] / KY, o[1] + v[0] / (111320 * Math.cos(o[0] * RAD))]
export const metres = (a, b) => Math.hypot(...xy(a, b))
export const bearing = (a, b) => { const v = xy(a, b); return (Math.atan2(v[0], v[1]) / RAD + 360) % 360 }
export const wrap = (d) => ((d + 540) % 360) - 180

// Where the straight line from `at` (0,0) through point c crosses a ring: distances along it.
function crossings(ring, c) {
  const L = Math.hypot(c[0], c[1]) || 1, u = [c[0] / L, c[1] / L], out = []
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]
    const sa = a[0] * u[1] - a[1] * u[0], sb = b[0] * u[1] - b[1] * u[0]
    if (sa > 0 !== sb > 0) {
      const t = sa / (sa - sb)
      out.push((a[0] + t * (b[0] - a[0])) * u[0] + (a[1] + t * (b[1] - a[1])) * u[1])
    }
  })
  return out
}

export function inside(ring, p) {
  let r = false
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) r = !r
  })
  return r
}

// Front, middle and back of the green on the line you are looking down. est = depth is a guess (13 m each way).
export function greenRange(green, ring, at) {
  if (!green || !at) return null
  const c = xy(at, green), mid = Math.hypot(...c), L = mid || 1
  const x = ring && mid > 1 ? crossings(ring.map((p) => xy(at, p)), c) : []
  let f = mid - 13, b = mid + 13, est = true
  if (x.length >= 2) { f = Math.min(...x); b = Math.max(...x); est = false }
  f = Math.max(0, f)
  const pt = (d) => ll(at, [(c[0] / L) * d, (c[1] / L) * d])
  return { front: f, mid, back: b, est, pts: { front: pt(f), mid: green, back: pt(b) } }
}

// On the green: inside its outline or within 3 m of it. No outline: within 12 m of the middle.
export function onGreen(green, ring, p) {
  if (!green || !p) return false
  if (!ring) return metres(green, p) <= 12
  const r = ring.map((q) => xy(p, q))
  return inside(r, [0, 0]) || densify(r, 1).some((q) => Math.hypot(...q) <= 3)
}

export function suggest(clubs, dist, onTee) {
  if (dist == null || dist > 700) return null
  if (dist <= 12) return { club: 'Putter', note: '' }
  let best = null, longest = null
  clubs.forEach((c) => {
    if (c.off || !c.hi || (c.t && !onTee)) return
    const miss = dist < c.lo ? c.lo - dist : dist > c.hi ? dist - c.hi : 0
    const mid = Math.abs(dist - (c.lo + c.hi) / 2) + (dist < c.lo && c.s ? 50 : 0)
    if (!longest || c.hi > longest.hi) longest = c
    if (!best || miss < best.miss || (miss === best.miss && (mid < best.mid || (mid === best.mid && c.hi > best.c.hi)))) best = { c, miss, mid }
  })
  if (!best) return null
  const c = best.c
  let note = c.s || ''
  if (dist < c.lo) note = c.lo - dist < 3 ? note : 'easy swing'
  else if (dist > c.hi + 3) note = c === longest ? 'leaves ' + Math.round(dist - (c.lo + c.hi) / 2) + ' m' : c.s ? 'fuller swing' : Math.round(dist - c.hi) + ' m short'
  return { club: c.n, note, lo: c.lo, hi: c.hi, easy: dist < c.lo - 3 }
}

// The way still to play: from the ball along the mapped hole line (dogleg bends included) to the pin.
export function route(line, at, pin) {
  const P = (line || []).slice(0, -1).concat([pin]).map((p) => xy(at, p)), out = [[0, 0]]
  let best = null
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1], dx = b[0] - a[0], dy = b[1] - a[1]
    const t = Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / (dx * dx + dy * dy || 1)))
    const d = Math.hypot(a[0] + t * dx, a[1] + t * dy)
    if (!best || d < best.d) best = { d, i, t }
  }
  // a bend less than 40 m ahead is already played: aim past it
  if (best && best.d < 120) for (let i = best.i + 1; i < P.length - 1; i++) if (Math.hypot(...P[i]) > 40) out.push(P[i])
  out.push(xy(at, pin))
  return out
}

// Point at distance s along a path, with its direction.
export function along(path, s) {
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (s <= L || i === path.length - 2) { const t = L ? s / L : 0; return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] }
    s -= L
  }
  return path[0]
}

function place(path, p) {
  let best = null, s = 0
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (L * L)
    t = Math.max(0, i === path.length - 2 ? t : Math.min(1, t))
    const ox = p[0] - a[0] - t * dx, oy = p[1] - a[1] - t * dy, d = Math.hypot(ox, oy)
    if (!best || d < best.d) best = { d, s: s + t * L, side: ox * dy - oy * dx > 0 ? 1 : -1 }
    s += L
  }
  return best
}

const densify = (r, step = 4) => r.flatMap((a, i) => {
  const b = r[(i + 1) % r.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))
  return Array.from({ length: n }, (_, k) => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
})

// Bunkers and water that matter for the next shot.
// Looked at: a strip along the way to the pin that widens with distance, as shots spread, no further than you can hit.
// reach = metres to its near edge, clear = metres to be past it. danger = the suggested club can land in it.
export function hazards(zones, line, at, pin, clubs, onTee) {
  const path = route(line, at, pin), toPin = metres(at, pin)
  const usable = clubs.filter((c) => c.hi && !c.off && (!c.t || onTee))
  const max = usable.length ? Math.max(...usable.map((c) => c.hi)) : 200
  const club = suggest(clubs, toPin, onTee)
  const limit = Math.min(max + 20, toPin + 25)
  const out = []
  zones.forEach((z, id) => {
    const near = xy(at, z.p[0])
    if (Math.hypot(...near) > 700) return
    const ring = z.p.map((p) => xy(at, p))
    const lying = inside(ring, [0, 0])
    const pts = []
    const add = (p) => {
      const q = place(path, p), half = Math.max(12, Math.min(35, 6 + q.s * 0.14))
      if (q.d <= half && q.s >= 5 && q.s <= limit + 60) pts.push({ p, s: q.s, d: Math.hypot(...p), side: q.d < 7 ? 0 : q.side })
    }
    densify(ring).forEach(add)
    if (!pts.length) return
    const span = (l) => Math.max(...l.map((x) => x.s)) - Math.min(...l.map((x) => x.s))
    let groups
    if (span(pts) < 45) {
      const l = pts.some((x) => x.side < 0), r = pts.some((x) => x.side > 0)
      groups = [{ side: (l && r) || !(l || r) || pts.some((x) => !x.side) ? 0 : l ? -1 : 1, l: pts }]
    } else {
      // a creek or lake: fill its inside, then split it into where it crosses the line and where it runs beside it
      for (let s = 6; s < limit + 60; s += 4) {
        const m = along(path, s), n = along(path, s + 1), u = [n[0] - m[0], n[1] - m[1]], w = Math.max(12, Math.min(35, 6 + s * 0.14))
        for (const k of [-0.9, -0.5, 0, 0.5, 0.9]) { const p = [m[0] + u[1] * w * k, m[1] - u[0] * w * k]; if (inside(ring, p)) add(p) }
      }
      const runs = (side) => {
        const g = []
        pts.filter((x) => x.side === side).sort((x, y) => x.s - y.s).forEach((x) => { const e = g.at(-1); if (e && x.s - e.l.at(-1).s < 15) e.l.push(x); else g.push({ side, l: [x] }) })
        return g
      }
      const mid = runs(0), lo = (g) => g.l[0].s, hi = (g) => g.l.at(-1).s
      // beside: only when it reaches well past any crossing already listed
      groups = mid.concat([-1, 1].flatMap(runs).filter((g) => hi(g) - lo(g) >= 8 && !mid.some((m) => lo(g) > lo(m) - 20 && hi(g) < hi(m) + 20)))
    }
    const found = []
    groups.forEach((g, k) => {
      let lo = Infinity, hi = -1, a = null
      g.l.forEach((x) => { if (x.d < lo) { lo = x.d; a = x.p } if (x.d > hi) hi = x.d })
      if (lo > limit) return
      if (lying) lo = 0
      const side = g.side ? (g.side > 0 ? 'right' : 'left') : 'ahead'
      const e = club && club.easy, landLo = club ? (e ? toPin : club.lo) - 10 : 0, landHi = club ? (e ? toPin : club.hi) + 10 : 0
      const danger = !lying && !!club && club.club !== 'Putter' && landHi >= lo && landLo <= hi
      const carry = z.t === 'w' && !g.side && !lying && hi < toPin
      found.push({ id: id + '.' + k, zone: id, t: z.t, reach: lo, clear: hi, side, danger, carry, lying, at: ll(at, a), over: carry ? hi : 0 })
    })
    // one short creek or pond is one warning, even when it bends from beside the line to across it
    found.filter((h) => h.side === 'ahead').forEach((m) => {
      for (const h of found.filter((h) => h.side !== 'ahead')) {
        const lo = Math.min(m.reach, h.reach), hi = Math.max(m.clear, h.clear)
        if (h.reach > m.clear + 12 || h.clear < m.reach - 12 || hi - lo > 90) continue
        m.reach = lo; m.clear = hi; m.danger ||= h.danger
        found.splice(found.indexOf(h), 1)
      }
    })
    out.push(...found)
  })
  return out.sort((p, q) => q.danger - p.danger || q.carry - p.carry || p.reach - q.reach)
}

export function warning(h) {
  const what = h.t === 'w' ? 'Water' : 'Bunker'
  if (h.lying) return h.t === 'w' ? 'Map shows water here' : 'In a bunker'
  const r = Math.round(h.reach), c = Math.round(h.clear)
  return `${what} ${h.side} ${r}` + (c - r > 3 ? ` to ${c} m` : ' m')
}

export function totals(scores, pars) {
  let strokes = 0, par = 0, holes = 0
  pars.forEach((p, i) => { if (scores[i] > 0) { strokes += scores[i]; par += p || scores[i]; holes++ } })
  return { strokes, holes, diff: strokes - par }
}
export const signed = (n) => (n === 0 ? 'E' : n > 0 ? '+' + n : '' + n)

// ---- Camera direction ----
// Phone orientation angles (degrees, W3C Z-X'-Y'') to a matrix taking phone axes to the sensor's level frame (x, y flat, z up).
export function rotation(alpha, beta, gamma) {
  const [ca, sa, cb, sb, cg, sg] = [alpha, beta, gamma].flatMap((d) => [Math.cos(d * RAD), Math.sin(d * RAD)])
  return [
    [ca * cg - sa * sb * sg, -cb * sa, cg * sa * sb + ca * sg],
    [cg * sa + ca * sb * sg, ca * cb, sa * sg - ca * cg * sb],
    [-cb * sg, sb, cb * cg],
  ]
}
// The sensor-frame heading that the iPhone compass refers to: top edge when flat, back of the phone when upright.
export function refHeading(R) {
  const x = R[0][1] - R[0][2], y = R[1][1] - R[1][2]
  return Math.atan2(x, y) / RAD
}
export const camHeading = (R) => Math.atan2(-R[0][2], -R[1][2]) / RAD
export const camPitch = (R) => Math.asin(Math.max(-1, Math.min(1, -R[2][2]))) / RAD

// World point (east, north, up from the eye) to screen. yaw = true heading minus sensor heading. Null when behind.
export function project(R, yaw, pitch, f, p) {
  const c = Math.cos(yaw * RAD), s = Math.sin(yaw * RAD)
  const e = p[0] * c - p[1] * s, n = p[0] * s + p[1] * c
  // pitch correction: lift or drop the point as an angle seen from the eye
  const u = p[2] + Math.hypot(e, n) * Math.tan(pitch * RAD)
  const x = R[0][0] * e + R[1][0] * n + R[2][0] * u
  const y = R[0][1] * e + R[1][1] * n + R[2][1] * u
  const z = -(R[0][2] * e + R[1][2] * n + R[2][2] * u)
  return z > 0.3 ? [(f * x) / z, (-f * y) / z, z] : null
}
