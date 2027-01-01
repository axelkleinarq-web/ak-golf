import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as g from '../core.js'
import * as K from '../caddie.js'
import * as L from '../shots.js'
const near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m}: ${a} vs ${b}`)
const C = g.DEFAULT_CLUBS, O = [-33.77, 151.24]
const at = (e, n) => g.ll(O, [e, n]), box = (e, n, w, h) => [at(e - w, n - h), at(e + w, n - h), at(e + w, n + h), at(e - w, n + h)]
near(g.metres(O, at(30, 40)), 50, 0.01, 'metres'); near(g.bearing(O, at(-10, 0)), 270, 0.01, 'bearing')
// green depth on the line of sight
const r = g.greenRange(at(0, 150), box(0, 150, 10, 12), O); near(r.front, 138, 0.1, 'front'); near(r.back, 162, 0.1, 'back'); assert.equal(r.est, false)
assert.equal(g.greenRange(at(0, 150), null, O).est, true)
// hazards
const hz = (z, pin = at(0, 170), tee = false, line = [O, pin]) => g.hazards(z, line, O, pin, C, tee)
let h = hz([{ t: 'b', p: box(15, 165, 4, 5) }]); assert.equal(h.length, 1); assert.equal(h[0].side, 'right'); assert.ok(h[0].danger); near(h[0].reach, 160.4, 0.6, 'reach')
h = hz([{ t: 'b', p: box(-15, 165, 4, 5) }]); assert.equal(h[0].side, 'left')
h = hz([{ t: 'w', p: box(0, 60, 30, 10) }]); assert.equal(h[0].side, 'ahead'); assert.ok(h[0].carry && !h[0].danger)
near(h[0].reach, 50, 0.3, 'water reach')
assert.equal(hz([{ t: 'b', p: box(70, 165, 4, 5) }]).length, 0, 'far off line')
assert.equal(hz([{ t: 'b', p: box(0, -40, 4, 5) }]).length, 0, 'behind')
assert.equal(hz([{ t: 'b', p: box(0, 300, 4, 5) }], at(0, 400)).length, 0, 'out of reach')
assert.ok(hz([{ t: 'b', p: box(0, 0, 5, 5) }])[0].lying)
// a short creek that bends beside the line is one warning; the carry is to the far side of the crossing
h = hz([{ t: 'w', p: [at(-20, 100), at(-14, 100), at(-14, 140), at(20, 140), at(20, 146), at(-20, 146)] }], at(0, 300)); assert.equal(h.length, 1); near(h[0].over, 146.4, 1, 'carry'); assert.ok(h[0].reach < 105)
// dogleg: hazard at the corner counts, one on the straight line to the green does not
const bend = [O, at(0, 200), at(150, 300)]
assert.equal(hz([{ t: 'b', p: box(5, 205, 4, 4) }], at(150, 300), true, bend).length, 1)
assert.equal(hz([{ t: 'b', p: box(90, 180, 4, 4) }], at(150, 300), true, bend).length, 0)
// orientation: upright phone (beta 90), sensor frame aligned with north. alpha 0 looks north, alpha 270 looks east
near(g.wrap(g.camHeading(g.rotation(0, 90, 0))), 0, 1e-6, 'north'); near(g.wrap(g.camHeading(g.rotation(270, 90, 0)) - 90), 0, 1e-6, 'east')
for (const b of [20, 60, 90, 110]) near(g.wrap(g.refHeading(g.rotation(270, b, 0)) - 90), 0, 1e-6, 'ref ' + b)
near(g.camPitch(g.rotation(0, 100, 0)), 10, 1e-6, 'tilted back looks up'); near(g.camPitch(g.rotation(0, 80, 0)), -10, 1e-6, 'down')
// projection: object 10 deg right of centre lands right; higher lands up
const R = g.rotation(270, 90, 0), T = Math.tan(10 * Math.PI / 180)
let p = g.project(R, 0, 0, 1000, [100, -100 * T, 0]); near(p[0], 1000 * T, 0.01, 'right'); near(p[1], 0, 1e-6, 'level')
p = g.project(R, 0, 0, 1000, [100, 0, 10]); near(p[1], -100, 0.01, 'up'); assert.equal(g.project(R, 0, 0, 1000, [-100, 0, 0]), null)
// arbitrary sensor zero: sensor says 0 but the phone truly faces 90
p = g.project(g.rotation(0, 90, 0), 90, 0, 1000, [100, 0, 0]); near(p[0], 0, 1e-6, 'yaw offset')
p = g.project(R, 0, 5, 1000, [100, 0, 0]); near(p[1], -1000 * Math.tan(5 * Math.PI / 180), 0.01, 'pitch offset')
// shot log
{
  const c = 'x', H = 0; let s = [{ c, h: H, n: 1, club: 'Driver', a: O }, { c, h: H, n: 2, club: '7 iron', a: at(0, 220) }]
  s[0].by = 2; assert.equal(L.close(s[0], at(0, 220)), 220); assert.equal(L.open(s, c, H), s[1])
  s = L.undo(s, c, H, 1); assert.equal(s.length, 1); assert.equal(s[0].d, undefined); assert.equal(L.open(s, c, H), s[0])
  assert.equal(L.close({ club: 'Putter', a: O }, at(0, 9)), null)
  const sh = (d, o = {}) => ({ club: '3 iron', d, ...o }), some = [180, 184, 190, 176].map((d) => sh(d))
  assert.equal(L.real(C, some, true).find((x) => x.n === '3 iron').hi, undefined, 'too few shots')
  const more = [...some, sh(188), sh(60), sh(90, { part: 1 }), sh(250, { out: 1 }), sh(900)], st = L.stats(more, '3 iron')
  assert.deepEqual([st.n, st.missed, st.typ, st.lo, st.hi, st.best], [5, 1, 184, 179, 189, 190])
  assert.equal(g.suggest(L.real(C, more, true), 185, false).club, '3 iron'); assert.notEqual(g.suggest(L.real(C, more, false), 185, false).club, '3 iron')
}
// the green, and what + means
{
  const R = box(0, 0, 10, 12)
  assert.ok(g.onGreen(O, R, at(5, 5)) && g.onGreen(O, R, at(12.5, 0)) && !g.onGreen(O, R, at(16, 0)) && g.onGreen(O, null, at(11, 0)) && !g.onGreen(null, null, O))
  const o = { a: O, club: 'Driver' }
  assert.equal(L.kind(o, null, at(0, 4), false), 'penalty'); assert.equal(L.kind(o, 'Driver', at(0, 4), false), 'shot', 'replayed from the tee')
  assert.equal(L.kind(o, null, at(0, 200), false), 'shot'); assert.equal(L.kind(o, null, at(0, 4), true), 'putt'); assert.equal(L.kind(o, '9 iron', at(0, 90), true), 'shot', 'chip with a club in hand')
  assert.equal(L.kind(o, null, null, false), 'shot', 'no GPS')
}
// the caddie, on holes from the real maps
{
  const geo = JSON.parse(fs.readFileSync(new URL('../data/geo.json', import.meta.url)))
  const ask = (id, i) => { const l = geo.find((c) => c.id === id).h[i].l.map((q) => [q[0] / 1e6, q[1] / 1e6]), pin = l.at(-1), m = K.readMap(fs.readFileSync(new URL(`../data/g/${id}.txt`, import.meta.url), 'utf8').split('\n')[i]); return K.plan({ map: m, field: K.wayLeft(m, pin), at: l[0], pin, green: pin, clubs: C, onTee: true, plain: g.suggest(C, g.metres(l[0], pin), true) }) }
  assert.equal(K.advice(ask('long-reef-golf-club', 1)), 'At the flag')
  const five = ask('long-reef-golf-club', 4); assert.equal(five.club, '3 hybrid'); assert.match(K.advice(five), /right, avoid water/)
}
// real data: every mapped hole's card length should be near its drawn length; hazards from each home tee
const geo = JSON.parse(fs.readFileSync(new URL('../data/geo.json', import.meta.url)))
for (const id of ['long-reef-golf-club', 'wakehurst-golf-club']) {
  const c = geo.find((x) => x.id === id), Z = c.z.map((z) => ({ t: z[0], p: z.slice(1).map((q) => [q[0] / 1e6, q[1] / 1e6]) }))
  console.log(c.n)
  c.h.forEach((h, i) => {
    const l = h.l.map((q) => [q[0] / 1e6, q[1] / 1e6]), pin = l.at(-1), s = g.suggest(C, g.metres(l[0], pin), true)
    assert.ok(h.g?.length > 3)
    console.log(i + 1, Math.round(g.metres(l[0], pin)), s.club, s.note, '|', g.hazards(Z, l, l[0], pin, C, true).map((x) => (x.danger ? '!' : '') + (x.carry ? '^' : '') + g.warning(x)).join('; '))
  })
}
console.log('ok')
