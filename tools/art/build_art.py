"""Gemini 그림 → 모드용 도트 SVG 조각(office-art.ts)
사용: python build_art.py <map.webp> <sprites.webp> [추가 시트 ...] <out.ts>
- 지도: 352×352 도트, 32색, 비슷한 색 합침, 외톨이 점 제거. 바닥 타일은 도트로 두지 않고 SVG pattern으로 그림,
  나머지는 굵은 선(stroke) 인코딩. MAP_W를 VIEW_W보다 크게 하면 그만큼 줄여 그림.
  부장 책상·소파 앞면은 캐릭터 위에 그리는 앞층으로 분리
- 스프라이트: 8열×6줄(기본), 7열×6줄(추가 시트 A·B), 2열×6줄(누운 모습 시트 C, 가로로 긴 그림).
  줄 = 부장·팀장·과장·대리·사원·인턴
  마젠타 배경 제거, 키 TH 도트로 줄임 (시트 C는 몸 길이를 TH로)
"""
import json
import sys

from PIL import Image

sys.path.insert(0, __file__.rsplit('\\', 1)[0] if '\\' in __file__ else '.')
from vec import despeckle, drop_islands, floor_mask, merge_close, mixed_palette, mode_grid, rects, stroke_paths  # noqa: E402

VIEW_W, VIEW_H = 320, 320  # 장면 좌표 (v2 지도는 정사각형)
MAP_W, MAP_H, MAP_K, MAP_TOL = 352, 352, 32, 6  # 지도 도트, 기본 색 수, 합칠 색 거리
FLOOR_FILL, FLOOR_LINE, FLOOR_HL = (224, 225, 218), (177, 181, 185), (236, 238, 240)  # 바닥 타일 색·줄눈·하이라이트
FLOOR_PER = VIEW_W / 24  # 타일 한 칸 (장면 좌표)
K = VIEW_W / MAP_W
TH = 48  # 캐릭터 키(도트): 36이면 눈·코·입이 뭉개짐
# 캐릭터 뒤에 가려지는 가구 앞면 (장면 좌표)
# 부장 책상, 소파 앞판 (방석·팔걸이 윗면 y 281.5 위는 비워 누운 사람이 방석 위에, 머리는 팔걸이 위에 보이게)
FRONT = [(133, 50, 188, 75), (241, 281.5, 290, 287)]
# 의자: 앉은 사람 위에 그려 등받이가 허리를 가리게 (의자가 바닥 그림뿐이면 사람이 떠 보임)
FRONT += [(cx - 7.5, 132, cx + 7.5, 152.5) for cx in (90.6, 136.6, 182.6, 228.6)]  # 직원 의자
FRONT += [(cx - 7.5, 206.5, cx + 7.5, 227) for cx in (108.7, 142.8, 176.9, 210.9)]  # 인턴 의자


def in_front(x, y):
    sx, sy = (x + 0.5) * K, (y + 0.5) * K
    return any(x0 <= sx < x1 and y0 <= sy < y1 for x0, y0, x1, y1 in FRONT)


def build_map(path):
    im = Image.open(path).convert('RGB')
    q, k = mixed_palette(im, MAP_K)
    g, c = mode_grid(q, MAP_W, MAP_H, k)
    g, c = merge_close(g, c, MAP_TOL)
    g = despeckle(g)
    fm = floor_mask(im, MAP_W, MAP_H, FLOOR_FILL, FLOOR_LINE, FLOOR_HL)
    g = [[None if fm[y][x] else g[y][x] for x in range(MAP_W)] for y in range(MAP_H)]
    g = drop_islands(g, 10)
    back_rs = rects(g, mask=lambda x, y: not in_front(x, y))
    front_rs = rects(g, mask=in_front)
    wrap = lambda svg: f'<g transform="scale({K:g})">{svg}</g>'
    per = FLOOR_PER
    under = (f'<defs><pattern id="fl" width="{per:.3f}" height="{per:.3f}" patternUnits="userSpaceOnUse" x="-.2" y="-.3">'
             f'<rect width="{per:.3f}" height="{per:.3f}" fill="#e0e1da"/><path d="M0 0h{per:.3f}M0 0v{per:.3f}" stroke="#b8bcbf" stroke-width=".6"/></pattern></defs>'
             f'<rect width="{VIEW_W}" height="{VIEW_H}" fill="url(#fl)"/>')
    return {
        'w': VIEW_W,
        'h': VIEW_H,
        'bg': '#e0e1da',
        'back': under + wrap(stroke_paths(back_rs, c)),
        'front': wrap(stroke_paths(front_rs, c)),
    }


def isbg(p):
    r, g, b = p
    return r - g > 45 and b - g > 45


def build_sheet(path, cols, rows, lying=False):
    im = Image.open(path).convert('RGB')
    W, H = im.size
    px = im.load()

    # 칸 경계: 캐릭터가 없는 빈 줄·빈 열을 찾아 나눔 (Gemini가 칸을 고르게 두지 않을 때가 있음)
    def bands(n_lines, count, want):
        lines = [count(i) for i in range(n_lines)]
        segs, start = [], None
        for i, v in enumerate(lines + [0]):
            if v > 0 and start is None:
                start = i
            elif v == 0 and start is not None:
                segs.append([start, i])
                start = None
        # 너무 작은 조각(잡티)은 버리고, 개수가 맞을 때까지 가장 가까운 조각끼리 합침
        big = max(b - a for a, b in segs)
        segs = [s for s in segs if s[1] - s[0] > big * 0.15]
        while len(segs) > want:
            gaps = [segs[i + 1][0] - segs[i][1] for i in range(len(segs) - 1)]
            i = gaps.index(min(gaps))
            segs[i:i + 2] = [[segs[i][0], segs[i + 1][1]]]
        if len(segs) != want:
            # 줄·칸이 붙어 있으면: 고르게 나눈 경계 근처에서 그림이 가장 적은 줄을 경계로
            win = n_lines // (want * 4)
            cuts = [0]
            for k in range(1, want):
                c = k * n_lines // want
                cuts.append(min(range(c - win, c + win + 1), key=lambda i: (lines[i], abs(i - c))))
            cuts.append(n_lines)
            return [(cuts[k], cuts[k + 1]) for k in range(want)]
        # 조각 사이 빈 곳의 가운데를 칸 경계로
        cuts = [0] + [(segs[i][1] + segs[i + 1][0]) // 2 for i in range(want - 1)] + [n_lines]
        return [(cuts[k], cuts[k + 1]) for k in range(want)]

    fgmask = [[not isbg(px[x, y]) for x in range(W)] for y in range(H)]
    col_bands = bands(W, lambda x: sum(1 for y in range(H) if fgmask[y][x]) if sum(1 for y in range(H) if fgmask[y][x]) > 3 else 0, cols)
    row_bands = bands(H, lambda y: sum(fgmask[y]) if sum(fgmask[y]) > 3 else 0, rows)
    boxes = {}
    for ry in range(rows):
        for cx in range(cols):
            x0, x1 = col_bands[cx]
            y0, y1 = row_bands[ry]
            # 칸 안에서 가장 큰 덩어리만 캐릭터로 봄 (Gemini 반짝이 표시 같은 잡티는 배경으로)
            seen = set()
            comps = []
            for y in range(y0, y1):
                for x in range(x0, x1):
                    if (x, y) in seen or isbg(px[x, y]):
                        continue
                    stack, comp = [(x, y)], []
                    seen.add((x, y))
                    while stack:
                        a, b = stack.pop()
                        comp.append((a, b))
                        for na, nb in ((a + 1, b), (a - 1, b), (a, b + 1), (a, b - 1)):
                            if x0 <= na < x1 and y0 <= nb < y1 and (na, nb) not in seen and not isbg(px[na, nb]):
                                seen.add((na, nb))
                                stack.append((na, nb))
                    comps.append(comp)
            comps.sort(key=len, reverse=True)
            # 줄 사이가 붙은 시트에서 이웃 칸 그림(윗줄 구두, 아랫줄 머리)이 칸 경계에 걸쳐 들어온 작은 조각도 버림
            # 본체(가장 큰 덩어리)의 위아래 범위 밖에 따로 떨어진 작은 조각 = 이웃 줄 그림
            top = min(q[1] for q in comps[0])
            bot = max(q[1] for q in comps[0])
            edge = lambda comp: any(b in (y0, y1 - 1) or a in (x0, x1 - 1) for a, b in comp) or max(q[1] for q in comp) < top or min(q[1] for q in comp) > bot
            for comp in comps[1:]:
                if len(comp) < len(comps[0]) * 0.05 or (len(comp) < len(comps[0]) * 0.25 and edge(comp)):
                    for a, b in comp:
                        px[a, b] = (255, 0, 255)
            keep = [p for c in comps if c is comps[0] or (len(c) >= len(comps[0]) * 0.05 and not (len(c) < len(comps[0]) * 0.25 and edge(c))) for p in c]
            xs = [p[0] for p in keep]
            ys = [p[1] for p in keep]
            boxes[(ry, cx)] = (min(xs), min(ys), max(xs) + 1, max(ys) + 1)
    # 서 있는 그림은 키, 누운 그림은 몸 길이(가로)를 TH에 맞춤
    scale = max((b[2] - b[0]) if lying else (b[3] - b[1]) for b in boxes.values()) / TH
    fg = Image.new('RGB', (W, H), (255, 0, 255))
    fpx = fg.load()
    for y in range(H):
        for x in range(W):
            if not isbg(px[x, y]):
                fpx[x, y] = px[x, y]
    q = fg.quantize(colors=48, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    pal = q.getpalette()
    qp = q.load()
    colors = {i: '#%02x%02x%02x' % tuple(pal[i * 3:i * 3 + 3]) for i in range(48)}
    out = {}
    for key, (bx0, by0, bx1, by1) in boxes.items():
        w, h = round((bx1 - bx0) / scale), round((by1 - by0) / scale)
        grid = []
        for y in range(h):
            row = []
            for x in range(w):
                sx0 = bx0 + int(x * scale)
                sx1 = max(sx0 + 1, bx0 + int((x + 1) * scale))
                sy0 = by0 + int(y * scale)
                sy1 = max(sy0 + 1, by0 + int((y + 1) * scale))
                cnt, bgc = {}, 0
                for yy in range(sy0 + (sy1 - sy0) // 4, sy1 - (sy1 - sy0) // 4 or sy1):
                    for xx in range(sx0 + (sx1 - sx0) // 4, sx1 - (sx1 - sx0) // 4 or sx1):
                        if isbg(px[xx, yy]):
                            bgc += 1
                        else:
                            c = qp[xx, yy]
                            cnt[c] = cnt.get(c, 0) + 1
                row.append(max(cnt, key=cnt.get) if sum(cnt.values()) > bgc else None)
            grid.append(row)
        out[key] = grid
    # 시트 전체에서 거의 같은 색을 합침 (많이 쓰인 색 쪽으로)
    area = {}
    for g in out.values():
        for row in g:
            for c in row:
                if c is not None:
                    area[c] = area.get(c, 0) + 1
    rgb = {k: tuple(int(colors[k][i:i + 2], 16) for i in (1, 3, 5)) for k in area}
    keep, mapping = [], {}
    for k in sorted(area, key=lambda k: -area[k]):
        # 어두운 색끼리는 눈으로 거의 구분되지 않아 더 넓게 합침 (색마다 path 머리가 붙어 글자 수가 늘어남)
        near = next((j for j in keep if sum((a - b) ** 2 for a, b in zip(rgb[k], rgb[j])) ** 0.5 < (34 if max(rgb[k] + rgb[j]) < 80 else 18)), None)
        mapping[k] = k if near is None else near
        if near is None:
            keep.append(k)
    sprites = {}
    for key, g in out.items():
        g2 = [[mapping[c] if c is not None else None for c in row] for row in g]
        g2 = drop_rare(g2, rgb, 3)
        sprites[key] = {'w': len(g2[0]), 'h': len(g2), 'svg': stroke_paths(rects(g2), colors)}
    return sprites


def drop_rare(g, rgb, n):
    """그림 하나에서 n점 이하로만 쓰인 색은 그 그림 안의 가장 가까운 색으로 (색 하나가 path 하나)"""
    cnt = {}
    for row in g:
        for c in row:
            if c is not None:
                cnt[c] = cnt.get(c, 0) + 1
    big = [c for c in cnt if cnt[c] > n]
    if not big:
        return g
    to = {c: (c if c in big else min(big, key=lambda b: sum((x - y) ** 2 for x, y in zip(rgb[c], rgb[b])))) for c in cnt}
    return [[to[c] if c is not None else None for c in row] for row in g]


RANKS = ['boss', 'reviewer', 'writer', 'worker', 'scout', 'intern']  # 부장·팀장·과장·대리·사원·인턴
BASE_POSES = ['stand', 'walkF', 'sideA', 'sideB', 'back', 'paper', 'mug', 'stretch']
# v2 시트 A의 5번째 칸은 Gemini가 정면 선 모습으로 그려 'stand2'로 받고 쓰지 않음 (reachB는 read로 대신)
EXTRA_A = ['typeA', 'typeB', 'read', 'reachA', 'stand2', 'troubleA', 'troubleB']
EXTRA_B = ['mug1', 'mug2', 'mug3', 'leanL', 'leanR', 'dozeA', 'dozeB']
EXTRA_C = ['lieA', 'lieB']  # 소파에 누워 자는 모습 (가로)


if __name__ == '__main__':
    args = sys.argv[1:]
    out_path = args[-1]
    m = build_map(args[0])
    art = {r: {} for r in RANKS}
    sheets = [(args[1], BASE_POSES)]
    if len(args) > 3:
        sheets.append((args[2], EXTRA_A))
    if len(args) > 4:
        sheets.append((args[3], EXTRA_B))
    if len(args) > 5:
        sheets.append((args[4], EXTRA_C))
    for path, names in sheets:
        sp = build_sheet(path, len(names), len(RANKS), lying=names is EXTRA_C)
        for (ry, cx), s in sp.items():
            art[RANKS[ry]][names[cx]] = s
    sizes = {r: sum(len(s['svg']) for s in v.values()) // len(v) for r, v in art.items()}
    print('map back', len(m['back']), 'front', len(m['front']), 'avg sprite', sizes)
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write('// 자동 생성: tools/art/build_art.py (Gemini 그림을 도트 SVG로 바꾼 것). 손으로 고치지 말 것.\n')
        f.write('export type Sprite = { w: number; h: number; svg: string }\n')
        f.write(f'export const TH = {TH} // 캐릭터 키(도트)\n')
        f.write(f'export const MAP = {json.dumps(m, ensure_ascii=False)} as const\n')
        f.write(f'export const SPRITES: Record<string, Record<string, Sprite>> = {json.dumps(art, ensure_ascii=False)}\n')
