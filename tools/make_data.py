"""Builds the web app's data. Needs: pip install pyarrow shapely numpy pygeomag cryptography
Usage: python3 make_data.py nsw_golf.sqlite <folder with holes.jsonl, nodes.npz, lu.parquet, water.parquet> <secret key text>
data/geo.json   open: names, positions, hole lines, greens, bunkers, water (c) OpenStreetMap contributors, ODbL
data/cards.bin  encrypted: par, stroke index and tee distances (club and Golf NSW copyright, personal use only)
"""
import sqlite3, sys, json, os, re, math, collections, hashlib
import numpy as np, pyarrow.parquet as pq, shapely
from shapely import from_wkb
from shapely.geometry import LineString, Point, Polygon
from shapely.strtree import STRtree
from shapely import affinity
from pygeomag import GeoMag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
db, src, key = sys.argv[1:4]
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')
c = sqlite3.connect(f'file:{db}?mode=ro', uri=True)
HOME = ['long-reef-golf-club', 'wakehurst-golf-club', 'newgreens-chatswood-golf-club']
OLD_MAP = {'newgreens-chatswood-golf-club'}   # the open map still shows the layout before the rebuild
KY = 110900
z = np.load(f'{src}/nodes.npz'); N = {int(i): (a, b) for i, a, b in zip(z['i'], z['la'], z['lo'])}
want = {r[0] for r in c.execute('select osm_way from hole where osm_way is not null')}
W = {}
for l in open(f'{src}/holes.jsonl'):
    i, t, r = json.loads(l)
    if i in want: W[i] = [N[n] for n in r if n in N]
greens, haz = [], []
for r in pq.read_table(f'{src}/lu.parquet').to_pylist():
    if r['class'] == 'green': greens.append(from_wkb(r['geometry']))
    elif r['class'] == 'bunker': haz.append(('b', 0, from_wkb(r['geometry'])))
    elif 'water_hazard' in r['class']: haz.append(('w', 0, from_wkb(r['geometry'])))
LINES = {'river', 'stream', 'canal', 'drain', 'ditch', 'tidal_channel'}
POLY = {'water', 'pond', 'reservoir', 'basin', 'lake', 'oxbow', 'lagoon', 'river', 'canal', 'stream', 'fishpond', 'salt_pond', 'tidal_channel'}
for r in pq.read_table(f'{src}/water.parquet').to_pylist():
    g = from_wkb(r['geometry'])
    if g.geom_type in ('Polygon', 'MultiPolygon'):
        if r['class'] in POLY: haz.append(('w', 0, g))
    elif r['class'] in LINES: haz.append(('w', 1, g))
gt, ht = STRtree(greens), STRtree([h[2] for h in haz])
gm = GeoMag()
rd = lambda v: [int(round(v[0] * 1e6)), int(round(v[1] * 1e6))]
def ring(poly): return [rd((la, lo)) for lo, la in list(poly.exterior.coords)[:-1]]
def polys(g): return [p for p in (g.geoms if hasattr(g, 'geoms') else [g]) if p.geom_type == 'Polygon' and not p.is_empty]
geo, cards, st = [], {}, collections.Counter()
for cid, name, lat, lon, conf, note in c.execute('select id,name,lat,lon,confidence,note from course where default_tee is not null order by name').fetchall():
    H, K, lines, pts = [], [], [], []
    rows = c.execute('select hole,par,si_men,green_lat,green_lon,tee_lat,tee_lon,osm_way from hole where course_id=? order by hole', (cid,)).fetchall()
    tees = {}
    for tid, label, d in c.execute('select id,label,is_default from tee where course_id=? order by is_default desc,total_m desc', (cid,)):
        ds = dict(c.execute('select hole,metres from tee_distance where tee_id=?', (tid,)))
        tees[label] = [ds.get(r[0]) or 0 for r in rows]
    for n, par, si, gla, glo, tla, tlo, way in rows:
        h = {}
        if gla is not None and cid not in OLD_MAP:
            p = W.get(way) or [(tla, tlo), (gla, glo)]
            d = lambda a: math.hypot(a[0] - gla, (a[1] - glo) * .83)
            if d(p[0]) < d(p[-1]): p = p[::-1]
            p = p[:-1] + [(gla, glo)]
            h['l'] = [rd(q) for q in p]
            q = Point(glo, gla); best = None
            for i in gt.query(q.buffer(.0006)):
                dd = greens[i].distance(q)
                if dd < .0003 and (best is None or dd < best[0]): best = (dd, greens[i])
            if best:
                g = max(polys(best[1]) or [None], key=lambda x: x.area)
                if g is not None: h['g'] = ring(g.simplify(3e-6)); st['green shapes'] += 1
            lines.append(LineString([(b, a) for a, b in p])); pts.append((gla, glo)); st['holes'] += 1
        H.append(h); K.append([par or 0, si or 0])
    if lat is None and pts: lat, lon = (sum(p[i] for p in pts) / len(pts) for i in (0, 1))
    if lat is None: st['no position'] += 1; continue
    hz = []
    if lines:
        k = math.cos(math.radians(lat)); f = lambda g: affinity.scale(g, 111320 * k, KY, origin=(0, 0)); u = lambda g: affinity.scale(g, 1 / (111320 * k), 1 / KY, origin=(0, 0))
        zone = shapely.union_all([f(l).buffer(120) for l in lines]); near = shapely.union_all([f(l).buffer(60) for l in lines])
        water, bunk = [], []
        for i in ht.query(u(zone)):
            t, line, g = haz[i]
            g = shapely.make_valid(f(g))
            if not g.intersects(near): continue
            g = g.buffer(1.5, quad_segs=1) if line else g
            (water if t == 'w' else bunk).append(g.intersection(zone) if t == 'w' else g)
        green = shapely.union_all([shapely.make_valid(f(greens[i])) for i in gt.query(u(zone))])
        for t, g in [('w', shapely.union_all(water))] + [('b', b) for b in bunk]:
            for p in polys(g):
                if p.area < 6: continue
                if t == 'w' and p.intersection(green).area > .5 * p.area: continue
                hz.append([t] + ring(u(p.simplify(.7)))); st[t] += 1
    e = {'id': cid, 'n': name, 'c': [round(lat, 5), round(lon, 5)], 'd': round(gm.calculate(glat=lat, glon=lon, alt=0, time=2027.0).d, 1), 'h': H, 'z': hz}
    if cid in HOME: e['home'] = HOME.index(cid) + 1
    if cid in OLD_MAP: e['old'] = 1
    geo.append(e); cards[cid] = {'h': K, 't': tees, 'x': 1 if conf.startswith('D') else 0}
    if cid in HOME: print(name, len(H), 'holes', sum('l' in h for h in H), 'mapped', collections.Counter(q[0] for q in hz), 'declination', e['d'])
json.dump(geo, open(f'{out}/geo.json', 'w'), separators=(',', ':'), ensure_ascii=False)
iv = os.urandom(12)
open(f'{out}/cards.bin', 'wb').write(iv + AESGCM(hashlib.sha256(key.encode()).digest()).encrypt(iv, json.dumps(cards, separators=(',', ':')).encode(), None))
print(len(geo), 'courses', dict(st), {f: os.path.getsize(f'{out}/{f}') for f in os.listdir(out)})
