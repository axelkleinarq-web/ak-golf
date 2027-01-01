// Shot log: which club, from where, to where. Pure logic, no browser APIs.
// A shot: { c course, h hole, n stroke number, club, a start, b end, d metres, by stroke that ended it, t time, part, out, done }
import { metres } from './core.js'
export const NEED = 5   // measured shots before a club's real distance is used

// The shot still waiting for its end on this hole.
export const open = (shots, c, h) => { const s = shots.filter((x) => x.c === c && x.h === h && !x.done).at(-1); return s && s.by == null ? s : null }

export function close(shot, p) {
  if (!shot || !shot.a || !p || shot.club === 'Putter') return null
  shot.b = p; shot.d = Math.round(metres(shot.a, p))
  return shot.d
}
// Taking strokes back to n: later shots go, and the shot they ended is open again.
export function undo(shots, c, h, n) {
  const mine = (x) => x.c === c && x.h === h && !x.done
  const left = shots.filter((x) => !mine(x) || x.n <= n)
  left.filter((x) => mine(x) && x.by > n).forEach((x) => { delete x.by; delete x.b; delete x.d })
  return left
}
// Counts towards the club's distance: a measured full shot. Under 10 m or over 330 m is a slip or a GPS fault.
export const counts = (x) => x.d >= 10 && x.d <= 330 && !x.part && !x.out
const at = (v, q) => { const i = (v.length - 1) * q, k = Math.floor(i); return v[k] + ((v[k + 1] ?? v[k]) - v[k]) * (i - k) }

// Usual range = the middle half of the shots, after dropping clear mishits (under 60% of the median).
export function stats(shots, club) {
  let v = shots.filter((x) => x.club === club && counts(x)).map((x) => x.d).sort((a, b) => a - b)
  const all = v.length
  if (!all) return null
  v = v.filter((d) => d >= 0.6 * at(v, 0.5))
  const typ = at(v, 0.5)
  return { n: v.length, missed: all - v.length, typ: Math.round(typ), lo: Math.round(Math.min(at(v, 0.25), typ - 5)), hi: Math.round(Math.max(at(v, 0.75), typ + 5)), best: v.at(-1) }
}
export const real = (clubs, shots, on) => !on ? clubs : clubs.map((c) => { const s = stats(shots, c.n); return s && s.n >= NEED ? { ...c, lo: s.lo, hi: s.hi, real: s.n } : c })
