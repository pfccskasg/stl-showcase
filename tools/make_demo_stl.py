#!/usr/bin/env python3
"""Generate demo STL models for the showcase (binary STL, millimetres).

Usage:  python make_demo_stl.py [output_dir]

Models are simple, printable shapes generated procedurally (no dependencies).
"""
import math
import os
import struct
import sys

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "..", "assets", "models"
)


# --------------------------------------------------------------------------- geometry helpers
def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def cross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross2(o, a, b):
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def _in_tri(p, a, b, c):
    def s(p1, p2, p3):
        return (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])
    d1, d2, d3 = s(p, a, b), s(p, b, c), s(p, c, a)
    neg = d1 < 0 or d2 < 0 or d3 < 0
    pos = d1 > 0 or d2 > 0 or d3 > 0
    return not (neg and pos)


def triangulate(poly):
    """Ear-clipping triangulation of a simple CCW polygon [(x, z), ...]."""
    idx = list(range(len(poly)))
    tris, guard = [], 0
    while len(idx) > 3 and guard < 10000:
        guard += 1
        n = len(idx)
        done = False
        for i in range(n):
            i0, i1, i2 = idx[(i - 1) % n], idx[i], idx[(i + 1) % n]
            a, b, c = poly[i0], poly[i1], poly[i2]
            if _cross2(a, b, c) <= 1e-9:
                continue
            if any(
                j not in (i0, i1, i2) and _in_tri(poly[j], a, b, c) for j in idx
            ):
                continue
            tris.append((i0, i1, i2))
            idx.pop(i)
            done = True
            break
        if not done:
            raise ValueError("polygon is not simple / not CCW")
    if len(idx) == 3:
        tris.append(tuple(idx))
    return tris


def signed_volume(tris):
    return sum(dot(a, cross(b, c)) for a, b, c in tris) / 6.0


def write_stl(path, tris):
    """Write triangles as binary STL, flipping all faces if volume is negative."""
    if signed_volume(tris) < 0:
        tris = [(a, c, b) for a, b, c in tris]
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(b"STL Vitrina demo model".ljust(80, b"\0"))
        f.write(struct.pack("<I", len(tris)))
        for a, b, c in tris:
            n = cross(sub(b, a), sub(c, a))
            ln = math.sqrt(sum(v * v for v in n)) or 1.0
            n = tuple(v / ln for v in n)
            f.write(
                struct.pack(
                    "<12fH", *n, *a, *b, *c, 0
                )
            )
    print(f"  {os.path.basename(path)}: {len(tris)} triangles, {os.path.getsize(path) / 1024:.1f} KB")


# --------------------------------------------------------------------------- primitives
def ring_prism(outer, inner, height, floor):
    """Prism with a polygon cavity (outer and inner convex CCW polygons in XY)."""
    tris, n = [], len(outer)
    ob = [(x, y, 0.0) for x, y in outer]
    ot = [(x, y, height) for x, y in outer]
    ib = [(x, y, floor) for x, y in inner]
    it = [(x, y, height) for x, y in inner]
    for i in range(n):
        j = (i + 1) % n
        tris += [(ob[i], ob[j], ot[j]), (ob[i], ot[j], ot[i])]          # outer wall
        tris += [(ot[i], ot[j], it[j]), (ot[i], it[j], it[i])]          # top rim
        tris += [(ib[j], ib[i], it[i]), (ib[j], it[i], it[j])]          # inner wall
    for i in range(1, n - 1):
        tris.append((ob[0], ob[i + 1], ob[i]))                           # bottom
        tris.append((ib[0], ib[i], ib[i + 1]))                           # cavity floor
    return tris


def prism(profile, width):
    """Extrude a CCW profile [(x, z), ...] along Y (centred, total width `width`)."""
    tris, n = [], len(profile)
    yf, yb = -width / 2.0, width / 2.0
    for a, b, c in triangulate(profile):
        pa, pb, pc = [(profile[k][0], yf, profile[k][1]) for k in (a, b, c)]
        tris.append((pa, pb, pc))
        tris.append(((pb[0], yb, pb[2]), (pa[0], yb, pa[2]), (pc[0], yb, pc[2])))
    for i in range(n):
        j = (i + 1) % n
        xi, zi = profile[i]
        xj, zj = profile[j]
        fi, fj = (xi, yf, zi), (xj, yf, zj)
        bi, bj = (xi, yb, zi), (xj, yb, zj)
        tris += [(fi, bi, bj), (fi, bj, fj)]
    return tris


def ngon(radius, n, offset_deg=0.0):
    return [
        (radius * math.cos(math.radians(offset_deg + 360.0 * k / n)),
         radius * math.sin(math.radians(offset_deg + 360.0 * k / n)))
        for k in range(n)
    ]


def square(half):
    return [(-half, -half), (half, -half), (half, half), (-half, half)]


# --------------------------------------------------------------------------- models
def make_hex_planter():
    outer = ngon(40.0, 6, 30.0)     # 80 mm across corners
    inner = ngon(35.5, 6, 30.0)     # ~4 mm wall
    return ring_prism(outer, inner, 70.0, 8.0)


def make_phone_stand():
    profile = [
        (0, 0), (80, 0), (80, 86), (64, 86), (40, 12), (12, 12), (12, 26), (0, 26),
    ]
    return prism(profile, 62.0)


def make_rocket():
    profile = [
        (0, 0), (40, 0), (40, 10), (28, 32), (28, 62), (25, 70),
        (20, 84), (15, 70), (12, 62), (12, 32), (0, 10),
    ]
    return prism(profile, 16.0)


def make_cube_cup():
    outer = square(36.0)            # 72 x 72 mm
    inner = square(32.5)            # 3.5 mm wall
    return ring_prism(outer, inner, 95.0, 6.0)


MODELS = {
    "hex-planter.stl": make_hex_planter,
    "phone-stand.stl": make_phone_stand,
    "rocket.stl": make_rocket,
    "cube-cup.stl": make_cube_cup,
}


def main():
    print("Generating demo STL files ->", os.path.abspath(OUT))
    for name, fn in MODELS.items():
        tris = fn()
        write_stl(os.path.join(OUT, name), tris)


if __name__ == "__main__":
    main()
