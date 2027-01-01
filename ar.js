// Camera view: draws the flag, green and hazards where they really are.
import * as g from './core.js'
import { height } from './elev.js'
const $ = (id) => document.getElementById(id)
const EYE = 1.6
// Long-side field of view of an iPhone's main camera in video, about 65 degrees across models.
const FOV = 65

export const ar = { on: false, R: null, yaw: null, pitch: 0, acc: null, locked: false, aligning: false, seen: 0, get: null, decl: 0, sim: null }
let n = 0, stream = null, raf = 0

function onOrient(e) {
  if (e.beta == null) return
  ar.seen = performance.now()
  const R = g.rotation(e.alpha || 0, e.beta, e.gamma)
  // light smoothing, so labels do not shake
  ar.R = ar.R ? R.map((r, i) => r.map((v, j) => v * 0.55 + ar.R[i][j] * 0.45)) : R
  let h = null
  if (typeof e.webkitCompassHeading === 'number') {
    ar.acc = e.webkitCompassAccuracy
    if (ar.acc >= 0) h = e.webkitCompassHeading
  } else if (e.absolute || e.type === 'deviceorientationabsolute') h = g.refHeading(R)
  if (h == null || ar.locked) return
  // compass gives magnetic north; maps use true north. The compass only steers slowly, the gyro does the quick part.
  const want = h + ar.decl - g.refHeading(R)
  const k = ar.yaw == null ? 1 : Math.max(0.02, 1 / (n + 1))
  ar.yaw = ar.yaw == null ? want : ar.yaw + g.wrap(want - ar.yaw) * k
  n++
}

export async function start() {
  // Both prompts must come from the tap itself, motion first.
  const D = window.DeviceOrientationEvent
  if (!D) throw new Error('This browser has no motion sensors. Open the app on your iPhone.')
  if (D.requestPermission) {
    let a
    try { a = await D.requestPermission() } catch { a = 'denied' }
    if (a !== 'granted') throw new Error('Motion access is off. Close this tab fully, open the app again and tap Allow.')
  }
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('The camera only works on the secure (https) address of the app.')
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } })
  } catch (e) {
    throw new Error(e.name === 'NotAllowedError' ? 'Camera access is off. In Safari tap the page menu left of the address, then Website Settings, and set Camera to Allow.' : 'The camera could not start. Close other apps using it and try again.')
  }
  $('cam').srcObject = stream
  await $('cam').play().catch(() => {})
  reset()
  window.addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', onOrient)
  ar.on = true
  ar.seen = performance.now()
  cancelAnimationFrame(raf)
  draw()
}
export function stop() {
  ar.on = false
  cancelAnimationFrame(raf)
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
  window.removeEventListener('deviceorientation', onOrient)
  window.removeEventListener('deviceorientationabsolute', onOrient)
}
export function reset() { n = 0; ar.yaw = null; ar.pitch = 0; ar.locked = false; ar.R = null }

function focal(W, H) {
  const v = $('cam'), vw = v.videoWidth || W, vh = v.videoHeight || H
  const k = Math.max(W / vw, H / vh)
  return (Math.max(vw, vh) * k) / 2 / Math.tan((FOV * Math.PI) / 360)
}

// Dragging while lining up moves everything with the finger.
let last = null
$('over').addEventListener('pointerdown', (e) => { if (ar.aligning) { last = [e.clientX, e.clientY]; $('over').setPointerCapture(e.pointerId) } })
$('over').addEventListener('pointermove', (e) => {
  if (!last || !ar.aligning || ar.yaw == null) return
  const f = focal($('over').clientWidth, $('over').clientHeight), deg = 180 / Math.PI
  ar.yaw -= Math.atan((e.clientX - last[0]) / f) * deg
  ar.pitch = Math.max(-20, Math.min(20, ar.pitch - Math.atan((e.clientY - last[1]) / f) * deg))
  last = [e.clientX, e.clientY]
})
for (const t of ['pointerup', 'pointercancel']) $('over').addEventListener(t, () => (last = null))

const C = { flag: '#f5ac1c', b: '#f5ac1c', w: '#1490f0', dark: 'rgba(12,34,23,.9)' }
function pill(c, x, y, text, bg, fg, size = 15) {
  c.font = `700 ${size}px -apple-system,system-ui,sans-serif`
  const w = c.measureText(text).width + 16, h = size + 11
  c.fillStyle = bg
  c.beginPath(); c.roundRect(x - w / 2, y - h, w, h, 8); c.fill()
  c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, x, y - h / 2 + 1)
  return { x0: x - w / 2, x1: x + w / 2, y0: y - h, y1: y }
}

export function draw() {
  if (!ar.on) return
  raf = requestAnimationFrame(draw)
  const cv = $('over'), W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(3, devicePixelRatio || 1)
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr) }
  const c = cv.getContext('2d')
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H)
  const s = ar.get()
  ar.shown = null
  if (!s.at || !s.pin || !ar.R || ar.yaw == null) return
  const f = focal(W, H), base = height(s.at)
  // Ground height counts fully from 100 m out; close in, the height map is too coarse to help.
  const see = (p, up = 0) => {
    const v = g.xy(s.at, p), d = Math.hypot(...v), h = base == null ? null : height(p)
    const z = h == null ? 0 : (h - base) * Math.min(1, d / 100)
    const q = g.project(ar.R, ar.yaw, ar.pitch, f, [v[0], v[1], z - EYE + up])
    return q && [W / 2 + q[0], H / 2 + q[1]]
  }
  const shape = (ring, fill, line) => {
    const q = ring.map((p) => see(p))
    if (q.includes(null)) return
    c.beginPath(); q.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p))); c.closePath()
    c.fillStyle = fill; c.fill(); c.lineWidth = 2; c.strokeStyle = line; c.stroke()
  }
  if (s.ring) shape(s.ring, 'rgba(70,220,120,.35)', '#7dffa8')
  const boxes = [], labels = [], foot = see(s.pin), top = see(s.pin, 2.3)
  // hazards: nearest danger first, labels lifted so they do not cover each other
  s.haz.filter((h) => h.danger || h.carry).slice(0, 3).forEach((h) => {
    if (h.t === 'b' && h.ring.length < 60) shape(h.ring, 'rgba(245,172,28,.4)', C.b)
    const p = see(h.at)
    if (!p || p[0] < -20 || p[0] > W + 20) return
    const text = (h.t === 'w' ? 'Water ' : 'Bunker ') + Math.round(h.reach) + (h.clear - h.reach > 3 ? '–' + Math.round(h.clear) : '') + ' m'
    let y = Math.min(p[1] - 24, H - 90)
    // keep clear of the flag pole and the screen edges
    const w = 74
    let x = p[0]
    if (foot && Math.abs(x - foot[0]) < w + 8) { const go = x < foot[0] ? -1 : 1, t = foot[0] + go * (w + 8); x = t < w || t > W - w ? foot[0] - go * (w + 8) : t }
    x = Math.max(w + 4, Math.min(W - w - 4, x))
    for (let i = 0; i < 12 && boxes.some((b) => x + w > b.x0 && x - w < b.x1 && y > b.y0 - 3 && y - 26 < b.y1 + 3); i++) y -= 14
    if (y < 140) return   // no room left under the top bar
    c.strokeStyle = h.t === 'w' ? C.w : C.b; c.lineWidth = h.danger ? 3 : 1.5
    c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(x, y); c.stroke()
    const put = () => pill(c, x, y, text, h.t === 'w' ? '#0b66b0' : h.danger ? C.b : 'rgba(255,226,160,.95)', h.t === 'w' ? '#fff' : '#10241a', h.danger ? 15 : 13)
    boxes.push(put())
    labels.push(put)
  })
  labels.forEach((f) => f())
  // where the caddie says to aim, when that is not the flag
  const aim = s.aim && see(s.aim)
  if (aim && aim[0] > 0 && aim[0] < W) {
    c.strokeStyle = '#0c2217'; c.lineWidth = 8; c.beginPath(); c.ellipse(aim[0], aim[1], 30, 11, 0, 0, 7); c.stroke()
    c.strokeStyle = '#7dffa8'; c.lineWidth = 4; c.beginPath(); c.ellipse(aim[0], aim[1], 30, 11, 0, 0, 7); c.stroke()
    pill(c, Math.max(60, Math.min(W - 60, aim[0])), aim[1] + 48, 'Aim here ' + Math.round(Math.hypot(...g.xy(s.at, s.aim))) + ' m', '#7dffa8', '#10241a', 16)
  }
  // flag: real size when close, never smaller than readable
  const v = g.xy(s.at, s.pin), az = (Math.atan2(v[0], v[1]) * 180) / Math.PI
  const turn = g.wrap(az - (g.camHeading(ar.R) + ar.yaw))
  ar.shown = { foot, turn, W, H }
  const label = Math.round(Math.hypot(...v)) + ' m'
  if (foot && foot[0] > 0 && foot[0] < W) {
    const len = Math.max(110, top ? foot[1] - top[1] : 0), y = foot[1] - len
    c.lineCap = 'round'
    c.strokeStyle = 'rgba(0,0,0,.55)'; c.lineWidth = 7; c.beginPath(); c.moveTo(foot[0], foot[1]); c.lineTo(foot[0], y); c.stroke()
    c.strokeStyle = '#fff'; c.lineWidth = 4; c.beginPath(); c.moveTo(foot[0], foot[1]); c.lineTo(foot[0], y); c.stroke()
    c.fillStyle = C.flag; c.beginPath(); c.moveTo(foot[0] + 2, y); c.lineTo(foot[0] + 40, y + 13); c.lineTo(foot[0] + 2, y + 27); c.closePath(); c.fill()
    pill(c, Math.max(50, Math.min(W - 50, foot[0])), Math.max(100, y - 8), label, C.dark, '#fff', 26)
  } else {
    const right = turn > 0, x = right ? W - 30 : 30, y = H * 0.55
    c.fillStyle = C.flag; c.beginPath(); c.moveTo(x + (right ? 18 : -18), y); c.lineTo(x - (right ? 10 : -10), y - 24); c.lineTo(x - (right ? 10 : -10), y + 24); c.closePath(); c.fill()
    pill(c, right ? W - 84 : 84, y + 62, 'Flag ' + label, C.dark, '#fff', 17)
  }
}
