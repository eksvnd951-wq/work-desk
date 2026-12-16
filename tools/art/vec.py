"""도트 이미지 → SVG path (색마다 path 하나, 직사각형 병합)"""
from PIL import Image


def quantize(im, w, h, k):
    small = im.resize((w, h), Image.BOX)
    q = small.quantize(colors=k, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    pal = q.getpalette()
    px = q.load()
    grid = [[px[x, y] for x in range(w)] for y in range(h)]
    colors = {i: '#%02x%02x%02x' % tuple(pal[i * 3:i * 3 + 3]) for i in range(k)}
    return grid, colors


def rects(grid, mask=None):
    """같은 색 칸을 직사각형으로 묶음. mask(x,y)가 False인 칸은 건너뜀."""
    h, w = len(grid), len(grid[0])
    seen = [[False] * w for _ in range(h)]
    out = {}
    for y in range(h):
        for x in range(w):
            c = grid[y][x]
            if seen[y][x] or c is None or (mask and not mask(x, y)):
                continue
            x2 = x
            while x2 + 1 < w and not seen[y][x2 + 1] and grid[y][x2 + 1] == c and (not mask or mask(x2 + 1, y)):
                x2 += 1
            y2 = y
            while y2 + 1 < h and all(not seen[y2 + 1][i] and grid[y2 + 1][i] == c and (not mask or mask(i, y2 + 1)) for i in range(x, x2 + 1)):
                y2 += 1
            for yy in range(y, y2 + 1):
                for xx in range(x, x2 + 1):
                    seen[yy][xx] = True
            out.setdefault(c, []).append((x, y, x2 - x + 1, y2 - y + 1))
    return out


def paths(rs, colors, skip=None):
    parts = []
    for c, lst in sorted(rs.items(), key=lambda kv: -len(kv[1])):
        if c == skip:
            continue
        d = ''.join(f'M{x} {y}h{w}v{h}h-{w}z' for x, y, w, h in lst)
        parts.append(f'<path fill="{colors[c]}" d="{d}"/>')
    return ''.join(parts)


if __name__ == '__main__':
    import sys
    im = Image.open(sys.argv[1]).convert('RGB')
    for w, h, k in [(320, 192, 32), (320, 192, 24), (256, 154, 24), (240, 144, 24)]:
        grid, colors = quantize(im, w, h, k)
        rs = rects(grid)
        bg = max(rs, key=lambda c: sum(r[2] * r[3] for r in rs[c]))
        svg = paths(rs, colors, skip=bg)
        print(w, h, k, 'rects', sum(len(v) for v in rs.values()), 'chars', len(svg))


def quantize_mode(im, w, h, k):
    """원본 해상도에서 색을 줄인 뒤, 칸마다 가장 많은 색으로 줄임 (경계 잡티 제거)"""
    q = im.quantize(colors=k, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    pal = q.getpalette()
    W, H = q.size
    px = q.load()
    grid = []
    for y in range(h):
        row = []
        y0, y1 = int(y * H / h), max(int(y * H / h) + 1, int((y + 1) * H / h))
        for x in range(w):
            x0, x1 = int(x * W / w), max(int(x * W / w) + 1, int((x + 1) * W / w))
            cnt = {}
            # 칸 가장자리는 빼고 가운데 쪽만 셈
            for yy in range(y0 + (y1 - y0) // 4, y1 - (y1 - y0) // 4 or y1):
                for xx in range(x0 + (x1 - x0) // 4, x1 - (x1 - x0) // 4 or x1):
                    c = px[xx, yy]
                    cnt[c] = cnt.get(c, 0) + 1
            row.append(max(cnt, key=cnt.get))
        grid.append(row)
    colors = {i: '#%02x%02x%02x' % tuple(pal[i * 3:i * 3 + 3]) for i in range(k)}
    return grid, colors


def paths_rel(rs, colors, skip=None):
    parts = []
    for c, lst in sorted(rs.items(), key=lambda kv: -len(kv[1])):
        if c == skip:
            continue
        d = []
        px, py = None, None
        for x, y, w, h in lst:
            d.append(f'M{x} {y}' if px is None else f'm{x - px} {y - py}')
            d.append(f'h{w}v{h}h-{w}z')
            px, py = x, y
        parts.append(f'<path fill="{colors[c]}" d="{"".join(d)}"/>')
    return ''.join(parts)


def to_png(grid, colors, path, scale=3):
    h, w = len(grid), len(grid[0])
    im = Image.new('RGB', (w, h))
    im.putdata([tuple(int(colors[c][i:i + 2], 16) for i in (1, 3, 5)) for row in grid for c in row])
    im.resize((w * scale, h * scale), Image.NEAREST).save(path)


def merge_close(grid, colors, tol=14):
    """거의 같은 색을 하나로 합침 (넓게 쓰인 색 쪽으로)"""
    area = {}
    for row in grid:
        for c in row:
            area[c] = area.get(c, 0) + 1
    rgb = {k: tuple(int(v[i:i + 2], 16) for i in (1, 3, 5)) for k, v in colors.items()}
    order = sorted(area, key=lambda k: -area[k])
    keep, to = [], {}
    for k in order:
        near = next((j for j in keep if sum((a - b) ** 2 for a, b in zip(rgb[k], rgb[j])) ** 0.5 < tol), None)
        if near is None:
            keep.append(k)
            to[k] = k
        else:
            to[k] = near
    return [[to[c] for c in row] for row in grid], {k: colors[k] for k in keep}


def despeckle(g, passes=2):
    """주변 4칸과 색이 다른 외톨이 점을 이웃 다수 색으로 (축소할 때 생기는 깨진 점 제거)"""
    h, w = len(g), len(g[0])
    for _ in range(passes):
        out = [row[:] for row in g]
        for y in range(h):
            for x in range(w):
                c = g[y][x]
                nb = [g[y + dy][x + dx] for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)) if 0 <= y + dy < h and 0 <= x + dx < w]
                if c in nb:
                    continue
                cnt = {}
                for n in nb:
                    cnt[n] = cnt.get(n, 0) + 1
                best = max(cnt, key=cnt.get)
                if cnt[best] >= 2:
                    out[y][x] = best
        g = out
    return g



def mixed_palette(im, base=24, extra=32, far=40):
    """중앙값 분할 팔레트(넓은 면 위주)에 옥트리 팔레트의 동떨어진 색(작은 화분 초록 등)을 더함"""
    mc = im.quantize(colors=base, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).getpalette()[:base * 3]
    oc = im.quantize(colors=extra, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE).getpalette()[:extra * 3]
    pal = [tuple(mc[i:i + 3]) for i in range(0, len(mc), 3)]
    for i in range(0, len(oc), 3):
        c = tuple(oc[i:i + 3])
        if min(sum((a - b) ** 2 for a, b in zip(c, p)) ** 0.5 for p in pal) > far:
            pal.append(c)
    P = Image.new('P', (1, 1))
    flat = [v for p in pal for v in p]
    P.putpalette(flat + [0] * (768 - len(flat)))
    return im.quantize(palette=P, dither=Image.Dither.NONE), len(pal)


def mode_grid(q, w, h, k):
    """색을 줄인 원본(q)을 칸마다 가장 많은 색으로 줄임 (칸 가장자리는 빼고 셈)"""
    pal = q.getpalette()
    W, H = q.size
    px = q.load()
    grid = []
    for y in range(h):
        row = []
        y0, y1 = int(y * H / h), max(int(y * H / h) + 1, int((y + 1) * H / h))
        for x in range(w):
            x0, x1 = int(x * W / w), max(int(x * W / w) + 1, int((x + 1) * W / w))
            cnt = {}
            for yy in range(y0 + (y1 - y0) // 4, y1 - (y1 - y0) // 4 or y1):
                for xx in range(x0 + (x1 - x0) // 4, x1 - (x1 - x0) // 4 or x1):
                    c = px[xx, yy]
                    cnt[c] = cnt.get(c, 0) + 1
            row.append(max(cnt, key=cnt.get))
        grid.append(row)
    return grid, {i: '#%02x%02x%02x' % tuple(pal[i * 3:i * 3 + 3]) for i in range(k)}


def clear_floor_lines(g, colors, passes=4):
    """바닥색보다 조금 어두운 가는 선(타일 줄눈)을 바닥색으로: 줄여 그리면 점선처럼 깨져 보임"""
    area = {}
    for row in g:
        for v in row:
            area[v] = area.get(v, 0) + 1
    bg = max(area, key=area.get)
    rgb = {k: tuple(int(v[i:i + 2], 16) for i in (1, 3, 5)) for k, v in colors.items()}
    line = {k for k in rgb if k != bg and sum((a - b) ** 2 for a, b in zip(rgb[k], rgb[bg])) ** 0.5 < 70 and sum(rgb[k]) < sum(rgb[bg])}
    H, W = len(g), len(g[0])
    for _ in range(passes):
        out = [r[:] for r in g]
        for y in range(1, H - 1):
            for x in range(1, W - 1):
                if g[y][x] not in line:
                    continue
                nb = [g[y - 1][x], g[y + 1][x], g[y][x - 1], g[y][x + 1]]
                if (nb[0] == bg and nb[1] == bg) or (nb[2] == bg and nb[3] == bg) or nb.count(bg) >= 3:
                    out[y][x] = bg
        g = out
    return g


def d(a, b):
    return sum((x - y) ** 2 for x, y in zip(a, b)) ** .5


def seg(p, a, b):
    ab = [y - x for x, y in zip(a, b)]
    t = max(0, min(1, sum((pp - x) * v for pp, x, v in zip(p, a, ab)) / sum(v * v for v in ab)))
    return d(p, [x + t * v for x, v in zip(a, ab)])


def floor_mask(im, w, h, fill, line, hl):
    """바닥(바닥색·줄눈·하이라이트)이 90% 이상인 칸 = True"""
    W0, H0 = im.size
    spx = im.load()
    m = [[False] * w for _ in range(h)]
    for y in range(h):
        y0, y1 = int(y * H0 / h), int((y + 1) * H0 / h)
        for x in range(w):
            x0, x1 = int(x * W0 / w), int((x + 1) * W0 / w)
            n = ok = 0
            for yy in range(y0, y1):
                for xx in range(x0, x1):
                    p = spx[xx, yy]
                    n += 1
                    if d(p, fill) < 12 or seg(p, fill, line) < 9 or seg(p, fill, hl) < 6:
                        ok += 1
            m[y][x] = ok >= n * .9
    return m


def drop_islands(g, n):
    h, w = len(g), len(g[0])
    seen = [[False] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            if seen[y][x] or g[y][x] is None:
                continue
            comp, st = [], [(x, y)]
            seen[y][x] = True
            while st:
                cx, cy = st.pop()
                comp.append((cx, cy))
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if 0 <= nx < w and 0 <= ny < h and not seen[ny][nx] and g[ny][nx] is not None:
                        seen[ny][nx] = True
                        st.append((nx, ny))
            if len(comp) <= n:
                for cx, cy in comp:
                    g[cy][cx] = None
    return g


def stroke_paths(rs, colors, skip=None, min_group=6):
    """색·두께가 같은 직사각형을 굵은 선으로: m dx dy h w (fill 사각형보다 짧음)"""
    parts = []
    for c, lst in rs.items():
        if c == skip:
            continue
        groups, rest = {}, []
        for r in lst:
            x, y, w, h = r
            key = ('h', h) if h <= w else ('v', w)
            groups.setdefault(key, []).append(r)
        for key, g in groups.items():
            if len(g) < min_group:
                rest += g
                continue
            dd, px, py = [], None, None
            for x, y, w, h in sorted(g, key=lambda r: (r[1], r[0])):
                if key[0] == 'h':
                    sx, sy, sg = x, y + h / 2, f'h{w}'
                else:
                    sx, sy, sg = x + w / 2, y, f'v{h}'
                fmt = lambda v: f'{v:g}'
                dd.append(f'M{fmt(sx)} {fmt(sy)}' if px is None else f'm{fmt(sx - px)} {fmt(sy - py)}')
                dd.append(sg)
                px, py = (sx + w, sy) if key[0] == 'h' else (sx, sy + h)
            parts.append(f'<path stroke="{colors[c]}" stroke-width="{key[1]}" d="{"".join(dd)}"/>')
        if rest:
            parts.append(paths_rel({c: sorted(rest, key=lambda r: (r[1], r[0]))}, colors))
    return ''.join(parts).replace('-0.5', '-.5').replace(' 0.5', ' .5')
