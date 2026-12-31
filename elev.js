// Ground height in metres from the open Terrain Tiles on AWS (SRTM, about 30 m detail: good for slopes, not for bumps).
const Z = 13, tiles = {}
function load(x, y) {
  const k = x + '/' + y
  if (tiles[k]) return tiles[k]
  const t = (tiles[k] = { data: null })
  const im = new Image()
  im.crossOrigin = 'anonymous'
  im.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); t.data = g.getImageData(0, 0, 256, 256).data }
  im.onerror = () => setTimeout(() => delete tiles[k], 20000)
  im.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`
  return t
}
function px(X, Y) {
  const t = load(X >> 8, Y >> 8)
  if (!t.data) return null
  const i = ((Y & 255) * 256 + (X & 255)) * 4
  return t.data[i] * 256 + t.data[i + 1] + t.data[i + 2] / 256 - 32768
}
export function height(p) {
  const n = 256 * 2 ** Z, s = Math.sin((p[0] * Math.PI) / 180)
  const X = ((p[1] + 180) / 360) * n - 0.5, Y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - 0.5
  const x = Math.floor(X), y = Math.floor(Y), a = X - x, b = Y - y
  const v = [px(x, y), px(x + 1, y), px(x, y + 1), px(x + 1, y + 1)]
  if (v.includes(null)) return null
  return (v[0] * (1 - a) + v[1] * a) * (1 - b) + (v[2] * (1 - a) + v[3] * a) * b
}
