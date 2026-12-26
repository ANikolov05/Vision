"""Прави истинската околност на зала от въздушна снимка, сгради и пътища.

    python3 -I tools/surroundings/build.py tools/surroundings/arena-8888.json \
        --near СНИМКА_ОТБЛИЗО --far СНИМКА_ОТДАЛЕЧ --geo ДИРЕКТОРИЯ_ОТ_fetch.py

Резултат: public/catalog/surroundings/<id>/ (файлове с хеш в името) и data/surroundings/<id>.json,
който скриптът на залата слага във `venue.exterior.surroundings`. Размерът на снимките няма значение:
важно е да покриват квадратите от настройката. Настройките са обяснени в README.md.
"""

import argparse
import hashlib
import io
import json
import subprocess
import warnings
from pathlib import Path

import numpy as np
import shapely
from PIL import Image, ImageDraw
from pyproj import Transformer
from scipy import ndimage as nd
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Point, Polygon, box, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
Image.MAX_IMAGE_PIXELS = None
warnings.filterwarnings("ignore", category=DeprecationWarning)
rng = np.random.default_rng(1)


# Координати: „местни“ са метрите на залата (x по дългата ос, z надясно от нея, гледано отгоре).


class Frame:
    def __init__(self, cfg):
        a = np.radians(cfg["turn"])
        self.c, self.s = np.cos(a), np.sin(a)
        self.e, self.n = cfg["centre"]
        self.fwd = Transformer.from_crs("EPSG:4326", cfg["crs"], always_xy=True)

    def local(self, e, n):
        e, n = np.asarray(e) - self.e, np.asarray(n) - self.n
        return e * self.c + n * self.s, e * self.s - n * self.c

    def world(self, x, z):
        x, z = np.asarray(x), np.asarray(z)
        return x * self.c + z * self.s + self.e, x * self.s - z * self.c + self.n

    def geom(self, geojson):
        def move(p):
            return np.column_stack(self.local(*self.fwd.transform(p[:, 0], p[:, 1])))

        return shapely.transform(shapely.force_2d(shape(geojson)), move)


class Photo:
    """Снимка на квадрат (запад, юг, изток, север) в метри."""

    def __init__(self, image, extent, frame):
        self.a = np.asarray(image, np.float32)
        self.w, self.south, self.e, self.n = extent
        self.frame = frame
        self.h, self.wpx = self.a.shape[:2]
        self.res = (self.e - self.w) / self.wpx

    def pixel(self, x, z):
        e, n = self.frame.world(x, z)
        return (e - self.w) / self.res, (self.n - n) / self.res

    def draw(self, shapes, value=255):
        """Маска от многоъгълници в местни координати."""
        m = Image.new("L", (self.wpx, self.h))
        d = ImageDraw.Draw(m)
        for g in shapes:
            for p in getattr(g, "geoms", [g]):
                if p.geom_type != "Polygon" or p.is_empty:
                    continue
                for ring, v in [(p.exterior, value), *((r, 0) for r in p.interiors)]:
                    u, w = self.pixel(*np.array(ring.coords).T)
                    d.polygon(list(zip(u.tolist(), w.tolist())), fill=v)
        return np.asarray(m)

    def local_grid(self):
        j, i = np.mgrid[0 : self.h, 0 : self.wpx].astype(np.float32)
        return self.frame.local(self.w + (i + 0.5) * self.res, self.n - (j + 0.5) * self.res)

    def image(self):
        return Image.fromarray(np.clip(self.a + 0.5, 0, 255).astype(np.uint8))


# Снимката


def lift_shadows(a, res):
    """Дългите дневни сенки пречат на вечерното осветление: изсветлява ги, без да пипа тъмните дървета.

    Връща снимката и къде са широките сенки, от 0 до 1."""
    lum = a @ np.array([0.3, 0.59, 0.11], np.float32)
    cold = nd.gaussian_filter((a[..., 2] + 6 - a[..., 1]).clip(0, 24) / 24, 1.5 / res)
    dark = nd.gaussian_filter((92 - lum).clip(0, 50) / 50, 1.5 / res)
    k = (cold * dark)[..., None]
    a = a * (1 + np.array([1.7, 1.35, 0.85], np.float32) * k) + np.array([7, 5, 0], np.float32) * k
    # В сянката свети само синьото небе; без тази поправка изсветленият асфалт прилича на вода.
    # Само за широките сенки на сгради: малките са самите дървета и лилавеят.
    wide = np.clip(nd.gaussian_filter(k[..., 0], 5 / res) * 3.2 - 0.25, 0, 1)
    blue = (a[..., 2] - a[..., :2].mean(-1)).clip(0) * (0.35 + 0.65 * wide)
    blue *= np.clip(k[..., 0] * 3, 0, 1)
    a += blue[..., None] * np.array([0.75, 0.0, -0.6], np.float32)
    return a, wide


def pave(photo, area, sample, feather=3.0):
    """Маха залата от снимката: вътре в `area` слага плочник с цвета на истинския площад до нея."""
    src = photo.a[photo.draw([sample]) > 0]
    base = np.median(src, 0) * 0.86
    x, z = photo.local_grid()
    soft = nd.gaussian_filter(photo.draw([area.buffer(-feather * 0.7)]).astype(np.float32) / 255, feather / photo.res / 1.6)
    n = rng.standard_normal(photo.a.shape[:2]).astype(np.float32)
    patches = sum(k * (lambda q: q / q.std())(nd.gaussian_filter(n, s / photo.res)) for s, k in ((1.2, 0.012), (5, 0.016), (16, 0.02)))
    # Полета от плочи 9 м с по-тъмни ивици, успоредни на залата.
    line = np.minimum(*(np.abs(np.mod(q + 4.5, 9.0) - 4.5) for q in (x, z)))
    tone = 1 + patches - 0.055 * np.clip(1 - line / max(0.5, photo.res * 0.8), 0, 1)
    fill = base * tone[..., None]
    photo.a = photo.a * (1 - soft[..., None]) + fill * soft[..., None]


def soften(a, weight, sigma):
    """Размазва там, където `weight` е 0: тези места после почти не струват байтове."""
    w = weight[..., None]
    return a * w + np.dstack([nd.gaussian_filter(a[..., k], sigma) for k in range(3)]) * (1 - w)


def encode(photo, sizes, budget, name, weigh):
    """WebP в дадения бюджет: избира размера и качеството с най-малка грешка там, където се гледа отблизо."""
    image = photo.image()
    top = min(sizes[-1], image.width)
    full = image if image.width == top else image.resize((top, top), Image.LANCZOS)
    metres = photo.e - photo.w

    def weight(size):
        j, i = np.mgrid[0:size, 0:size]
        return weigh((i + 0.5) / size * metres + photo.w - photo.frame.e, photo.n - (j + 0.5) / size * metres - photo.frame.n)

    ref, seen = np.asarray(full, np.float32), weight(top) + 0.03
    best = None
    for size in sorted({min(s, top) for s in sizes}):
        small = np.asarray(full.resize((size, size), Image.LANCZOS), np.float32)
        small = soften(small, weight(size), 1.5 * size / 1024)
        small = Image.fromarray(np.clip(small + 0.5, 0, 255).astype(np.uint8))
        lo, hi, data = 20, 90, None
        while lo <= hi:
            q = (lo + hi) // 2
            f = io.BytesIO()
            small.save(f, "WEBP", quality=q, method=4)
            if f.tell() <= budget:
                data, lo, at = f.getvalue(), q + 1, q
            else:
                hi = q - 1
        if data is None:
            continue
        back = Image.open(io.BytesIO(data)).convert("RGB").resize(full.size, Image.BICUBIC)
        err = float(np.average(((np.asarray(back, np.float32) - ref) ** 2).mean(-1), weights=seen))
        if best is None or err < best[0]:
            best = (err, data, size, at)
    if best is None:
        raise SystemExit(f"{name}: не се събира в {budget / 1000:.0f} KB")
    err, data, size, q = best
    print(f"{name}: {size} px, качество {q}, {len(data) / 1000:.0f} KB, PSNR {10 * np.log10(65025 / err):.1f} dB")
    return data


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def near_weight(x, y):
    """Камерата е до залата; към краищата на близката снимка се гледа отдалече."""
    return (1 - step(280, 720, np.hypot(x, y))).astype(np.float32)


def far_weight(inner):
    """Средата на далечната снимка е скрита под близката."""
    return lambda x, y: (step(inner * 0.78, inner * 0.84, np.maximum(abs(x), abs(y))) * (1 - 0.6 * step(1400, 2800, np.hypot(x, y)))).astype(np.float32)


# Сградите


FLOOR = 3.1
FLOORS = {
    "house": 2, "detached": 2, "semidetached_house": 2, "terrace": 2, "bungalow": 1, "school": 3, "kindergarten": 2,
    "university": 4, "college": 3, "hospital": 5, "clinic": 3, "office": 5, "hotel": 6, "dormitory": 6, "government": 4,
    "commercial": 2, "retail": 2, "sports_centre": 3, "sports_hall": 3,
}
LOW = {"garage": 2.8, "garages": 2.8, "shed": 2.8, "roof": 4, "service": 3.2, "guardhouse": 3, "kiosk": 3, "carport": 2.8,
       "greenhouse": 3.5, "industrial": 7.5, "warehouse": 7.5, "hangar": 9, "supermarket": 6.5, "parking": 7}
OFFICE = {"office", "commercial", "retail", "hotel", "government", "hospital", "university", "college", "school", "clinic",
          "supermarket", "public", "civic", "kindergarten"}
PLAIN = {"garage", "garages", "shed", "roof", "service", "guardhouse", "kiosk", "carport", "greenhouse", "industrial",
         "warehouse", "hangar", "parking", "sports_centre", "sports_hall", "stadium", "grandstand"}


def polygons(g):
    for p in getattr(g, "geoms", [g]):
        if p.geom_type == "Polygon" and p.is_valid and not p.is_empty:
            yield p


def read_buildings(path, frame, cfg, clear):
    out = []
    for r in json.loads(path.read_text("utf8")):
        if (r["names"] or {}).get("primary") in cfg["remove"]:
            continue
        for p in polygons(frame.geom(r["geometry"])):
            d = np.hypot(p.centroid.x, p.centroid.y)
            if d > cfg["buildingRadius"] or p.area < 36 or p.intersection(clear).area > 0.35 * p.area:
                continue
            out.append({"p": p, "d": d, "cls": r["class"], "h": r["height"], "floors": r["num_floors"], "subtype": r["subtype"]})
    known = [b for b in out if b["floors"] and b["floors"] > 2 and b["cls"] in ("apartments", "residential", None)]
    tree = cKDTree([(b["p"].centroid.x, b["p"].centroid.y) for b in known])
    for b in out:
        cls, area = b["cls"], b["p"].area
        c = b["p"].centroid
        b["how"] = 0
        if b["h"]:
            continue
        b["how"] = 1
        if b["floors"]:
            b["h"] = b["floors"] * (3.6 if cls == "office" else FLOOR) + (1 if b["floors"] > 2 else 0.6)
            continue
        b["how"] = 2
        around = tree.query((c.x, c.y), 5)[1]
        near = float(np.median([known[i]["floors"] for i in around]))
        if cls in LOW:
            b["h"] = LOW[cls]
        elif cls in FLOORS:
            b["h"] = FLOORS[cls] * FLOOR + 0.6
        elif cls in ("apartments", "residential"):
            b["h"] = near * FLOOR + 1
        else:
            b["h"] = 3.2 if area < 60 else 7 if area < 260 else min(near, 4) * FLOOR + 0.6
    return sorted(out, key=lambda b: b["d"])


def roof_colour(b, near, far):
    p = b["p"]
    photo = near if inside(near, p.centroid.x, p.centroid.y, 30) else far
    core = p.buffer(-1.2)
    u, v = photo.pixel(*np.array((core if not core.is_empty else p).envelope.exterior.coords).T)
    x0, x1, y0, y1 = int(u.min()), int(u.max()) + 2, int(v.min()), int(v.max()) + 2
    jj, ii = np.mgrid[y0:y1, x0:x1]
    x, z = photo.frame.local(photo.w + (ii + 0.5) * photo.res, photo.n - (jj + 0.5) * photo.res)
    ok = shapely.contains_xy(core if not core.is_empty else p, x, z)
    ok &= (jj >= 0) & (jj < photo.h) & (ii >= 0) & (ii < photo.wpx)
    if not ok.any():
        c = photo.pixel(p.centroid.x, p.centroid.y)
        return photo.a[int(np.clip(c[1], 0, photo.h - 1)), int(np.clip(c[0], 0, photo.wpx - 1))]
    return np.median(photo.a[jj[ok], ii[ok]], 0)


def inside(photo, x, z, pad=0.0):
    u, v = photo.pixel(x, z)
    pad /= photo.res
    return (u > pad) & (v > pad) & (u < photo.wpx - pad) & (v < photo.h - pad)


def dm(ring, ccw=True):
    """Пръстен в дециметри: първата точка, после разлики. Без повторената последна точка."""
    a = np.round(np.array(ring.coords)[:-1] * 10).astype(int)
    if ring.is_ccw != ccw:
        a = a[::-1]
    a = np.concatenate([a[:1], np.diff(a, axis=0)])
    return a[np.r_[True, (a[1:] != 0).any(1)]].ravel().tolist()


def pack_buildings(items, near, far):
    out = []
    for b in items:
        d = b["d"]
        p = b["p"].simplify(0.5 if d < 300 else 0.9 if d < 700 else 1.4)
        if p.geom_type != "Polygon" or p.is_empty or not p.is_valid:
            p = b["p"]
        holes = [r for r in p.interiors if Polygon(r).area > 40]
        rgb = roof_colour(b, near, far)
        rect = np.array(p.minimum_rotated_rectangle.exterior.coords)
        short = min(np.hypot(*(rect[1] - rect[0])), np.hypot(*(rect[2] - rect[1])))
        red = rgb[0] > rgb[2] * 1.28 and rgb[0] > rgb[1] * 1.12
        pitched = red and short < 17 and not holes and b["h"] < 22 and p.area > 0.8 * p.minimum_rotated_rectangle.area
        kind = 2 if b["cls"] in PLAIN or b["h"] < 3.6 else 1 if b["cls"] in OFFICE else 3 if b["h"] < 9 and p.area < 400 else 0
        colour = "%02x%02x%02x" % tuple(int(c) for c in np.clip(rgb, 0, 255))
        out.append([round(b["h"] * 10), b["how"], kind, int(pitched), colour, dm(p.exterior), *(dm(r, False) for r in holes)])
    return out


# Пътища, лампи, дървета


WIDTH = {"trunk": 11, "primary": 10, "secondary": 9, "tertiary": 8, "unclassified": 7, "residential": 6, "service": 4.5}
MAIN = ("trunk", "primary", "secondary", "tertiary")


def flag(r, key):
    return any(key in (f["values"] or []) for f in r["road_flags"] or [])


def read_roads(path, frame):
    out = []
    for r in json.loads(path.read_text("utf8")):
        if r["subtype"] != "road" or r["class"] not in WIDTH or flag(r, "is_tunnel") or flag(r, "is_under_construction") or flag(r, "is_indoor"):
            continue
        if any((v["value"] or 0) < 0 for v in r["level_rules"] or []):
            continue
        one = any(a["access_type"] == "denied" and (a["when"] or {}).get("heading") == "backward" and not (a["when"] or {}).get("mode")
                  for a in r["access_restrictions"] or [])
        g = frame.geom(r["geometry"])
        if g.geom_type == "LineString" and g.length > 2:
            bridge = any((v["value"] or 0) > 0 for v in r["level_rules"] or [])
            out.append({"cls": r["class"], "one": one, "bridge": bridge, "link": flag(r, "is_link"), "a": np.array(g.coords)})
    return out


def roundabouts(roads):
    """Overture не казва кое е кръгово, затова те изглеждат двупосочни. Намира ги по формата: движението е
    еднопосочно, обратно на часовника. Местната ос z сочи надолу в плана, затова там ъгълът намалява."""
    main = [r for r in roads if r["cls"] in MAIN]
    found = 0
    for r in main:
        a = r["a"]
        if r["one"] or len(a) < 5:
            continue
        fit = np.linalg.lstsq(np.column_stack([2 * a, np.ones(len(a))]), (a**2).sum(1), rcond=None)[0]
        c = fit[:2]
        radius = np.sqrt(max(fit[2] + c @ c, 0))
        if not 8 < radius < 130:
            continue
        ring, turn = [], 0
        for q in main:
            v = q["a"] - c
            if np.abs(np.hypot(*v.T) - radius).max() < 0.06 * radius + 1:
                angle = np.unwrap(np.arctan2(v[:, 1], v[:, 0]))
                ring.append((q, angle[-1] - angle[0]))
                turn += abs(angle[-1] - angle[0])
        if turn < 1.85 * np.pi:
            continue
        found += 1
        for q, angle in ring:
            if not q["one"] and angle > 0:
                q["a"] = q["a"][::-1]
            q["one"] = True
    return found


def chain(roads, limit):
    """Слепва отсечките по посоката на движение в дълги пътища за колите; еднопосочните отделно, те карат по оста."""
    parts = []
    for r in roads:
        if r["cls"] not in MAIN:
            continue
        parts.append((r["cls"], r["one"], r["a"]))
        if not r["one"]:
            parts.append((r["cls"], False, r["a"][::-1]))
    starts = {}
    key = lambda p: (round(p[0]), round(p[1]))
    for i, (_, _, a) in enumerate(parts):
        starts.setdefault(key(a[0]), []).append(i)
    ends = {key(a[-1]) for _, _, a in parts}
    used, paths = set(), []
    order = sorted(range(len(parts)), key=lambda i: (MAIN.index(parts[i][0]), key(parts[i][2][0]) in ends, -len(parts[i][2])))
    for i in order:
        if i in used:
            continue
        used.add(i)
        cls, one, a = parts[i]
        while True:
            u = a[-1] - a[-2]
            best = None
            for j in starts.get(key(a[-1]), []):
                if j in used or parts[j][1] != one or abs(MAIN.index(parts[j][0]) - MAIN.index(cls)) > 1:
                    continue
                w = parts[j][2][1] - parts[j][2][0]
                cos = float(u @ w / (np.hypot(*u) * np.hypot(*w) + 1e-9))
                if cos > 0.75 and (best is None or cos > best[0]):
                    best = (cos, j)
            if not best:
                break
            used.add(best[1])
            a = np.concatenate([a, parts[best[1]][2][1:]])
        line = LineString(a).intersection(Point(0, 0).buffer(limit))
        for g in getattr(line, "geoms", [line]):
            if g.geom_type == "LineString" and g.length > 140:
                paths.append((cls, one, g.simplify(0.6)))
    return paths


def lamps(roads, cfg, clear, blocked):
    """По една лампа на 40 м по главните улици и на 44 м по малките."""
    out, taken = [], {}

    def put(x, z, power, gap):
        cell = (int(x // gap), int(z // gap))
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for q in taken.get((gap, cell[0] + i, cell[1] + j), []):
                    if np.hypot(q[0] - x, q[1] - z) < gap:
                        return
        for g in (14, 32):
            taken.setdefault((g, int(x // g), int(z // g)), []).append((x, z))
        out.append((x, z, power))

    for x, z in ring_lamps(clear):
        put(x, z, 0.5, 14)
    for r in sorted(roads, key=lambda r: list(WIDTH).index(r["cls"])):
        main = r["cls"] in MAIN
        if r["cls"] == "service" and np.hypot(*r["a"].mean(0)) > cfg["serviceLampRadius"]:
            continue
        line = LineString(r["a"])
        step = 40 if main else 44
        side = 1
        for s in np.arange(step / 2, line.length, step):
            p, q = line.interpolate(s), line.interpolate(min(s + 1, line.length))
            d = np.array([q.x - p.x, q.y - p.y])
            if not d.any():
                continue
            d /= np.hypot(*d)
            side = -side
            for k in (1, -1) if main and not r["one"] else (side,):
                o = WIDTH[r["cls"]] / 2 + 1.5
                x, z = p.x - d[1] * o * k, p.y + d[0] * o * k
                if not blocked.contains(Point(x, z)) and np.hypot(x, z) < cfg["lampRadius"]:
                    put(x, z, 1 if main else 0.62, 32)
    return sorted(out, key=lambda q: q[0] ** 2 + q[1] ** 2)


def ring_lamps(clear, step=26, inset=5):
    e = clear.buffer(-inset).exterior
    n = max(4, round(e.length / step))
    return [(p.x, p.y) for p in (e.interpolate(i / n, normalized=True) for i in range(n))]


def find_trees(near, buildings, roads, cfg, clear):
    """Корони по снимката: зелено, по-тъмно от трева и неравно. Без покриви и платна."""
    res = 1.0
    size = int(round((near.e - near.w) / res))
    a = np.asarray(near.image().resize((size, size), Image.BOX), np.float32)
    small = Photo(a, (near.w, near.south, near.e, near.n), near.frame)
    lum = a @ np.array([0.3, 0.59, 0.11], np.float32)
    green = 2 * a[..., 1] - a[..., 0] - a[..., 2]
    smooth = nd.gaussian_filter(lum, 3.5)
    rough = np.sqrt(np.maximum(nd.gaussian_filter(lum**2, 3.5) - smooth**2, 0))
    leaf = nd.gaussian_filter(((green > 4) & (a[..., 1] > a[..., 2] + 5)).astype(np.float32), 1.5)
    ok = (leaf > 0.5) & (rough > 11) & (smooth < 100) & (lum < 118)
    ok &= np.asarray(Image.fromarray(near.shadow).resize((size, size), Image.BOX)) < 0.45
    ok &= small.draw([b["p"].buffer(1.5) for b in buildings] + [clear.buffer(2)]) == 0
    # Тъмната ивица до надлез е сянката му, не дървета.
    ok &= small.draw([LineString(r["a"]).buffer(WIDTH[r["cls"]] / 2 + (15 if r["bridge"] else 1)) for r in roads]) == 0
    jj, ii = np.nonzero(ok)
    x, z = near.frame.local(small.w + (ii + 0.5) * res, small.n - (jj + 0.5) * res)
    d = np.hypot(x, z)
    keep = d < cfg["treeRadius"]
    x, z, d, jj, ii = x[keep], z[keep], d[keep], jj[keep], ii[keep]
    order = rng.permutation(len(x))
    # По-светлите петна са върховете на короните: те печелят пред тъмното между тях.
    order = order[np.argsort(-(lum[jj[order], ii[order]] - smooth[jj[order], ii[order]]) + rng.random(len(order)) * 14, kind="stable")]
    grid, out = {}, []
    colour = np.dstack([nd.gaussian_filter(a[..., k], 1.6) for k in range(3)])
    for i in order:
        gap = 6.2 + min(d[i], 700) * 0.0045
        cx, cz = int(x[i] // 10), int(z[i] // 10)
        if any(np.hypot(q[0] - x[i], q[1] - z[i]) < gap for u in (-1, 0, 1) for v in (-1, 0, 1) for q in grid.get((cx + u, cz + v), [])):
            continue
        grid.setdefault((cx, cz), []).append((x[i], z[i]))
        r = gap * (0.52 + 0.2 * rng.random())
        out.append((x[i], z[i], r, r * (1.5 + 0.7 * rng.random()), colour[jj[i], ii[i]]))
    # Мястото на короната върху снимката да е самото дърво, а не осветената трева под него.
    return sorted(out, key=lambda t: t[0] ** 2 + t[1] ** 2)


def light_map(cfg, lights, buildings, roads, trees):
    """Карта на светлината в местни координати. R: лампите по земята, G: сянка до сградите и под дърветата, B: улично платно."""
    half, n = cfg["lightHalf"], cfg["lightPixels"]
    res = 2 * half / n
    j, i = np.mgrid[0:n, 0:n]

    def mask(shapes, up=4):
        m = Image.new("L", (n * up, n * up))
        d = ImageDraw.Draw(m)
        for g in shapes:
            for p in polygons(g):
                d.polygon([((x + half) / res * up, (z + half) / res * up) for x, z in p.exterior.coords], fill=255)
                for r in p.interiors:
                    d.polygon([((x + half) / res * up, (z + half) / res * up) for x, z in r.coords], fill=0)
        return np.asarray(m.resize((n, n), Image.BOX), np.float32) / 255

    dots = np.zeros((n, n), np.float32)
    for x, z, p in lights:
        u, v = (x + half) / res - 0.5, (z + half) / res - 0.5
        a, b = int(np.floor(u)), int(np.floor(v))
        for da in (0, 1):
            for db in (0, 1):
                if 0 <= a + da < n and 0 <= b + db < n:
                    dots[b + db, a + da] += p * (1 - abs(u - a - da)) * (1 - abs(v - b - db))
    g = lambda m, s: nd.gaussian_filter(m, s)
    pool = 0.9 * g(dots, s := 6 / res) * 2 * np.pi * s * s + 0.13 * g(dots, s := 17 / res) * 2 * np.pi * s * s
    solid = mask([b["p"] for b in buildings])
    pool *= 1 - 0.8 * solid
    shade = 1 - np.clip(0.75 * g(solid, 3 / res) + 0.45 * g(solid, 8 / res), 0, 1) * 0.85
    crowns = g(mask([Point(x, z).buffer(r * 1.15) for x, z, r, *_ in trees]), 1.5 / res)
    shade *= 1 - 0.45 * crowns * (1 - solid)
    road = g(mask([LineString(r["a"]).buffer(WIDTH[r["cls"]] / 2 + 0.5) for r in roads if r["cls"] != "service"]), 0.45)
    out = np.dstack([np.sqrt(np.clip(pool / 1.6, 0, 1)), shade, road])
    return Image.fromarray((out * 255 + 0.5).astype(np.uint8))


# Запис


class Out:
    def __init__(self, name):
        self.dir = ROOT / "public/catalog/surroundings" / name
        self.dir.mkdir(parents=True, exist_ok=True)
        self.url = f"/catalog/surroundings/{name}/"
        self.made = set()

    def write(self, stem, ext, data):
        name = f"{stem}-{hashlib.sha256(data).hexdigest()[:10]}.{ext}"
        (self.dir / name).write_bytes(data)
        self.made.add(name)
        return self.url + name

    def tidy(self):
        for f in self.dir.iterdir():
            if f.name not in self.made and f.name != "LICENSE.md":
                f.unlink()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("config", type=Path)
    ap.add_argument("--near", type=Path, required=True)
    ap.add_argument("--far", type=Path, required=True)
    ap.add_argument("--geo", type=Path, required=True)
    ap.add_argument("--debug", type=Path, help="директория за междинни картинки")
    a = ap.parse_args()
    cfg = json.loads(a.config.read_text("utf8"))
    frame, out = Frame(cfg), Out(cfg["id"])

    photos = {}
    for k in ("near", "far"):
        im = Image.open(getattr(a, k)).convert("RGB")
        w, s, e, n = cfg[k]
        if abs(im.width / im.height - (e - w) / (n - s)) > 0.01:
            raise SystemExit(f"{k}: снимката е {im.width}x{im.height}, а квадратът {e - w}x{n - s} м")
        photos[k] = Photo(im, cfg[k], frame)
        print(f"{k}: {im.width} px, {photos[k].res:.2f} м на пиксел")
    near, far = photos["near"], photos["far"]
    for p in photos.values():
        p.a, p.shadow = lift_shadows(p.a, p.res)
    clear, sample = Polygon(cfg["clear"]), Polygon(cfg["pavingSample"])
    pave(near, clear, sample)
    # Далечната снимка под близката е същата, само по-дребна: без ръб при преливането.
    size = [round((near.e - near.w) / far.res), round((near.n - near.south) / far.res)]
    x0, y0 = round((near.w - far.w) / far.res), round((far.n - near.n) / far.res)
    far.a[y0 : y0 + size[1], x0 : x0 + size[0]] = np.asarray(near.image().resize(size, Image.LANCZOS), np.float32)

    buildings = read_buildings(a.geo / "buildings.json", frame, cfg, clear)
    roads = read_roads(a.geo / "roads.json", frame)
    print(roundabouts(roads), "кръгови движения")
    solid = unary_union([b["p"] for b in buildings])
    lights = lamps(roads, cfg, clear, solid.union(clear.buffer(-8)))
    trees = find_trees(near, buildings, roads, cfg, clear)
    paths = chain(roads, cfg["carRadius"])
    chart = light_map(cfg, lights, buildings, roads, trees[: cfg["treeLimit"]])

    hexed = lambda c: "%02x%02x%02x" % tuple(int(v) for v in np.clip(c, 0, 255))
    how = [b["how"] for b in buildings]
    model = {
        "license": "ODbL-1.0 (https://opendatacommons.org/licenses/odbl/1-0/)",
        "attribution": "© OpenStreetMap contributors, Overture Maps Foundation",
        "release": cfg["overture"],
        "photo": cfg["photoCredit"],
        "note": "Производна база: опростени контури в местни координати, дециметри. Цветовете и дърветата са от снимката.",
        "buildings": pack_buildings(buildings, near, far),
        "roads": [[MAIN.index(c), int(o), *[int(v) for v in np.round(np.array(g.coords) * 10).ravel()]] for c, o, g in paths],
        "lamps": [int(v) for x, z, p in lights for v in (round(x * 10), round(z * 10), round(p * 100))],
        "trees": [[round(x * 10), round(z * 10), round(r * 10), round(h * 10), hexed(c)] for x, z, r, h, c in trees[: cfg["treeLimit"]]],
    }
    f = io.BytesIO()
    chart.save(f, "WEBP", quality=40, method=6)
    kb = cfg["budgetKB"]
    around = far_weight((near.e - near.w) / 2)
    made = {
        "turn": cfg["turn"],
        "near": square(cfg, cfg["near"]) | {
            "tiny": out.write("near-tiny", "webp", encode(near, [256, 384], kb["tiny"][0] * 1000, "near-tiny", near_weight)),
            "low": out.write("near-low", "webp", encode(near, [1024, 1280, 1536, 2048], kb["low"][0] * 1000, "near-low", near_weight)),
            "high": out.write("near-high", "webp", encode(near, [2048, 3072, 4096], kb["high"][0] * 1000, "near-high", near_weight)),
        },
        "far": square(cfg, cfg["far"]) | {
            "tiny": out.write("far-tiny", "webp", encode(far, [192, 256], kb["tiny"][1] * 1000, "far-tiny", around)),
            "low": out.write("far-low", "webp", encode(far, [768, 1024, 1280], kb["low"][1] * 1000, "far-low", around)),
            "high": out.write("far-high", "webp", encode(far, [1024, 1536, 2048], kb["high"][1] * 1000, "far-high", around)),
        },
        "light": {"src": out.write("light", "webp", f.getvalue()), "half": cfg["lightHalf"]},
        "model": out.write("model", "json", json.dumps(model, ensure_ascii=False, separators=(",", ":")).encode()),
        "credits": cfg["credits"],
        "approximateHeights": any(how),
    }
    (out.dir / "LICENSE.md").write_text(LICENSE.format(photo=cfg["photoCredit"], page=cfg["credits"][0]["href"], release=cfg["overture"]), "utf8")
    out.tidy()
    target = ROOT / f"data/surroundings/{cfg['id']}.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(made, ensure_ascii=False, indent=2) + "\n", "utf8")
    for f in sorted(out.dir.iterdir()):
        print(f"{f.stat().st_size / 1000:8.1f} KB  {f.relative_to(ROOT)}")
    print(len(buildings), "сгради: с височина", how.count(0), "по етажи", how.count(1), "по предположение", how.count(2))
    print(len(paths), "пътя за коли,", len(lights), "лампи,", min(len(trees), cfg["treeLimit"]), "дървета")
    if a.debug:
        a.debug.mkdir(parents=True, exist_ok=True)
        near.image().save(a.debug / "near.png")
        far.image().save(a.debug / "far.png")
        chart.save(a.debug / "light.png")
        im = near.image()
        d = ImageDraw.Draw(im)
        for x, z, r, *_ in trees:
            u, v = near.pixel(x, z)
            d.ellipse([u - r / near.res, v - r / near.res, u + r / near.res, v + r / near.res], outline=(255, 0, 255))
        for c, o, g in paths:
            u, v = near.pixel(*np.array(g.coords).T)
            d.line(list(zip(u.tolist(), v.tolist())), fill=(255, 255, 0), width=2)
        im.save(a.debug / "found.png")
    if cfg.get("then"):
        subprocess.run(cfg["then"], cwd=ROOT, check=True)


LICENSE = """# Лицензи

- `near-*.webp`, `far-*.webp`: {photo}. Източник: {page}. Лиценз: https://creativecommons.org/licenses/by/4.0/deed.bg
  Промени: изрязване, умаляване, изсветляване на сенките, махната сграда на залата и плочник на нейно място.
- `model-*.json`, `light-*.webp`: производна база от © OpenStreetMap contributors и Overture Maps Foundation
  (издание {release}), лиценз Open Database License (ODbL) 1.0: https://opendatacommons.org/licenses/odbl/1-0/
  Промени: опростени контури в местни координати, предположени височини там, където ги няма, лампи по пътищата.
  Цветовете на покривите и местата на дърветата са отчетени от снимката.
"""


def square(cfg, extent):
    """Квадратът на снимката в метри спрямо центъра: запад, север, страна."""
    w, s, e, n = extent
    return {"west": round(w - cfg["centre"][0], 2), "north": round(n - cfg["centre"][1], 2), "size": e - w}


if __name__ == "__main__":
    main()
