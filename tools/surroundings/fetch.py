"""Сваля сгради и пътища около залата от Overture Maps (ODbL 1.0, © OpenStreetMap contributors).

    python3 -I tools/surroundings/fetch.py tools/surroundings/arena-8888.json --out ДИРЕКТОРИЯ

Пише buildings.json и roads.json. Файловете в хранилището са стотици гигабайти; чете се само описанието
им и групите редове, които пресичат кутията, затова отнема няколко минути и под 200 MB трафик.
Иска pyarrow, shapely, requests, pyproj.
"""

import argparse
import concurrent.futures as cf
import io
import json
import re
from pathlib import Path

import pyarrow.parquet as pq
import requests
import shapely
from pyproj import Transformer

HOST = "https://overturemaps-us-west-2.s3.amazonaws.com/"
WANT = {
    "buildings": ("theme=buildings/type=building", "id,names,height,num_floors,class,subtype,sources"),
    "roads": ("theme=transportation/type=segment", "id,names,class,subtype,road_flags,level_rules,access_restrictions,sources"),
}


class Remote(io.RawIOBase):
    """Файл по HTTPS, от който се четат само исканите парчета."""

    def __init__(self, key):
        self.url, self.http, self.at = HOST + key, requests.Session(), 0
        self.size = int(self.http.head(self.url, timeout=30).headers["content-length"])

    def seekable(self):
        return True

    def readable(self):
        return True

    def seek(self, offset, whence=0):
        self.at = offset + (0, self.at, self.size)[whence]
        return self.at

    def tell(self):
        return self.at

    def readinto(self, into):
        n = min(len(into), self.size - self.at)
        if n <= 0:
            return 0
        r = self.http.get(self.url, headers={"Range": f"bytes={self.at}-{self.at + n - 1}"}, timeout=60)
        r.raise_for_status()
        into[: len(r.content)] = r.content
        self.at += len(r.content)
        return len(r.content)


def keys(prefix):
    out, token = [], ""
    while True:
        q = {"list-type": 2, "prefix": prefix, **({"continuation-token": token} if token else {})}
        page = requests.get(HOST, params=q, timeout=30).text
        out += re.findall("<Key>([^<]+)", page)
        more = re.search("<NextContinuationToken>([^<]+)", page)
        if not more:
            return out
        token = more[1]


def rows(key, columns, box):
    w, s, e, n = box
    f = pq.ParquetFile(io.BufferedReader(Remote(key), 1 << 17))
    names = [f.metadata.schema.column(i).path for i in range(f.metadata.num_columns)]
    col = {k: names.index("bbox." + k) for k in ("xmin", "xmax", "ymin", "ymax")}
    out = []
    for g in range(f.metadata.num_row_groups):
        stat = {k: f.metadata.row_group(g).column(i).statistics for k, i in col.items()}
        if stat["xmin"].min >= e or stat["xmax"].max <= w or stat["ymin"].min >= n or stat["ymax"].max <= s:
            continue
        for r in f.read_row_group(g, columns=[*columns, "bbox", "geometry"]).to_pylist():
            b = r.pop("bbox")
            if b["xmin"] < e and b["xmax"] > w and b["ymin"] < n and b["ymax"] > s:
                r["geometry"] = json.loads(shapely.to_geojson(shapely.from_wkb(r["geometry"])))
                out.append(r)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("config", type=Path)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    cfg = json.loads(a.config.read_text("utf8"))
    back = Transformer.from_crs(cfg["crs"], "EPSG:4326", always_xy=True)
    (x, y), r = cfg["centre"], cfg["fetchRadius"]
    lon, lat = zip(*(back.transform(x + i * r, y + j * r) for i in (-1, 1) for j in (-1, 1)))
    box = (min(lon), min(lat), max(lon), max(lat))
    a.out.mkdir(parents=True, exist_ok=True)
    for name, (kind, columns) in WANT.items():
        files = keys(f"release/{cfg['overture']}/{kind}/")
        found = []
        with cf.ThreadPoolExecutor(16) as pool:
            for r_ in pool.map(lambda k: rows(k, columns.split(","), box), files):
                found += r_
        (a.out / f"{name}.json").write_text(json.dumps(found, ensure_ascii=False, default=str), "utf8")
        print(name, len(files), "файла,", len(found), "обекта", flush=True)


if __name__ == "__main__":
    main()
