#!/usr/bin/env python3
"""Checks the site's pages: link-preview tags, unique titles and descriptions, canonicals, internal links,
and the banner files (whole PNG, declared size, no alpha). Run from anywhere: python3 site/check-site.py"""
import re, struct, sys, zlib
from pathlib import Path

SITE = Path(__file__).resolve().parent
ORIGIN = "https://babystack.pages.dev"
PAGES = ["index", "why", "usage", "docs", "design", "roadmap", "release"]
errors = []


def err(msg):
    errors.append(msg)


def png_info(path):
    d = path.read_bytes()
    if d[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    w, h, depth, ctype = struct.unpack(">IIBB", d[16:26])
    if d[-12:] != b"\x00\x00\x00\x00IEND\xaeB`\x82":
        return None
    return w, h, ctype in (4, 6)


def meta(html, attr, key):
    m = re.findall(r'<meta\s+%s="%s"\s+content="([^"]*)"' % (attr, re.escape(key)), html)
    return m


titles, descs = {}, {}
for name in PAGES:
    f = SITE / (name + ".html")
    html = f.read_text()
    t = re.findall(r"<title>(.*?)</title>", html, re.S)
    if len(t) != 1 or not t[0].strip():
        err(f"{name}: needs exactly one title")
    else:
        titles.setdefault(t[0], []).append(name)
    d = re.findall(r'name="description"\s+content="([^"]+)"', html)
    if len(d) != 1:
        err(f"{name}: needs exactly one description")
    else:
        descs.setdefault(d[0], []).append(name)
    canon = re.findall(r'<link rel="canonical" href="([^"]+)"', html)
    expect = ORIGIN + "/" + ("" if name == "index" else name)
    if canon != [expect]:
        err(f"{name}: canonical {canon} != {expect}")
    one = {
        ("property", "og:type"): None, ("property", "og:title"): None, ("property", "og:description"): None,
        ("property", "og:url"): expect, ("property", "og:image"): ORIGIN + "/assets/og.png",
        ("property", "og:image:width"): "1200", ("property", "og:image:height"): "630",
        ("property", "og:image:alt"): None, ("name", "twitter:card"): "summary_large_image",
        ("name", "twitter:title"): None, ("name", "twitter:description"): None,
        ("name", "twitter:image"): ORIGIN + "/assets/og.png", ("name", "twitter:image:alt"): None,
    }
    for (attr, key), want in one.items():
        v = meta(html, attr, key) or re.findall(r'%s="%s"\s+content="([^"]*)"' % (attr, re.escape(key)), html)
        if len(v) != 1 or not v[0].strip():
            err(f"{name}: {key} must appear exactly once and not be empty (found {len(v)})")
        elif want is not None and v[0] != want:
            err(f"{name}: {key} is {v[0]!r}, expected {want!r}")
    for href in re.findall(r'(?:href|src)="([^"#]+)(?:#[^"]*)?"', html):
        if re.match(r"(https?:|mailto:|data:)", href):
            if href.startswith(ORIGIN + "/assets/"):
                if not (SITE / href[len(ORIGIN) + 1:]).is_file():
                    err(f"{name}: missing {href}")
            continue
        target = SITE / href.lstrip("/") if href.startswith("/") else SITE / href
        if not target.is_file():
            err(f"{name}: broken internal link {href}")

for t, who in titles.items():
    if len(who) > 1:
        err(f"duplicate title {t!r}: {who}")
for d, who in descs.items():
    if len(who) > 1:
        err(f"duplicate description: {who}")

for rel, size in (("assets/og.png", (1200, 630)), ("../assets/social-preview.png", (1280, 640))):
    info = png_info(SITE / rel)
    if info is None:
        err(f"{rel}: not a whole PNG")
        continue
    if info[:2] != size:
        err(f"{rel}: size {info[:2]} != {size}")
    if info[2]:
        err(f"{rel}: has an alpha channel")

if errors:
    print("\n".join(errors))
    sys.exit(1)
print(f"ok: {len(PAGES)} pages, banner files")
