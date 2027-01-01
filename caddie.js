// The caddie: which club and where to aim, given the trees, water, bunkers and shape of the hole.
// Pure logic with no imports and no watch or browser calls, so the watch and the iPhone app can share it.
//
// How it thinks: for every club and every direction it imagines the spread of shots a 28 handicap hits,
// stops the ones that run into trees, water or sand, and works out how many strokes are left from where
// they finish. The way left is measured around the trees and water, so a dogleg counts as what it is.
// It only leaves the plain choice (the club for the distance, straight at the flag) when that saves enough.
//
// Use: const map = readMap(line from raw/g/<course>.txt)
//      const field = wayLeft(map, greenMiddle)                       once per hole
//      plan({ map, field, at, pin, green, clubs, onTee, plain })     for each position
//      hazards({ map, at, pin, green, aim, clubs, club, onTee })     bunkers and water for that shot
// Positions are [lat, lon]. clubs: [{ n, lo, hi, t: tee only, off }]. plain: { club, note } from suggest().
const RAD = Math.PI / 180
const KY = 110900
const CELL = 5
export const ROUGH = 0, FAIRWAY = 1, GREEN = 2, BUNKER = 3, WATER = 4, TREES = 5, TALL = 6, OUT = 7
const LETTERS = 'rfgbwtTo'

// One hole: originLat,originLon,bearing,firstRow,firstCol,cols,declination;<letter><count>...
// The grid is turned so that "along" runs from the tee to the green and "across" grows to the right.
export function readMap(line) {
  if (!line || line.indexOf(';') < 0) return null
  const k = line.indexOf(';')
  const v = line.slice(0, k).split(',').map(Number)
  const cells = []
  let kind = 0
  let count = 0
  const put = () => { for (let j = count || 1; j > 0; j--) cells.push(kind) }
  for (let i = k + 1; i < line.length; i++) {
    const c = line.charCodeAt(i)
    if (c >= 48 && c <= 57) count = count * 10 + c - 48
    else {
      if (i > k + 1) put()
      kind = LETTERS.indexOf(line[i])
      count = 0
    }
  }
  put()
  return { o: [v[0] / 1e6, v[1] / 1e6], kx: 111320 * Math.cos((v[0] / 1e6) * RAD), cos: Math.cos(v[2] * RAD), sin: Math.sin(v[2] * RAD), r0: v[3], c0: v[4], w: v[5], h: Math.floor(cells.length / v[5]), dec: v[6] || 0, cells }
}

// [lat, lon] to metres across and along the hole, and back.
export function toMap(m, p) {
  const e = (p[1] - m.o[1]) * m.kx
  const n = (p[0] - m.o[0]) * KY
  return [e * m.cos - n * m.sin, e * m.sin + n * m.cos]
}
export function fromMap(m, v) {
  const e = v[0] * m.cos + v[1] * m.sin
  const n = -v[0] * m.sin + v[1] * m.cos
  return [m.o[0] + n / KY, m.o[1] + e / m.kx]
}
const index = (m, x, y) => {
  const c = Math.floor(x / CELL) - m.c0
  const r = Math.floor(y / CELL) - m.r0
  return c < 0 || r < 0 || c >= m.w || r >= m.h ? -1 : r * m.w + c
}

// Is this spot on the green of this hole? near = one cell of slack, to stay on the green once there.
export function onMapGreen(m, p, green, near) {
  const a = toMap(m, p)
  const g = toMap(m, green)
  if (Math.hypot(a[0] - g[0], a[1] - g[1]) > 35) return false
  for (let dx = near ? -CELL : 0; dx <= (near ? CELL : 0); dx += CELL) {
    for (let dy = near ? -CELL : 0; dy <= (near ? CELL : 0); dy += CELL) {
      if (m.cells[index(m, a[0] + dx, a[1] + dy)] === GREEN) return true
    }
  }
  return false
}

// The playing distance from every cell to the green, going round what you cannot play through.
const SLOW = [1, 1, 1, 1.1, 1.6, 1.3, 2, 3]
const STEPS = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]
export function wayLeft(m, green) {
  const N = m.w * m.h
  const d = new Array(N).fill(-1)
  const g = toMap(m, green)
  const s = index(m, g[0], g[1])
  if (s < 0) return null
  const len = STEPS.map((q) => Math.hypot(q[0], q[1]) * CELL)
  const best = new Array(N).fill(1e9)
  const queue = [[s]] // one list per metre, so the nearest cell always comes first without a sort
  best[s] = 0
  for (let k = 0; k < queue.length; k++) {
    const q = queue[k]
    if (!q) continue
    for (let j = 0; j < q.length; j++) {
      const i = q[j]
      if (d[i] >= 0) continue
      d[i] = best[i]
      const r = Math.floor(i / m.w)
      const c = i - r * m.w
      for (let t = 0; t < 16; t++) {
        const cc = c + STEPS[t][0]
        const rr = r + STEPS[t][1]
        if (cc < 0 || rr < 0 || cc >= m.w || rr >= m.h) continue
        const n = rr * m.w + cc
        if (d[n] >= 0) continue
        const v = d[i] + len[t] * (SLOW[m.cells[i]] + SLOW[m.cells[n]]) / 2
        if (v < best[n]) {
          best[n] = v
          const b = Math.floor(v)
          if (queue[b]) queue[b].push(n)
          else queue[b] = [n]
        }
      }
    }
  }
  return d
}

// Strokes still needed by a 28 handicap, by distance. A rough straight line, good enough to compare shots.
const need = (d) => (d < 30 ? 2.6 + d * 0.008 : 2.84 + (d - 30) * 0.0088)
const LIE = [0.12, 0, 0, 0.55, 1.2, 0.45, 0.75, 1.7] // extra strokes for finishing in rough, sand, water, trees...
const HIT = [0, 0, 0, 0, 0, 0.3, 0.45, 0] // chance that 5 m of trees stops a ball flying too low

const RAY = 2.5 // degrees between directions
const SIDE = 18 // directions each way that can be aimed at
const SPREAD = [0.02, 0.06, 0.11, 0.19, 0.24, 0.19, 0.11, 0.06, 0.02] // sideways spread of shots, RAY apart (about 4.3 degrees)
const EDGE = 4
const LONG = [[0.8, 0, 0.18], [1, 0, 0.27], [0.5, 0.5, 0.3], [0, 1, 0.25]] // shot lengths as [x lo, x hi, share]: a poor one, then short, usual, long
const MARGIN = 0.15 // strokes to gain before leaving the plain choice
const TREE_TOP = [0, 0, 0, 0, 0, 8, 17, 0]
const apex = (d) => Math.min(21, 6 + d * 0.11) // height of a mid handicap's shot of this length

export function plan(o) {
  const { map: m, field, at, pin, green, clubs, onTee, plain } = o
  if (!m || !field || !at || !pin || !plain) return null
  const a = toMap(m, at)
  const p = toMap(m, pin)
  const g = toMap(m, green || pin)
  if (index(m, a[0], a[1]) < 0) return null // well off this hole
  const toPin = Math.hypot(p[0] - a[0], p[1] - a[1])
  if (plain.club === 'Putter' || toPin < 60) return null
  const base = Math.atan2(p[0] - a[0], p[1] - a[1])
  const here = m.cells[index(m, a[0], a[1])]

  // Clubs to weigh up. The plain choice is hit at the flag when the flag is in reach.
  const use = clubs.filter((c) => c.hi && !c.off && (!c.t || onTee))
  const pc = use.filter((c) => c.n === plain.club)[0]
  if (!pc) return null
  const inReach = toPin <= pc.hi + 8
  const shots = use.filter((c) => c.lo <= toPin + 10).map((c) => ({ c, lo: c.lo, hi: c.hi, full: 1 }))
  const first = { c: pc, lo: inReach ? Math.min(toPin - 4, pc.lo) : pc.lo, hi: inReach ? Math.min(toPin + 5, pc.hi + 8) : pc.hi, plain: 1 }
  if (inReach) { first.lo = Math.max(first.lo, toPin - 10); first.hi = Math.max(first.hi, first.lo + 4) }
  shots.push(first)
  let max = 0
  shots.forEach((s) => { max = Math.max(max, s.hi) })

  // What lies along each direction.
  const half = SIDE + EDGE
  const n = Math.ceil((max + 10) / CELL)
  const rays = []
  for (let k = -half; k <= half; k++) {
    const b = base + k * RAY * RAD
    const sx = Math.sin(b) * CELL
    const sy = Math.cos(b) * CELL
    const cell = []
    const trees = []
    for (let i = 0; i <= n; i++) {
      const j = index(m, a[0] + sx * i, a[1] + sy * i)
      const kind = j < 0 ? -1 : m.cells[j]
      cell.push(j)
      if (kind === TREES || kind === TALL) trees.push(i)
    }
    rays.push({ b, cell, trees })
  }
  const value = (ray, i) => {
    const j = ray.cell[i]
    const x = a[0] + Math.sin(ray.b) * i * CELL
    const y = a[1] + Math.cos(ray.b) * i * CELL
    const straight = Math.hypot(x - p[0], y - p[1])
    if (j < 0) return need(straight * 1.2) + 1
    const kind = m.cells[j]
    if (kind === GREEN && Math.hypot(x - g[0], y - g[1]) < 35) return 1.95 + straight * 0.018
    return need(field[j] < 45 ? straight : Math.max(field[j], straight)) + (kind === GREEN ? 0 : LIE[kind])
  }

  // Expected strokes left after this shot in this direction, and what it risks: [trees, water, sand, out].
  const one = (ray, s) => {
    let v = 0
    const risk = [0, 0, 0, 0]
    for (let q = 0; q < LONG.length; q++) {
      const total = LONG[q][0] * s.lo + LONG[q][1] * s.hi
      const fly = total < 160 ? total - 6 : total * 0.93
      const top = apex(fly)
      let left = LONG[q][2]
      for (let t = 0; t < ray.trees.length; t++) {
        const i = ray.trees[t]
        const d = i * CELL
        if (d >= fly - 3) break
        if (d < 8) continue // standing beside or under it
        const u = d / fly
        const kind = m.cells[ray.cell[i]]
        if (4 * top * u * (1 - u) < TREE_TOP[kind]) {
          const stop = left * HIT[kind]
          v += stop * value(ray, i)
          risk[0] += stop
          left -= stop
        }
      }
      // it lands, then runs on into whatever is there
      let end = Math.round(total / CELL)
      for (let i = Math.round(fly / CELL); i <= end; i++) {
        const kind = m.cells[ray.cell[i]]
        if (kind === WATER || kind === BUNKER) { end = i; break }
      }
      v += left * value(ray, end)
      const kind = m.cells[ray.cell[end]]
      if (kind === TREES || kind === TALL) risk[0] += left
      if (kind === WATER) risk[1] += left
      if (kind === BUNKER) risk[2] += left
      if (kind === OUT) risk[3] += left
    }
    return { v, risk }
  }

  const look = (s) => {
    const per = rays.map((r) => one(r, s))
    const out = []
    for (let k = -SIDE; k <= SIDE; k++) {
      let v = 0
      const risk = [0, 0, 0, 0]
      for (let e = -EDGE; e <= EDGE; e++) {
        const x = per[k + half + e]
        const w = SPREAD[e + EDGE]
        v += w * x.v
        for (let i = 0; i < 4; i++) risk[i] += w * x.risk[i]
      }
      // long clubs out of sand or trees rarely come off
      if ((here === BUNKER && s.hi > 140) || ((here === TREES || here === TALL) && s.hi > 180)) v += 0.35
      out.push({ s, k, v, risk })
    }
    return out
  }
  let straight = null
  let best = null
  shots.forEach((s) => {
    look(s).forEach((x) => {
      if (s.plain && x.k === 0) straight = x
      const cost = x.v + Math.abs(x.k) * 0.004
      if (!best || cost < best.cost) { best = x; best.cost = cost }
    })
  })
  const gain = straight.v - best.v
  // Small gains are noise: stay with the plain shot.
  const pick = gain < MARGIN || (best.k === 0 && best.s.c === pc) ? straight : best
  const usual = (pick.s.lo + pick.s.hi) / 2
  const b = rays[pick.k + half].b
  const end = [a[0] + Math.sin(b) * usual, a[1] + Math.cos(b) * usual]
  const turn = pick.k * RAY
  const res = {
    club: pick.s.c.n,
    note: pick.s.plain ? plain.note : '',
    plain: pick === straight,
    turn, // degrees right (+) or left (-) of the flag
    side: Math.round(Math.sin(Math.abs(turn) * RAD) * usual / 5) * 5, // the same in metres where the ball lands
    target: fromMap(m, end), // where it should finish
    left: Math.round(Math.hypot(end[0] - p[0], end[1] - p[1])), // metres to the flag from there
    gain: Math.round(gain * 100) / 100,
    risk: pick.risk.map((x) => Math.round(x * 100) / 100), // [trees, water, sand, out of bounds], share of shots
    why: '',
  }
  if (!res.plain) {
    // the reason is whatever the plain shot would have run into most
    const d = straight.risk.map((x, i) => (x - pick.risk[i]) * [0.75, 1.2, 0.6, 1.7][i])
    let w = 0
    d.forEach((x, i) => { if (x > d[w]) w = i })
    if (d[w] > 0.05) res.why = ['trees', 'water', 'bunkers', 'OB'][w]
    else if (Math.abs(turn) >= 5) res.why = 'hole bends'
    else res.why = 'safer shot'
    res.size = pick.s.hi < straight.s.lo ? -1 : pick.s.lo > straight.s.lo + 8 ? 1 : 0 // a shorter or longer club than the distance asks for
  }
  return res
}

// One short line to show under the club.
export function advice(r) {
  if (!r) return ''
  const aim = Math.abs(r.turn) >= 4 && r.side >= 5 ? 'Aim ' + r.side + ' m ' + (r.turn < 0 ? 'left' : 'right') : ''
  if (r.plain) return 'At the flag'
  const why = r.why === 'hole bends' || r.why === 'safer shot' ? r.why : 'avoid ' + r.why
  return (aim || (r.size < 0 ? 'Play short' : r.size > 0 ? 'Play long' : 'Straight')) + ', ' + why
}

// Bunkers and water in the way of this shot, looking along the aim line.
// reach = metres to the near edge, clear = metres to be past it. danger = the club in hand can finish in it.
export function hazards(o) {
  const { map: m, at, pin, aim, clubs, club, onTee } = o
  if (!m || !at) return []
  const a = toMap(m, at)
  const t = toMap(m, aim || pin)
  const p = toMap(m, pin)
  const toPin = Math.hypot(p[0] - a[0], p[1] - a[1])
  const L = Math.hypot(t[0] - a[0], t[1] - a[1]) || 1
  const ux = (t[0] - a[0]) / L
  const uy = (t[1] - a[1]) / L
  let max = 0
  let cl = null
  clubs.forEach((c) => {
    if (!c.hi || c.off || (c.t && !onTee)) return
    max = Math.max(max, c.hi)
    if (c.n === club) cl = c
  })
  const far = Math.min((max || 200) + 20, toPin + 25)
  const seen = {}
  const out = []
  const where = (i) => {
    const r = Math.floor(i / m.w)
    const x = (i - r * m.w + m.c0 + 0.5) * CELL - a[0]
    const y = (r + m.r0 + 0.5) * CELL - a[1]
    return { s: x * ux + y * uy, d: x * uy - y * ux }
  }
  const inside = (q) => q.s > 3 && q.s <= far && Math.abs(q.d) <= Math.max(12, Math.min(35, 6 + q.s * 0.14))
  for (let i = 0; i < m.cells.length; i++) {
    const kind = m.cells[i]
    if ((kind !== WATER && kind !== BUNKER) || seen[i] || !inside(where(i))) continue
    // gather the cells that touch
    const list = [i]
    seen[i] = 1
    let lo = 1e9
    let hi = 0
    let dl = 1e9
    let dr = -1e9
    for (let j = 0; j < list.length; j++) {
      const q = where(list[j])
      lo = Math.min(lo, q.s)
      hi = Math.max(hi, q.s)
      dl = Math.min(dl, q.d)
      dr = Math.max(dr, q.d)
      const c = list[j] % m.w
      for (let y = -1; y <= 1; y++) {
        for (let x = -1; x <= 1; x++) {
          const k = list[j] + y * m.w + x
          if (c + x < 0 || c + x >= m.w || k < 0 || k >= m.cells.length || seen[k] || m.cells[k] !== kind || !inside(where(k))) continue
          seen[k] = 1
          list.push(k)
        }
      }
    }
    const reach = Math.max(1, Math.round(lo - 2))
    const clear = Math.round(hi + 2)
    const side = dl > 4 ? 'right' : dr < -4 ? 'left' : 'ahead'
    // a topped shot aside, what lies well short of where the ball lands does not matter
    if (toPin > 80 && (clear < 30 || (kind === BUNKER && cl && clear < cl.lo * 0.6))) continue
    const danger = !!cl && clear >= Math.min(cl.lo, toPin) - 10 && reach <= Math.min(cl.hi, toPin) + 10
    out.push({ t: kind === WATER ? 'w' : 'b', reach, clear, side, danger, carry: kind === WATER && side === 'ahead' && clear < toPin })
  }
  return out.sort((x, y) => y.carry - x.carry || y.danger - x.danger || x.reach - y.reach)
}
export const warning = (h) => (h.t === 'w' ? 'Water ' : 'Bunker ') + h.side + ' ' + h.reach + (h.clear - h.reach > 6 ? '-' + h.clear : '')
