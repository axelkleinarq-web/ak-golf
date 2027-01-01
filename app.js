import * as maplibregl from './vendor/maplibre-gl.mjs'
import * as g from './core.js'
import * as L from './shots.js'
import * as K from './caddie.js'
import { ar, start, stop, reset } from './ar.js'
maplibregl.setWorkerUrl(new URL('./vendor/maplibre-gl-worker.mjs', import.meta.url).href)

const $ = (id) => document.getElementById(id)
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
const pt = (q) => [q[0] / 1e6, q[1] / 1e6]
const lnglat = (p) => [p[1], p[0]]

// ---- Saved on the phone ----
const KEY = 'ak-golf'
const S = Object.assign({ course: 'long-reef-golf-club', hole: 0, clubs: g.DEFAULT_CLUBS, rounds: {}, greens: {}, tee: {}, past: [], shots: [], sel: {}, useReal: true }, JSON.parse(localStorage.getItem(KEY) || '{}'))
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)) } catch { say('This phone is not saving. Private browsing may be on.') } }

let geo = [], cards = null, course = null, hole = null, gps = null, gpsWhy = '', gpsOff = false, watchId = null, pinAt = 'mid', custom = {}, target = null, mode = 'map', practice = false, map = null, mapReady = false, picked = false

// ---- Course data ----
async function unlock(key) {
  try {
    const buf = new Uint8Array(await (await fetch('data/cards.bin')).arrayBuffer())
    const k = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key.trim())), 'AES-GCM', false, ['decrypt'])
    cards = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, k, buf.slice(12))))
    S.key = key.trim(); save()
    return true
  } catch { return false }
}

const hid = () => S.course + ':' + S.hole
const card = () => cards?.[S.course]
const teeName = () => { const t = card()?.t; if (!t) return ''; return t[S.tee[S.course]] ? S.tee[S.course] : Object.keys(t)[0] }
const cardLen = (i) => { const m = card()?.t[teeName()]?.[i]; return m > 40 ? m : 0 }
const par = (i) => card()?.h[i]?.[0] || 0
const clubs = () => L.real(S.clubs, S.shots, S.useReal)
const scores = () => (S.rounds[S.course] ||= [])

// The caddie's map of each hole, with trees. null = none for this course, the plain suggestion is used.
const grids = {}
async function loadGrid(id) {
  if (id in grids || !course.h.some((h) => h.l)) return
  grids[id] = null
  try { const r = await fetch(`data/g/${id}.txt`); if (!r.ok) throw 0; grids[id] = (await r.text()).split('\n'); update(); drawMap() } catch { setTimeout(() => delete grids[id], 30000) }
}
function caddie(at, pin, onTee, plain) {
  const line = grids[S.course]?.[S.hole]
  if (!line || !at || !pin || !plain || hole.mine || !hole.green) return null
  hole.map ||= K.readMap(line)
  hole.field ||= hole.map && K.wayLeft(hole.map, hole.green)
  // thought through again after moving 5 m or when something changed, so the advice does not flicker
  const key = [pin, onTee, S.shots.length, S.useReal, JSON.stringify(S.clubs), plain.club].join()
  if (hole.key !== key || g.metres(hole.from, at) > 5) {
    hole.key = key; hole.from = at
    hole.plan = K.plan({ map: hole.map, field: hole.field, at, pin, green: hole.green, clubs: clubs(), onTee, plain })
  }
  return hole.plan
}

function openCourse(id, h) {
  course = geo.find((c) => c.id === id) || geo.find((c) => c.home === 1)
  S.course = course.id
  course.zones ||= course.z.map((z) => ({ t: z[0], p: z.slice(1).map(pt) }))
  ar.decl = course.d
  loadGrid(course.id)
  openHole(h ?? 0)
}
function openHole(i) {
  const n = course.h.length
  S.hole = (i + n) % n; save()
  const h = course.h[S.hole], mine = S.greens[hid()]
  const line = h.l?.map(pt) || null
  hole = { line: line && (mine ? [...line.slice(0, -1), mine] : line), ring: mine ? null : h.g?.map(pt) || null, green: mine || line?.at(-1) || null, tee: line?.[0] || null, mine: !!mine }
  pinAt = 'mid'; target = null; $('target').hidden = true
  sayUntil = 0; framed = 0; update(); frame(); drawMap()
}

// Where distances are measured from: you, or the tee when you are not at the course.
function here() {
  const ref = hole.green || course.c
  const far = !gps || g.metres(gps.p, ref) > 1500
  if (gps && !far && !practice) return { p: gps.p, sim: false }
  return { p: hole.tee, sim: true, far }
}
function state() {
  const at = here(), r = g.greenRange(hole.green, hole.ring, at.p)
  const pin = custom[hid()] && pinAt === 'custom' ? custom[hid()] : r ? r.pts[pinAt] || hole.green : hole.green
  const strokes = scores()[S.hole] || 0
  const onTee = at.p ? (hole.tee ? g.metres(at.p, hole.tee) < 40 : strokes === 0) : true
  const d = at.p && pin ? g.metres(at.p, pin) : null
  // on the green unless another club is in hand. Once putting, a GPS wobble off the edge does not end it.
  const sel = S.sel[hid()], full = clubs(), putting = at.p && hole.green && L.putts(S.shots, S.course, S.hole) && g.metres(at.p, hole.green) < 25
  const green = !at.sim && (!sel || sel === 'Putter') && !!(sel || putting || g.onGreen(hole.green, hole.ring, at.p))
  const plain = g.suggest(full, d ?? (cardLen(S.hole) || null), onTee), p = green ? null : caddie(at.p, pin, onTee, plain)
  const club = p && !p.plain ? { ...full.find((c) => c.n === p.club), club: p.club, note: K.advice(p) } : plain && p ? { ...plain, note: plain.note || 'at the flag' } : plain
  const aim = p && !p.plain ? p.target : null
  // warnings look along the shot the caddie advises, with the club in hand or the advised one
  const inHand = full.find((c) => c.n === (sel || (aim && p.club)))
  const way = aim ? (g.metres(aim, pin) > 40 ? [at.p, aim, pin] : [at.p, aim]) : hole.line || [at.p, pin]
  const haz = at.p && pin && !green ? g.hazards(course.zones, way, at.p, way.length === 2 ? way[1] : pin, inHand?.hi ? [{ ...inHand, t: 0 }] : full, onTee).map((h) => ({ ...h, ring: course.zones[h.zone].p })) : []
  return { sel, green, aim, left: p?.left, at: at.p, sim: at.sim, far: at.far, r, pin, d, onTee, strokes, haz, ring: hole.ring, club }
}
let now = null
ar.get = () => now || (now = state())

// ---- Screen ----
let sayUntil = 0
function say(t) { $('status').textContent = t; sayUntil = Date.now() + 6000 }
function statusText(s) {
  if (mode === 'ar' && ar.on) {
    if (Math.abs(window.orientation || 0) === 90) return 'Hold the phone upright for AR.'
    if (performance.now() - ar.seen > 3000) return 'No motion signal. Check Settings > Apps > Safari > Motion & Orientation.'
    if (ar.acc > 25 && !ar.locked) return 'Compass is unsure. Move the phone in a figure 8, or use Line up.'
  }
  if (!hole.green) return ''
  if (s.sim) return practice ? 'Practice: as if you stood on the tee' : gps ? 'You are away from this hole. Shown from the tee.' : (gpsWhy || 'Finding you…') + ' Shown from the tee.'
  if (gps.acc > 12) return `GPS within ${Math.round(gps.acc)} m, still settling`
  if (mode === 'ar' && s.d < 30) return 'Very close: trust your eyes, GPS is only good to a few metres.'
  return ''
}
function update() {
  if (!course) return
  const s = (now = state())
  $('course').textContent = course.n.replace(/ \(.*\)/, '').replace(/ (Golf Club|Country Club|Golf Course)\b/, '')
  const [p, si] = card()?.h[S.hole] || []
  $('hinfo').replaceChildren(el('b', { textContent: 'Hole ' + (S.hole + 1) }), [p && 'Par ' + p, si && 'SI ' + si, cardLen(S.hole) && `${teeName()} ${cardLen(S.hole)} m`].filter(Boolean).join(' · '))
  // distances
  const D = $('dist')
  if (s.r) {
    const est = s.r.est ? '~' : ''
    const items = [['front', 'Front', s.r.front, est], ['mid', 'Middle', s.r.mid, ''], ['back', 'Back', s.r.back, est]]
    if (custom[hid()]) items[1] = pinAt === 'custom' ? ['custom', 'Your flag', s.d, ''] : items[1]
    D.replaceChildren(...items.map(([k, t, v, e]) => { const b = el('button', { className: (k === 'mid' || k === 'custom' ? 'mid ' : '') + (pinAt === k ? 'on' : '') }, el('span', { textContent: t }), el('b', { textContent: e + Math.round(v) })); b.onclick = () => { pinAt = k; update(); drawMap() }; b.setAttribute('aria-pressed', pinAt === k); return b }))
  } else {
    const near = gps && g.metres(gps.p, course.c) < 1500
    const t = el('div', { className: 'none', textContent: hole.green ? (gps && !near ? 'You are away from this course. Distances start when you get there.' : 'Waiting for GPS') : 'This green has no position yet. Tap it on the map' + (near ? ', or stand on it and mark it.' : '.') })
    D.replaceChildren(t)
    if (!hole.green && near) { const b = el('button', { className: 'wide', textContent: 'I am on the green' }); b.onclick = markHere; D.append(b) }
  }
  const o = L.open(S.shots, S.course, S.hole), gone = o?.a && !s.sim ? g.metres(o.a, s.at) : 0
  const so = gone >= 10 ? `${o.club || 'Last shot'}: ${Math.round(gone)} m so far` : ''
  const [big, note, small] = s.green ? ['On the green', 'Count your putts with +', 'Chipping? Tap for a club']
    : s.sel ? [s.sel, 'in hand, + when you hit', so || (s.club && s.club.club !== s.sel ? 'Suggested: ' + s.club.club : 'Tap to change')]
    : [s.club ? s.club.club : 'Choose club', s.aim ? s.club.note : 'suggested' + (s.club?.note ? ', ' + s.club.note : s.d == null ? ', by card length' : ''), so || 'Tap to choose your club']
  $('club').replaceChildren(el('b', { textContent: big }), note, el('span', { textContent: small })); $('club').classList.toggle('inhand', !!s.sel && !s.green)
  const tot = g.totals(scores(), course.h.map((_, i) => par(i)))
  $('strokes').replaceChildren(el('b', { textContent: s.strokes }), s.green ? `${L.putts(S.shots, S.course, S.hole)} putts` : tot.holes ? `total ${tot.strokes}` : 'strokes')
  const off = gpsOff && s.sim && !practice && mode === 'map' && !!hole.green
  if (Date.now() > sayUntil) {
    if (off) $('status').replaceChildren('Location is off, so this is from the tee. ', el('u', { textContent: 'Turn on' }))
    else $('status').textContent = statusText(s)
  }
  $('status').className = 'glass' + (off ? ' tap' : '')
  // warnings: only what the next shot can reach or must carry
  const list = s.haz.filter((h) => h.danger || h.carry || h.lying).slice(0, mode === 'ar' ? 3 : 2)
  $('warn').replaceChildren(...list.map((h) => {
    const extra = h.lying ? '' : h.danger && s.club ? `${s.sel || s.club.club} can land there` + (h.carry ? `. Carry ${Math.ceil(h.over)} m` : '') : `Carry ${Math.ceil(h.over)} m to clear it`
    return el('div', { className: 'w ' + (h.t === 'w' ? 'water' : '') }, g.warning(h), extra && mode === 'ar' ? el('small', { textContent: extra }) : '')
  }))
  $('warn').className = mode === 'ar' ? 'low' : ''; $('warn').hidden = ar.aligning || (mode === 'ar' && !ar.on)
  $('align').hidden = !(mode === 'ar' && ar.on && !ar.aligning)
  $('align').textContent = ar.locked ? 'Undo line up' : 'Line up'
  $('me').hidden = $('recenter').hidden = mode === 'ar'
  if (target && !$('target').hidden) targetText()
  // a message or warning grew after the hole was framed: make room, unless the map was moved by hand
  if (framed && mode === 'map' && hudBottom() > framed + 4) frame()
}

// ---- Satellite map ----
let marks = []
function initMap() {
  map = new maplibregl.Map({
    container: 'map', center: lnglat(course.c), zoom: 16, maxZoom: 20.5, attributionControl: false, pitchWithRotate: false,
    style: {
      version: 8, sources: {
        sat: { type: 'raster', tileSize: 128, maxzoom: 19, tiles: ['https://maps.six.nsw.gov.au/arcgis/rest/services/public/NSW_Imagery/MapServer/tile/{z}/{y}/{x}'], attribution: '© NSW Spatial Services · © OpenStreetMap contributors · trees © Meta/WRI' },
        o: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#22382b' } },
        { id: 'sat', type: 'raster', source: 'sat' },
        { id: 'fill', type: 'fill', source: 'o', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'c'], 'fill-opacity': ['get', 'o'] } },
        { id: 'edge', type: 'line', source: 'o', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': ['get', 'c'], 'line-width': 2 } },
        { id: 'path', type: 'line', source: 'o', filter: ['==', ['get', 'k'], 'path'], paint: { 'line-color': '#fff', 'line-width': 2, 'line-dasharray': [2, 2], 'line-opacity': 0.8 } },
        { id: 'shot', type: 'line', source: 'o', filter: ['==', ['get', 'k'], 'shot'], paint: { 'line-color': '#f5ac1c', 'line-width': 3 } },
      ],
    },
  })
  map.addControl(new maplibregl.AttributionControl({ compact: false }))
  map.touchPitch.disable()
  let bad = 0
  map.on('error', (e) => { if (e.sourceId === 'sat' && ++bad === 4) say('Satellite pictures are not loading. Check your signal.') })
  map.on('load', () => { mapReady = true; frame(); drawMap() })
  map.on('moveend', drawMap)
  map.on('movestart', (e) => { if (e.originalEvent) framed = 0 })
  map.on('click', (e) => { target = [e.lngLat.lat, e.lngLat.lng]; $('target').hidden = false; targetText(); drawMap() })
}
// The whole hole on screen, tee at the bottom, flag clear of the messages and warnings above it.
let framed = 0
const hudBottom = () => Math.max(...['status', 'warn'].map((id) => $(id).getBoundingClientRect().bottom), document.querySelector('header').getBoundingClientRect().bottom)
function frame() {
  if (!mapReady || mode !== 'map') return
  framed = hudBottom()
  const from = hole.tee || (gps && !here().sim ? gps.p : null)
  if (!hole.green) return map.jumpTo({ center: lnglat(course.c), zoom: 15.6, bearing: 0 })
  if (!from) return map.jumpTo({ center: lnglat(hole.green), zoom: 17, bearing: 0 })
  const b = new maplibregl.LngLatBounds(lnglat(from), lnglat(from))
  ;(hole.line || []).concat(hole.ring || [hole.green]).forEach((p) => b.extend(lnglat(p)))
  map.fitBounds(b, { bearing: g.bearing(from, hole.green), padding: { top: Math.min(framed + 52, $('map').clientHeight * 0.55), bottom: 44, left: 50, right: 70 }, maxZoom: 18.6, duration: 500 })
}
const F = (type, coordinates, properties) => ({ type: 'Feature', properties, geometry: { type, coordinates } })
const ringLL = (r) => [[...r, r[0]].map(lnglat)]
function mark(p, node, opt = {}) { marks.push(new maplibregl.Marker({ element: node, ...opt }).setLngLat(lnglat(p)).addTo(map)) }
function drawMap() {
  if (!mapReady || mode !== 'map') return
  const s = now || state(), f = []
  const hot = new Set(s.haz.map((h) => h.zone))
  course.zones.forEach((z, i) => f.push(F('Polygon', ringLL(z.p), { c: z.t === 'w' ? '#35a7ff' : '#f5ac1c', o: hot.has(i) ? 0.45 : 0.12 })))
  if (hole.ring) f.push(F('Polygon', ringLL(hole.ring), { c: '#6dff9c', o: 0.25 }))
  if (hole.line) f.push(F('LineString', hole.line.map(lnglat), { k: 'path' }))
  if (s.at && s.pin) f.push(F('LineString', (target ? [s.at, target, s.pin] : s.aim ? [s.at, s.aim, ...(s.left > 30 ? [s.pin] : [])] : [s.at, s.pin]).map(lnglat), { k: 'shot' }))
  map.getSource('o').setData({ type: 'FeatureCollection', features: f })
  marks.forEach((m) => m.remove()); marks = []
  const put = [], me = s.at && map.project(lnglat(s.at)), ring = s.aim && !target && map.project(lnglat(s.aim))
  s.haz.slice(0, 8).forEach((h) => {
    let q = map.project(lnglat(h.at))
    // beside the position dot or the aim ring instead of under it
    const by = [[me, s.at], [ring, s.aim]].find(([m]) => m && Math.abs(m.x - q.x) < 50 && q.y > m.y - 42 && q.y < m.y + 20), close = !!by
    if (close) q = { x: by[0].x - 46, y: by[0].y - 11 }
    if (put.some((o) => Math.abs(o.x - q.x) < 58 && Math.abs(o.y - q.y) < 24)) return
    put.push(q)
    mark(close ? by[1] : h.at, el('div', { className: 'mk ' + (h.t === 'w' ? 'w2' : 'b'), textContent: Math.round(h.reach) + (h.carry ? '–' + Math.ceil(h.over) : '') }), close ? { anchor: 'right', offset: [-18, 0] } : { anchor: 'top' })
  })
  if (s.pin) { const flag = el('div'); flag.innerHTML = '<svg width="30" height="42" viewBox="0 0 30 42"><path d="M4 41V2" stroke="#fff" stroke-width="3"/><path d="M5 2l22 8-22 8z" fill="#f5ac1c" stroke="#10241a"/></svg>'; mark(s.pin, flag, { anchor: 'bottom-left', offset: [-4, 0] }) }
  if (s.aim && !target) mark(s.aim, el('div', { className: 'aim', title: 'Aim here' }))
  if (s.at) mark(s.at, el('div', { className: 'you' + (s.sim ? ' sim' : '') }))
  if (target) mark(target, el('div', { className: 'mk', textContent: '+' }))
}
function targetText() {
  const s = now || state(), t = []
  if (s.at) t.push(el('b', { textContent: Math.round(g.metres(s.at, target)) + ' m' }), ' to here')
  if (s.pin) t.push(s.at ? ', then ' : '', el('b', { textContent: Math.round(g.metres(target, s.pin)) + ' m' }), ' to the flag')
  const c = s.at && g.suggest(clubs(), g.metres(s.at, target), s.onTee)
  if (c) t.push(el('div', { textContent: 'Club: ' + c.club + (c.note ? ', ' + c.note : '') }))
  $('ttext').replaceChildren(...t)
  const onGreen = hole.green && g.metres(target, hole.green) < 45
  $('tset').hidden = !!hole.green && !onGreen
  $('tset').textContent = hole.green ? 'Flag is here' : 'This is the green'
}
function setGreen(p) { S.greens[hid()] = p; save(); openHole(S.hole); say('Green saved for hole ' + (S.hole + 1)) }
function markHere() {
  if (!gps || gps.acc > 15) return say('Waiting for a better GPS signal. Hold still.')
  setGreen(gps.p)
}
$('tset').onclick = () => {
  const p = target; target = null; $('target').hidden = true
  if (hole.green) { custom[hid()] = p; pinAt = 'custom'; update(); drawMap() } else setGreen(p)
}
$('tclose').onclick = () => { target = null; $('target').hidden = true; drawMap() }
$('recenter').onclick = frame
$('me').onclick = () => { const s = state(); if (s.at) map.easeTo({ center: lnglat(s.at), zoom: 18 }); if (s.sim) say(statusText(s) || 'No GPS position yet') }

// ---- AR ----
function setMode(m) {
  mode = m; sayUntil = 0
  document.querySelectorAll('#mode button').forEach((b) => { b.classList.toggle('on', b.dataset.m === m); b.setAttribute('aria-pressed', b.dataset.m === m) })
  $('ar').hidden = m !== 'ar'; $('map').style.visibility = m === 'map' ? '' : 'hidden'; $('target').hidden = m !== 'map' || !target
  if (m === 'map') { stop(); endAlign(); $('arstart').hidden = false }
  update()
  if (m === 'map') drawMap()
}
async function startAR() {
  if (!hole.green) { $('arwhy').textContent = 'This green has no position yet. Mark it on the map first.'; return }
  $('arbtn').disabled = true
  try { await start(); if (mode !== 'ar') return stop(); $('arstart').hidden = true; wake() } catch (e) { $('arwhy').textContent = e.message }
  $('arbtn').disabled = false
  update()
}
const endAlign = () => { ar.aligning = false; $('aligning').hidden = true; update() }
$('arbtn').onclick = startAR
document.querySelectorAll('#mode button').forEach((b) => (b.onclick = () => { if (mode === b.dataset.m) return; setMode(b.dataset.m); if (b.dataset.m === 'ar') startAR() }))
$('align').onclick = () => {
  if (ar.locked) { reset(); return update() }
  if (Math.abs(ar.shown?.turn ?? 180) > 25) return say('Point the phone at the flag first, then tap Line up.')
  ar.locked = ar.aligning = true; $('aligning').hidden = false; update()
}
$('aligndone').onclick = () => { endAlign(); say('Lined up. Do it again if the flag drifts.') }

// ---- Position ----
function watch() {
  if (!navigator.geolocation) { gpsWhy = 'No GPS in this browser.'; return }
  if (watchId != null) navigator.geolocation.clearWatch(watchId)
  watchId = navigator.geolocation.watchPosition((e) => {
    gpsOff = false
    const p = [e.coords.latitude, e.coords.longitude], acc = e.coords.accuracy
    // steady the point while standing still, follow at once when walking
    const k = gps && g.metres(gps.p, p) < Math.max(4, acc) ? 0.35 : 1
    gps = { p: k === 1 ? p : [gps.p[0] + (p[0] - gps.p[0]) * k, gps.p[1] + (p[1] - gps.p[1]) * k], acc, t: Date.now() }
    if (!picked) { picked = true; nearestHole() }
    update(); drawMap()
  }, (e) => {
    gpsOff = e.code === 1
    gpsWhy = gpsOff ? 'Location is off.' : 'No GPS signal yet.'
    update()
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 })
}
$('status').onclick = () => {
  if (!gpsOff) return
  const again = el('button', { className: 'act', textContent: 'Try again' })
  again.onclick = () => { closeSheet(); watch(); say('Looking for your position…') }
  sheet('Turn on location', el('h2', { textContent: '1. For this page' }), el('p', { textContent: 'In Safari, tap the page button at the left end of the address bar, then the … button if you see one, then Website Settings. Set Location to Allow.' }),
    el('h2', { textContent: '2. For Safari' }), el('p', { textContent: 'If it stays off, open the iPhone Settings app: Privacy & Security, Location Services. Turn it on, tap Safari Websites, choose While Using the App and turn on Precise Location.' }), again)
}
// On opening at a course: go to it, and to the hole whose tee you are standing near, unless a round is under way.
function nearestHole() {
  const by = geo.map((c) => [g.metres(gps.p, c.c), c]).sort((a, b) => a[0] - b[0])[0]
  if (by[0] > 1500) return
  if (scores().some(Boolean) && g.metres(gps.p, course.c) < 2500) return
  const t = by[1].h.map((h, i) => [h.l ? g.metres(gps.p, pt(h.l[0])) : 9e9, i]).sort((a, b) => a[0] - b[0])[0]
  openCourse(by[1].id, t[0] < 60 ? t[1] : by[1].id === S.course ? S.hole : 0)
}
let lock = null
async function wake() { try { if (!lock || lock.released) lock = await navigator.wakeLock?.request('screen') } catch {} }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return
  wake()
  if (ar.on) { const was = ar.locked; reset(); endAlign(); $('cam').play().catch(() => {}); if (was) say('Line up again: the phone was asleep.') }
})
document.addEventListener('pointerdown', wake, { once: true })

// ---- Strokes and holes ----
const setStrokes = (n) => { scores()[S.hole] = Math.max(0, n); save(); update(); drawMap() }
// A position good enough to measure with, taken now: after a walk with the phone asleep the last one is old.
function fix() {
  const ok = (p) => g.metres(p, hole.green || course.c) < 1500 ? p : null
  if (practice || !navigator.geolocation) return Promise.resolve(null)
  if (gps && Date.now() - gps.t < 4000 && gps.acc <= 10) return Promise.resolve(ok(gps.p))
  const hole0 = hole
  return new Promise((done) => navigator.geolocation.getCurrentPosition((e) => {
    const p = [e.coords.latitude, e.coords.longitude]
    gps = { p, acc: e.coords.accuracy, t: Date.now() }
    done(e.coords.accuracy <= 25 && g.metres(p, hole0.green || course.c) < 1500 ? p : null)
  }, () => done(gps && Date.now() - gps.t < 15000 && gps.acc <= 25 ? ok(gps.p) : null), { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 }))
}
const went = (shot) => shot?.d >= 10 ? `${shot.club || 'Last shot'} went ${shot.d} m` : ''
// + is the stroke: it ends the last shot here and starts this one here, with the club chosen for it.
// On the green it only counts, apart from one position to finish the shot that got there.
let queue = Promise.resolve()
function hit() {
  const key = hid(), h = hole, n = (scores()[S.hole] || 0) + 1, sel = S.sel[key] || null, o = L.open(S.shots, S.course, S.hole), s = now || state()
  const shot = { c: S.course, h: S.hole, n, club: sel || (s.green ? 'Putter' : null), t: Date.now() }
  S.shots.push(shot); if (o) o.by = n
  delete S.sel[key]
  setStrokes(n)
  const name = () => shot.club === 'Putter' ? `Putt ${L.putts(S.shots, shot.c, shot.h)}` : `Stroke ${n}` + (shot.club ? `: ${shot.club}` : '')
  say(name())
  if (shot.club === 'Putter' && (!o || o.club === 'Putter')) return
  // The position is taken now, but strokes are settled one at a time, as a slow GPS answer can arrive after the next tap.
  const pos = fix()
  queue = queue.then(async () => {
    const p = await pos
    if (!S.shots.includes(shot)) return   // taken back with the minus button meanwhile
    const last = L.before(S.shots, shot), k = L.kind(last, sel, p, s.green || g.onGreen(h.green, h.ring, p)), newest = L.open(S.shots, shot.c, shot.h) === shot
    if (k === 'penalty') {
      S.shots = S.shots.filter((x) => x !== shot)
      if (shot.by == null) delete last.by; else last.by = shot.by
      save(); if (newest) say(`Penalty stroke counted (${n})`)
      return update()
    }
    if (last) { last.by = n; L.close(last, p) }
    if (k === 'putt') shot.club = 'Putter'
    else if (p) {
      shot.a = p
      // clearly less than a full swing to the flag: kept, but not used for the club's distance
      const c = clubs().find((x) => x.n === shot.club)
      if (c?.lo && h.green && g.metres(p, h.green) < 0.85 * c.lo) shot.part = 1
    }
    save()
    if (newest) say([name(), went(last), k === 'putt' ? '' : !p ? (practice || s.far ? 'Not measured: you are not on the hole' : 'GPS too weak to measure this one') : shot.club ? '' : 'No club chosen'].filter(Boolean).join('. '))
    update()
  }).catch(() => {})
}
$('plus').onclick = hit
$('minus').onclick = () => {
  const n = Math.max(0, (scores()[S.hole] || 0) - 1), last = S.shots.filter((x) => x.c === S.course && x.h === S.hole && !x.done && x.n > n).at(-1)
  S.shots = L.undo(S.shots, S.course, S.hole, n)
  if (last?.club && last.club !== 'Putter') S.sel[hid()] = last.club   // put the club back in hand
  setStrokes(n)
}
// Choosing a club counts nothing. It can be changed until + is tapped.
$('club').onclick = () => {
  const s = now || state(), key = hid(), sel = S.sel[key]
  const choose = (n) => { if (n) S.sel[key] = n; else delete S.sel[key]; save(); closeSheet() }
  const grid = el('div', { className: 'grid' }, ...[...clubs(), { n: 'Putter' }].map((c) => {
    const b = el('button', { className: (s.club?.club === c.n ? 'best ' : '') + (sel === c.n ? 'sel' : '') }, el('b', { textContent: c.n }), c.n === 'Putter' ? 'on the green' : c.hi ? `${c.lo} to ${c.hi} m` : 'no distance yet')
    b.onclick = () => choose(c.n)
    return b
  }))
  const kids = [el('p', { className: 'note', textContent: 'Yellow is the suggestion. Change your mind as often as you like: nothing is counted until you tap +. Tap + at your ball as you hit.' }), grid]
  if (sel) { const b = el('button', { className: 'act', textContent: 'No club chosen' }); b.onclick = () => choose(null); kids.push(b) }
  sheet('Which club?', ...kids)
}
$('next').onclick = () => openHole(S.hole + 1)
$('prev').onclick = () => openHole(S.hole - 1)

// ---- Sheets ----
function sheet(title, ...kids) { $('sheet').hidden = false; $('sheethead').firstElementChild.textContent = title; $('sheetbody').replaceChildren(...kids); $('sheetbody').scrollTop = 0 }
const closeSheet = () => { $('sheet').hidden = true; update(); drawMap() }
$('sheetclose').onclick = closeSheet
$('course').onclick = () => {
  const list = el('div'), q = el('input', { placeholder: 'Search courses', type: 'search' })
  q.setAttribute('aria-label', 'Search courses')
  const fill = () => {
    const w = q.value.trim().toLowerCase(), d = (c) => (gps ? g.metres(gps.p, c.c) / 1000 : 0)
    const L = geo.filter((c) => !w || c.n.toLowerCase().includes(w)).sort((a, b) => (a.home || 9) - (b.home || 9) || d(a) - d(b))
    list.replaceChildren(...L.slice(0, 60).map((c) => {
      const m = c.h.filter((h) => h.l).length
      const b = el('button', { className: 'item', textContent: c.n }, el('small', { textContent: [gps && d(c).toFixed(d(c) < 10 ? 1 : 0) + ' km away', c.old ? 'mark the greens yourself' : m === c.h.length ? 'all greens mapped' : m ? `${m} of ${c.h.length} greens mapped` : 'no greens mapped yet'].filter(Boolean).join(' · ') }))
      b.onclick = () => { openCourse(c.id, 0); closeSheet() }
      return b
    }), L.length ? '' : 'No course by that name.')
  }
  q.oninput = fill; fill(); sheet('Choose a course', q, list)
}
$('more').onclick = () => {
  const C = card(), sc = scores(), rows = course.h.map((_, i) => el('tr', {}, ...[i + 1, par(i) || '', C?.h[i][1] || '', cardLen(i) || '', sc[i] || ''].map((v) => el('td', { textContent: v }))))
  const t = g.totals(sc, course.h.map((_, i) => par(i)))
  const table = el('table', {}, el('tr', {}, ...['Hole', 'Par', 'Index', 'Metres', 'Strokes'].map((x) => el('th', { textContent: x }))), ...rows)
  const kids = [el('p', { textContent: t.holes ? `${t.strokes} strokes on ${t.holes} hole${t.holes > 1 ? 's' : ''}` + (cards ? `, ${g.signed(t.diff)} against par` : '') : 'No strokes counted yet.' }), table]
  if (C) {
    const s = el('select'); Object.keys(C.t).forEach((k) => s.append(el('option', { textContent: k + ' tees', value: k, selected: k === teeName() })))
    s.setAttribute('aria-label', 'Tees'); s.onchange = () => { S.tee[S.course] = s.value; save(); $('more').onclick() }
    kids.unshift(s); if (C.x) kids.splice(1, 0, el('p', { className: 'note', textContent: 'This card may be out of date or has conflicting numbers. Check it against the printed one.' }))
  } else kids.push(el('h2', { textContent: 'Unlock the scorecards' }), keyBox())
  const fin = el('button', { className: 'act', textContent: 'Finish round' })
  fin.onclick = () => { if (!t.holes || !confirm('Save this round and start fresh?')) return; S.past.unshift({ d: new Date().toLocaleDateString('en-AU'), n: course.n, s: t.strokes, h: t.holes, x: cards ? g.signed(t.diff) : '', all: sc.slice() }); S.rounds[S.course] = []; S.shots.forEach((x) => { if (x.c === S.course) x.done = 1 }); save(); $('more').onclick() }
  const clubs = el('button', { className: 'act', textContent: 'My clubs' }); clubs.onclick = clubSheet
  const prac = el('button', { className: 'act', textContent: practice ? 'Use my real position' : 'Practise from the tee' }); prac.onclick = () => { practice = !practice; closeSheet() }
  kids.push(fin, clubs, prac)
  if (hole.mine) { const b = el('button', { className: 'act', textContent: 'Remove my green on hole ' + (S.hole + 1) }); b.onclick = () => { if (confirm('Remove the green you marked?')) { delete S.greens[hid()]; save(); openHole(S.hole); closeSheet() } }; kids.push(b) }
  if (S.past.length) kids.push(el('h2', { textContent: 'Past rounds' }), ...S.past.slice(0, 20).map((r) => el('div', { className: 'item', textContent: `${r.s} ${r.x ? '(' + r.x + ')' : ''}` }, el('small', { textContent: `${r.d} · ${r.n} · ${r.h} holes` }))))
  kids.push(el('p', { className: 'note', textContent: 'The caddie looks for trees, water, bunkers and bends, for a golfer around a 28 handicap. It is advice from maps, so trust your eyes first. Distances are straight lines. Wind, slope and lie are not counted. Bunkers and water come from the open map, so one that is not mapped gives no warning.' }), el('p', { className: 'note', textContent: 'Map data © OpenStreetMap contributors, Open Database Licence. Imagery © State of New South Wales (Spatial Services). Heights: Terrain Tiles, SRTM. Trees: High Resolution Canopy Height Maps, Meta and World Resources Institute, CC BY 4.0.' }))
  sheet('Scorecard', ...kids)
}
function keyBox() {
  const i = el('input', { placeholder: 'Paste your access key', autocomplete: 'off', autocapitalize: 'off' }), b = el('button', { className: 'act', textContent: 'Unlock' }), m = el('p', { className: 'note', textContent: 'Par, index and card lengths are private to you. Greens, distances and AR work without the key.' })
  b.onclick = async () => { if (await unlock(i.value)) { closeSheet(); say('Scorecards unlocked') } else m.textContent = 'That key did not work. Copy it again in full.' }
  return el('div', {}, i, b, m)
}
function clubSheet() {
  const rows = S.clubs.map((c, i) => {
    const f = (k) => { const x = el('input', { type: 'number', inputMode: 'numeric', value: c[k] ?? '' }); x.setAttribute('aria-label', `${c.n} ${k === 'lo' ? 'from' : 'to'} metres`); x.onchange = () => { const v = +x.value; S.clubs = S.clubs.map((d, j) => { if (j !== i) return d; const e = { ...d }; if (v > 0) e[k] = v; else delete e[k]; return e }); save() }; return el('td', {}, x) }
    const st = L.stats(S.shots, c.n), name = el('button', { className: 'club' }, c.n, el('small', { textContent: st ? `real: ${st.n >= L.NEED ? `${st.lo} to ${st.hi}` : `about ${st.typ}`} m, ${st.n} shot${st.n > 1 ? 's' : ''}` : 'no shots yet' }))
    name.onclick = () => shotSheet(c.n)
    return el('tr', {}, el('td', {}, name), f('lo'), f('hi'))
  })
  const use = el('input', { type: 'checkbox', checked: S.useReal }); use.onchange = () => { S.useReal = use.checked; save() }
  const out = el('button', { className: 'act', textContent: 'Share my shots' }); out.onclick = shareShots
  sheet('My clubs', el('label', { className: 'check' }, use, `Suggest clubs from my real distances once a club has ${L.NEED} measured shots`),
    el('p', { className: 'note', textContent: 'From and To are the ranges you set, in metres. Tap a club to see its shots.' }),
    el('table', {}, el('tr', {}, ...['Club', 'From', 'To'].map((x) => el('th', { textContent: x }))), ...rows), out,
    el('p', { className: 'note', textContent: 'Shots are kept on this phone only. Always open the app the same way: the Home Screen icon and a Safari tab keep separate records. The icon is the safer one, because Safari can clear a tab\'s records after 7 days without use.' }))
}
function shotSheet(club) {
  const list = S.shots.filter((x) => x.club === club && x.d != null).reverse(), st = L.stats(S.shots, club)
  const back = el('button', { className: 'act', textContent: 'Back to my clubs' }); back.onclick = clubSheet
  sheet(club, el('p', { textContent: st ? `Typical ${st.typ} m, best ${st.best} m, from ${st.n} full shot${st.n > 1 ? 's' : ''}.` + (st.missed ? ` ${st.missed} mishit${st.missed > 1 ? 's' : ''} left out.` : '') : 'No full shots measured yet.' }),
    ...list.slice(0, 100).map((x) => {
      const b = el('button', { className: 'act', textContent: x.out ? 'Count it' : 'Leave out' })
      b.onclick = () => { if (x.out) delete x.out; else x.out = 1; save(); shotSheet(club) }
      return el('div', { className: 'item shot' }, el('div', {}, el('b', { textContent: x.d + ' m' }), el('small', { textContent: `${new Date(x.t).toLocaleDateString('en-AU')} · ${geo.find((c) => c.id === x.c)?.n || ''} hole ${x.h + 1}` + (x.part ? ' · part swing, not counted' : x.out ? ' · left out' : L.counts(x) ? '' : ' · not counted') })), x.part || (!x.out && !L.counts(x)) ? '' : b)
    }), back)
}
async function shareShots() {
  const text = ['date,course,hole,stroke,club,metres,counted'].concat(S.shots.filter((x) => x.d != null).map((x) => [new Date(x.t).toLocaleDateString('en-CA'), x.c, x.h + 1, x.n, x.club || '', x.d, L.counts(x) ? 'yes' : 'no'].join(','))).join('\n')
  try { if (navigator.share) await navigator.share({ title: 'AK Golf shots', text }); else { await navigator.clipboard.writeText(text); alert('Shots copied.') } } catch (e) { if (e.name !== 'AbortError') alert('Sharing did not work on this phone.') }
}

// ---- Start ----
const hash = new URLSearchParams(location.hash.slice(1)).get('key')
geo = await (await fetch('data/geo.json')).json()
if (hash || S.key) await unlock(hash || S.key)
openCourse(S.course, S.hole)
setMode('map')
initMap()
watch()
setInterval(() => { update() }, 1000)
navigator.storage?.persist?.().catch(() => {})
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {})
export const debug = { ar, state: () => now }
