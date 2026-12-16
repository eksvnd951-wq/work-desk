// ── 사무실 장면: 도트 지도 위에서 직원들이 일하고 쉬고 보고하러 걸어 다님 ─────────────
// 그림은 office-art.ts (Gemini 그림을 도트 SVG로 바꾼 것). 여기서는 누가 어디서 무엇을 하는지 정하고 그림.
// 패널은 몇 초마다 다시 그려지므로, 애니메이션은 늘 "지금 시각" 기준의 음수 지연으로 이어 붙여 끊기지 않게 함.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { FlowNode } from '../types'
import { seconds, type FlowView } from './flow'
import { L, textWidth } from './i18n'
import { MAP, SPRITES, TH, type Sprite } from './office-art'
import { DESKS, INTERN, deskOwner, deskStates, handFrom, interns, type DeskKey, type DeskModels, type Intern, type InternSeats } from './office'

type Pt = [number, number]
type Station = 'seat' | 'iseat' | 'shelf' | 'board' | 'report' | 'coffee' | 'tea' | 'stretch' | 'sofa'
type InternKey = 'i0' | 'i1' | 'i2' | 'i3'
type Who = DeskKey | 'boss' | InternKey
const INTERNS: InternKey[] = ['i0', 'i1', 'i2', 'i3']
const isIntern = (w: Who): w is InternKey => w.startsWith('i') && w.length === 2

// 저장 모양은 types/index.d.ts와 같게 (자리 이름은 문자열로 저장)
export type Move = { st: string; spot: Pt; from: Pt; fromSt: string; at: number }
export const officeMoves = atom({ plugin: 'work-desk', key: 'officeMoves' } as const, {} as Record<string, Move>, { shape: 'moves-1' })
// 인턴 자리 배정 (일 id → 자리 번호): 일이 끝날 때까지 자리를 바꾸지 않게 저장
export const internSeats = atom({ plugin: 'work-desk', key: 'internSeats' } as const, {} as InternSeats, { shape: 'iseats-1' })
export type OfficeState = { moves: Record<string, Move>; seats: InternSeats }

// ── 지도 위 자리 (지도 좌표 320×320, 캐릭터 발끝) ─────────────────────────
const HUB: Pt = [160, 166]
const SEAT: Record<Exclude<Who, 'boss'>, Pt> = {
  // 앉은 사람의 엉덩이가 의자 등받이(앞층) 뒤에 오는 높이
  reviewer: [91, 141], writer: [137, 141], worker: [183, 141], scout: [229, 141],
  i0: [109, 216], i1: [143, 216], i2: [177, 216], i3: [211, 216],
}
const BOSS_SEAT: Pt = [160, 58]
const SPOTS: Record<Exclude<Station, 'seat' | 'iseat'>, Pt[]> = {
  shelf: [[30, 80], [46, 80]],
  board: [[252, 70], [268, 70]],
  report: [[148, 86], [172, 86]],
  coffee: [[42, 300], [68, 296]],
  tea: [[79, 302], [109, 302]],
  stretch: [[252, 214], [268, 220]],
  sofa: [[256, 294], [276, 294]],
}
const LIE_DY = -12.5 // 누운 몸 아래끝을 방석 앞끝(281.5)에: 소파 앞 자리(294)와의 차이
// 통로(HUB)에서 각 자리까지 가는 길: 칸막이 책상 줄(y 110~150)과 인턴 책상(x 92~228)을 비켜 감
function fromHub(st: Station, spot: Pt): Pt[] {
  const [x, y] = spot
  switch (st) {
    case 'seat':
    case 'stretch':
      return [[x, 166], spot]
    case 'iseat':
      return [[235, 166], [235, 232], [x, 232], spot]
    case 'shelf':
      return [[38, 166], [38, y], spot]
    case 'board':
      return [[262, 166], [262, y], spot]
    case 'report':
      return [[262, 166], [262, 86], [x, 86], spot]
    case 'coffee':
    case 'tea':
      return [[86, 166], [86, y], spot]
    case 'sofa':
      return [[232, 166], [232, 294], [x, 294], spot]
    default:
      return [spot] // 이전 판에 저장된 모르는 자리 이름
  }
}
function route(m: Move): Pt[] {
  // 같은 곳 안에서 옆자리로 옮길 때는 바로 감
  if (m.fromSt === m.st) return [m.from, m.spot]
  const back = [...fromHub(m.fromSt as Station, m.from)].reverse()
  const pts: Pt[] = [m.from, ...back, HUB, ...fromHub(m.st as Station, m.spot)]
  return pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1]?.[0] || p[1] !== pts[i - 1]?.[1])
}
const dist = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])
const SPEED = 40 // 지도 칸/초
const HOLD_MS = 8000 // 도착한 뒤 이만큼은 다른 곳으로 가지 않음 (도구가 1~2초마다 바뀌어도 오가지 않게)
const travelMs = (m: Move): number => {
  const pts = route(m)
  return (pts.slice(1).reduce((a, q, i) => a + dist(pts[i]!, q), 0) / SPEED) * 1000
}

// ── 누가 무엇을 하는지 ─────────────────────────────────────────────────
type Act = { st: Station; frames: string[]; period: number; emote?: string; status: string; task?: string; busy?: boolean }

const SHELF_TOOLS = /^(Grep|Glob|WebSearch|WebFetch|ToolSearch|search_session_transcripts|list_sessions|list_events)\b/
const BOARD_TOOLS = /^(read_board|share_note)\b/
const READ_TOOLS = /^(Read|NotebookRead)\b/
const REPORT_MS = 15000
const TROUBLE_MS = 60000
const REST_SLOT_MS = 45000
// label은 언어 표(L.rest)의 키
const RESTS: { st: Station; frames: string[]; period: number; emote?: string; label: keyof typeof L.rest }[] = [
  { st: 'seat', frames: ['back'], period: 1, label: 'seat' },
  { st: 'coffee', frames: ['mug1', 'mug2', 'mug3'], period: 3, emote: '♨', label: 'coffee' },
  { st: 'tea', frames: ['mug1', 'mug2', 'mug3'], period: 3.6, emote: '♨', label: 'tea' },
  { st: 'stretch', frames: ['leanL', 'stretch', 'leanR'], period: 2.4, label: 'stretch' },
  { st: 'sofa', frames: ['dozeA', 'dozeB'], period: 2.4, emote: 'z', label: 'sofa' },
  { st: 'seat', frames: ['back'], period: 1, label: 'seat' },
]

function hash(s: string): number {
  let h = 0
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0
  return Math.abs(h)
}

// 일하는 중인 한 건: 도구에 따라 자리·책장·메모판
function runningAct(cur: FlowNode, nodes: FlowNode[], seat: Station, prefix = ''): Act {
  const hand = handFrom(nodes, cur)
  const task = cur.desc
  const busy = true
  if (!cur.action) return { st: seat, frames: ['back'], period: 1, emote: '…', status: prefix + (hand ? L.handStart(hand) : L.thinking), task, busy }
  if (SHELF_TOOLS.test(cur.action)) return { st: 'shelf', frames: ['reachA', 'reachB'], period: 1.2, emote: '?', status: `${prefix}${L.searching}`, task, busy }
  if (BOARD_TOOLS.test(cur.action)) return { st: 'board', frames: ['reachA', 'reachB'], period: 1.6, status: `${prefix}${L.boardLook}`, task, busy }
  if (READ_TOOLS.test(cur.action)) return { st: seat, frames: ['read'], period: 1, status: `${prefix}${L.reading}`, task, busy }
  return { st: seat, frames: ['typeA', 'typeB'], period: 0.36, status: `${prefix}${L.typing}`, task, busy }
}

function deskAct(key: DeskKey, nodes: FlowNode[], st: ReturnType<typeof deskStates>[DeskKey], now: number, seats: InternSeats): Act {
  const cur = deskOwner(st, seats)
  if (cur) return runningAct(cur, nodes, 'seat')
  const last = st.done
  if (last && last.status === 'failed' && now - last.endedAt < TROUBLE_MS) {
    return { st: 'seat', frames: ['troubleA', 'troubleB'], period: 1, emote: '💧', status: L.stuck, task: last.desc }
  }
  if (last && now - last.endedAt < REPORT_MS) {
    return { st: 'report', frames: ['paper'], period: 1, emote: '!', status: L.reporting, task: last.desc }
  }
  const pick = RESTS[hash(`${key}:${Math.floor(now / REST_SLOT_MS)}`) % RESTS.length] ?? RESTS[0]!
  return { st: pick.st, frames: pick.frames, period: pick.period, emote: pick.emote, status: L.rest[pick.label], task: last ? L.lastTask(last.desc) : undefined }
}

// 인턴: 맡은 일이 있으면 그 일, 없으면 인턴 책상에서 대기 (의자를 늘 채움)
function internAct(i: Intern, nodes: FlowNode[]): Act {
  if (i.node) return runningAct(i.node, nodes, 'iseat', i.helps ? L.helpsPrefix(i.helps) : '')
  return { st: 'iseat', frames: ['back'], period: 1, status: L.idle }
}

function bossAct(view: FlowView, busy: number): Act {
  const main = view.nodes.find(n => n.id === 'main')
  const on = main?.status === 'running'
  if (busy > 0) return { st: 'seat', frames: ['stand'], period: 1, emote: '!', status: L.bossBusy(busy), busy: on }
  if (on) return { st: 'seat', frames: ['stand'], period: 1, emote: '…', status: main?.action ? L.bossSelf(main.action) : L.bossThinking, busy: true }
  return { st: 'seat', frames: ['mug1', 'mug2', 'mug3'], period: 4, status: L.bossCoffee }
}

type Plan = { who: Who; act: Act }

function plans(view: FlowView, seats: InternSeats = {}): Plan[] {
  const st = deskStates(view.nodes)
  const its = interns(view.nodes, seats).seats
  const busy = DESKS.filter(d => deskOwner(st[d.key], seats)).length + its.filter(i => i.node).length
  return [
    { who: 'boss', act: bossAct(view, busy) },
    ...DESKS.map(d => ({ who: d.key as Who, act: deskAct(d.key, view.nodes, st[d.key], view.now, seats) })),
    ...INTERNS.map((k, i) => ({ who: k as Who, act: internAct(its[i] ?? {}, view.nodes) })),
  ]
}

// 같은 곳에 여럿이면 옆 자리로. 이미 그곳에 있던 사람은 제자리를 지키고, 자리가 모자라면 조금씩 비켜 섬
function spotsFor(ps: Plan[], moves: Record<string, Move> = {}, now = 0): Record<string, Pt> {
  const used: Record<string, Set<number>> = {}
  const out: Record<string, Pt> = {}
  const at = (st: keyof typeof SPOTS, i: number): Pt => {
    const list = SPOTS[st]
    const base = list[i % list.length] ?? list[0]!
    const k = Math.floor(i / list.length)
    return [base[0] + 8 * k, base[1] - 4 * k]
  }
  const away = ps.filter(p => p.who !== 'boss' && p.act.st !== 'seat' && p.act.st !== 'iseat')
  const indexOf = (st: keyof typeof SPOTS, pt: Pt): number | undefined =>
    [...Array(SPOTS[st].length * 4).keys()].find(j => at(st, j)[0] === pt[0] && at(st, j)[1] === pt[1])
  // 다른 곳으로 가기로 했지만 아직 붙들려 그 자리에 그려지는 사람의 자리도 비워 둠
  for (const p of ps) {
    const old = moves[p.who]
    // 붙들려 있는 사람만 (걷는 중이거나 막 도착): 이미 떠날 사람의 자리는 비어 있는 것으로 봄
    if (!old || away.includes(p) || !(old.st in SPOTS) || !(old.at > 0 && now - old.at < travelMs(old) + HOLD_MS)) continue
    const i = indexOf(old.st as keyof typeof SPOTS, old.spot)
    if (i !== undefined) (used[old.st] ??= new Set()).add(i)
  }
  // 먼저 제자리 지키기, 다음 새로 온 사람
  for (const keep of [true, false]) {
    for (const p of away) {
      if (out[p.who]) continue
      const st = p.act.st as keyof typeof SPOTS
      const taken = (used[st] ??= new Set())
      const old = moves[p.who]
      if (keep) {
        if (old?.st !== st) continue
        const i = indexOf(st, old.spot)
        // 비켜 선 자리(넘친 자리)는 지키지 않음: 제자리가 비면 그리로 옮김
        if (i === undefined || i >= SPOTS[st].length || taken.has(i)) continue
        taken.add(i)
        out[p.who] = at(st, i)
      } else {
        let i = 0
        while (taken.has(i)) i++
        taken.add(i)
        out[p.who] = at(st, i)
      }
    }
  }
  for (const p of ps) {
    if (p.who === 'boss') out.boss = BOSS_SEAT
    else if (p.act.st === 'seat' || p.act.st === 'iseat') out[p.who] = SEAT[p.who]
  }
  return out
}

// 목표 자리가 바뀌면 출발점과 시각을 기록 (그려질 때 걸어가는 모습으로)
export async function syncOffice($: EngineInterface, view: FlowView): Promise<void> {
  // 인턴 자리: 앉아 있던 일은 그대로, 새 일만 빈 자리에
  const oldSeats = await read($, internSeats)
  const seats: InternSeats = {}
  interns(view.nodes, oldSeats).seats.forEach((it, i) => {
    if (it.node) seats[it.node.id] = i
  })
  if (JSON.stringify(seats) !== JSON.stringify(oldSeats)) await update($, internSeats, () => seats)
  const moves = await read($, officeMoves)
  const ps = plans(view, seats)
  const spots = spotsFor(ps, moves, view.now)
  let changed = false
  const next: Record<string, Move> = { ...moves }
  for (const p of ps) {
    if (p.who === 'boss') continue
    const spot = spots[p.who]
    if (!spot) continue
    const old = moves[p.who]
    if (!old) {
      next[p.who] = { st: p.act.st, spot, from: spot, fromSt: p.act.st, at: 0 }
      changed = true
    } else if (old.spot[0] !== spot[0] || old.spot[1] !== spot[1]) {
      // 걷는 중이거나 막 도착했으면 이번에는 그대로 둠
      if (old.at > 0 && view.now - old.at < travelMs(old) + HOLD_MS) continue
      // 걷던 중이면 그 목적지에서 출발한 것으로 봄 (도트 화면이라 차이가 거의 없음)
      next[p.who] = { st: p.act.st, spot, from: old.spot, fromSt: old.st, at: view.now }
      changed = true
    }
  }
  if (changed) await update($, officeMoves, () => next)
}

// 누가 걷고 있으면 패널을 계속 다시 그리게 (도착 모습을 제때 넣으려고)
export async function officeWalking($: EngineInterface, now: number): Promise<boolean> {
  const moves = await read($, officeMoves)
  return Object.values(moves).some(m => m.at > 0 && now - m.at < travelMs(m) + 5000)
}

export async function officeView($: EngineInterface): Promise<OfficeState> {
  return { moves: await read($, officeMoves), seats: await read($, internSeats) }
}

// ── 그리기 ──────────────────────────────────────────────────────────────
const S = 22.4 / TH // 캐릭터 도트 → 지도 칸 (키 22.4칸)
const rankOf = (w: Who): string => (isIntern(w) ? 'intern' : w)
const titleOf = (w: Who): string => (w === 'boss' ? L.title.boss : isIntern(w) ? INTERN.title : (DESKS.find(d => d.key === w)?.title ?? ''))
const colorOf = (w: Who): string => (w === 'boss' ? '#2b5c8a' : isIntern(w) ? INTERN.color : (DESKS.find(d => d.key === w)?.color ?? '#5a5751'))
// 추가 동작 그림이 아직 없으면 기본 그림으로
const FALLBACK: Record<string, string> = {
  typeA: 'back', typeB: 'back', read: 'back', reachA: 'back', reachB: 'reachA', troubleA: 'stand', troubleB: 'stand',
  mug1: 'mug', mug2: 'mug', mug3: 'mug', leanL: 'stretch', leanR: 'stretch', dozeA: 'stand', dozeB: 'stand',
  lieA: 'dozeA', lieB: 'dozeB',
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
function fit(s: string, px: number, size: number): string {
  let w = 0
  const chars = [...s]
  for (let i = 0; i < chars.length; i++) {
    w += /[ᄀ-ᇿ　-鿿가-힯＀-￯]/.test(chars[i] ?? '') ? size : size * 0.58
    if (w > px) return `${chars.slice(0, Math.max(1, i - 1)).join('')}…`
  }
  return s
}

function sprite(who: Who, pose: string): Sprite | undefined {
  const set = SPRITES[rankOf(who)]
  return set?.[pose] ?? set?.[FALLBACK[pose] ?? 'stand'] ?? set?.[FALLBACK[FALLBACK[pose] ?? ''] ?? 'stand'] ?? set?.stand
}

// 프레임 여러 장을 번갈아 보이게: 같은 그림이 되풀이되면 한 장으로
function framesOf(who: Who, names: string[]): Sprite[] {
  const out: Sprite[] = []
  for (const n of names) {
    const s = sprite(who, n)
    if (s && !out.includes(s)) out.push(s)
  }
  return out
}

// 같은 그림은 <defs>에 한 번만 두고 <use>로 불러 씀 (인턴 넷이 같은 그림을 나눠 씀)
type Defs = Map<Sprite, string>
function placed(defs: Defs, s: Sprite, flip: boolean, extra = ''): string {
  let id = defs.get(s)
  if (!id) {
    id = `s${defs.size}`
    defs.set(s, id)
  }
  const w = s.w * S
  const h = s.h * S
  const t = flip ? `translate(${(w / 2).toFixed(1)} ${(-h).toFixed(1)}) scale(${-S} ${S})` : `translate(${(-w / 2).toFixed(1)} ${(-h).toFixed(1)}) scale(${S})`
  return `<use href="#${id}" transform="${t}"${extra}/>`
}

// n장을 period초마다 돌림. 지금 시각 기준으로 위상을 맞춰 다시 그려도 이어짐
function cycle(defs: Defs, frames: Sprite[], period: number, now: number, flip = false): string {
  if (frames.length === 1) return placed(defs, frames[0]!, flip)
  const n = frames.length
  const phase = (now / 1000) % period
  return frames
    .map((f, i) => {
      const delay = -(((n - i) % n) * (period / n) + phase)
      // 움직임을 끈 화면에서는 첫 장만 보이게 (애니메이션이 돌면 덮어씀)
      return placed(defs, f, flip, ` class="fr${n}" style="${i > 0 ? 'opacity:0;' : ''}animation-duration:${period}s;animation-delay:${delay.toFixed(2)}s"`)
    })
    .join('')
}

function emoteSvg(e: string | undefined, x: number, y: number, now: number): string {
  if (!e) return ''
  return `<g class="emo" style="animation-delay:${(-((now / 1000) % 1.6)).toFixed(2)}s"><rect x="${x - 5}" y="${y - 9}" width="10" height="9" rx="2" class="bub"/><path d="M${x - 1} ${y}l1 2.5 1-2.5z" class="bub"/><text x="${x}" y="${y - 2.2}" class="emt">${esc(e)}</text></g>`
}

// level: 0 전부, 1 인턴은 한 장·도착이 4초 넘게 남은 사람은 도착 모습 빼기, 4 걷는 사람은 걷는 모습만, 2 쉬는 사람 동작도 한 장, 3 모두 한 장 (크기 한도를 넘을 때 차례로 줄임)
export function sceneSvg(view: FlowView, office: OfficeState, width: number, models: DeskModels, level = 0): string {
  const now = view.now
  const { moves, seats } = office
  const ps = plans(view, seats)
  const spots = spotsFor(ps, moves, now)
  const st = deskStates(view.nodes)
  const staff = interns(view.nodes, seats)
  const its = staff.seats
  const defs: Defs = new Map()
  const css: string[] = []
  const behind: string[] = [] // 가구 앞면에 가려지는 사람 (부장, 의자에 앉은 사람, 소파에 누운 사람)
  const front: string[] = []
  const yOf = (w: Who): number => (w === 'boss' ? undefined : moves[w]?.spot[1]) ?? spots[w]?.[1] ?? 0
  const order = [...ps].sort((a, b) => yOf(a.who) - yOf(b.who))

  for (const p of order) {
    const m = p.who === 'boss' ? undefined : moves[p.who]
    // 저장된 이동이 있으면 그 자리 (막 도착한 사람은 잠시 그 자리를 지킴)
    const dest = m?.spot ?? spots[p.who]
    if (!dest) continue
    const where = (m?.st ?? p.act.st) as Station
    const single = level >= 3 || (level >= 2 && !p.act.busy) || (level >= 1 && isIntern(p.who))
    // 소파: 누운 그림(시트 C)이 있으면 소파에 눕히고, 없으면 소파 앞에 서서 조는 그림
    // 소파 두 자리에서만 누움 (넘쳐서 비켜 선 사람은 소파 앞에 서서 졸음)
    const onSofa = where === 'sofa' && SPOTS.sofa.some(q => q[0] === dest[0] && q[1] === dest[1])
    const lying = onSofa && !!SPRITES[rankOf(p.who)]?.lieA
    const sitting = p.who !== 'boss' && (where === 'seat' || where === 'iseat')
    const names = lying ? ['lieA', 'lieB'] : p.act.frames
    const frames = framesOf(p.who, single ? names.slice(0, 1) : names)
    const pose = cycle(defs, frames, p.act.period, now, lying && dest[0] > 267)
    // 누우면 둘이 소파 양 끝에 머리를 두도록 조금 벌림
    // 몸 길이 22.4칸 둘이 소파(243~288)에 나란히: 머리는 양쪽 팔걸이 위
    const dx = lying ? (dest[0] > 267 ? 0 : -2) : 0
    const dy = lying ? LIE_DY : 0
    let walk = ''
    let anim = ''
    let timing = ''
    let walkH = 0
    let late = false
    const sampleH = (frames[0]?.h ?? TH) * S
    if (m && m.at > 0 && (m.from[0] !== m.spot[0] || m.from[1] !== m.spot[1])) {
      const pts = route(m)
      const legs = pts.slice(1).map((q, i) => dist(pts[i]!, q))
      const total = legs.reduce((a, b) => a + b, 0)
      const dur = total / SPEED
      const el = (now - m.at) / 1000
      if (el < dur) {
        let acc = 0
        const keys = pts.map((q, i) => {
          if (i > 0) acc += legs[i - 1] ?? 0
          return `${((acc / total) * 100).toFixed(1)}%{transform:translate(${q[0]}px,${q[1]}px)}`
        })
        const id = `mv${p.who}`
        css.push(`@keyframes ${id}{${keys.join('')}}`)
        anim = ` style="animation:${id} ${dur.toFixed(2)}s linear ${(-el).toFixed(2)}s both"`
        // 구간마다 가는 쪽을 봄 (위아래로 갈 때는 앞 구간 방향 그대로). 그림은 오른쪽을 보고 있음
        const firstDx = pts.slice(1).map((q, i) => q[0] - pts[i]![0]).find(v => v !== 0) ?? 1
        let dir = Math.sign(firstDx)
        let at = 0
        const faces: string[] = []
        legs.forEach((len, i) => {
          const dx = pts[i + 1]![0] - pts[i]![0]
          if (dx) dir = Math.sign(dx)
          const a = (at / total) * 100
          at += len
          const b = (at / total) * 100
          const end = i === legs.length - 1 ? 100 : Math.max(a, b - 0.05)
          faces.push(`${a.toFixed(2)}%,${end.toFixed(2)}%{transform:scaleX(${dir})}`)
        })
        css.push(`@keyframes fc${p.who}{${faces.join('')}}`)
        // 걷기 두 장은 모든 단계에서 남김 (한 장이면 미끄러지듯 보임), 걸음마다 몸이 살짝 튐
        const side = framesOf(p.who, level >= 3 ? ['sideA'] : ['sideA', 'sideB'])
        timing = ` style="animation-duration:${dur.toFixed(2)}s;animation-delay:${(-el).toFixed(2)}s"`
        walkH = (side[0]?.h ?? TH) * S
        const stepDelay = (-((now / 1000) % 0.5)).toFixed(2)
        // 도착이 아직 멀면 도착 모습은 다음에 다시 그릴 때 넣음 (걷는 동안 2초마다 다시 그림). 그 사이 걷는 모습은 끝에서도 사라지지 않게
        late = level >= 4 || (level >= 1 && dur - el > 4)
        walk = `<g class="${late ? 'walk2' : 'walk'}"${timing}><g style="animation:fc${p.who} ${dur.toFixed(2)}s linear ${(-el).toFixed(2)}s both"><g class="step" style="animation-delay:${stepDelay}s">${cycle(defs, side, 0.5, now)}</g></g></g>`
      }
    }
    const seated = dx || dy ? `<g transform="translate(${dx} ${dy})">${pose}</g>` : pose
    const color = colorOf(p.who)
    // 일하는 중이면 이름표 위에 오가는 막대 (근무 표시)
    const work = p.act.busy
      ? `<rect x="-7" y="-10.2" width="14" height="2.6" rx="1.3" class="wkt" stroke="${color}"/><rect x="-7" y="-10.2" width="5" height="2.6" rx="1.3" fill="${color}" class="wkb" style="animation-delay:${(-((now / 1000) % 2.2)).toFixed(2)}s"/>`
      : ''
    // 이름표 폭: 두 글자 직급이면 16, 긴 이름(영어 등)은 글 폭만큼 넓힘
    const tagW = Math.max(16, Math.ceil(textWidth(titleOf(p.who), 5) + 4))
    const label = (x: number, y: number): string =>
      `<g transform="translate(${x} ${y.toFixed(1)})">${work}<rect x="${-tagW / 2}" y="-6" width="${tagW}" height="7" rx="2" class="tag" stroke="${color}"/><text x="0" y="-0.6" class="tgt">${esc(titleOf(p.who))}</text></g>` +
      emoteSvg(p.act.emote, x + Math.max(10, tagW / 2 + 2), y + 1, now) // 이름표가 넓으면(영어 등) 말풍선을 오른쪽으로 비킴
    // 도착한 모습의 이름표: 누운 사람은 몸을 가리지 않게 조금 더 위로
    const here = label(dx, dy - sampleH - (lying ? 6 : 3))
    // 걷는 모습은 늘 앞에, 도착한 모습은 의자·소파·부장 책상 뒤에 (같은 이동 애니메이션을 둘 다 씀)
    const pos = `transform="translate(${dest[0]} ${dest[1]})"${anim}`
    if (walk) front.push(`<g ${pos}>${walk.replace(/<\/g>$/, `${label(0, -walkH - 3)}</g>`)}</g>`)
    if (late) continue
    const arrive = walk ? `<g class="arrive"${timing}>${seated}${here}</g>` : seated + here
    const g = `<g ${pos}>${arrive}</g>`
    if (p.who === 'boss' || lying || sitting) behind.push(g)
    else front.push(g)
  }

  // 아래 근무표: 부장·직원 넷·인턴 한 줄. 자리가 고정이라 줄이 생겼다 사라지지 않음
  const rowH = 12
  const top = MAP.h + 4
  const row = (i: number, color: string, left: string, right: string): string => {
    const y = top + i * rowH
    return [
      `<rect x="4" y="${y + 2}" width="4" height="8" rx="1" fill="${color}"/>`,
      `<text x="11" y="${y + 8.6}" class="rl">${esc(left)}</text>`,
      `<text x="${L.rosterX}" y="${y + 8.6}" class="rr">${esc(fit(right, MAP.w - L.rosterX - 4, 6.6))}</text>`,
    ].join('')
  }
  const rows: string[] = []
  ps.filter(p => !isIntern(p.who)).forEach((p, i) => {
    const desk = p.who === 'boss' ? undefined : st[p.who as DeskKey]
    const cur = desk ? deskOwner(desk, seats) : undefined
    const model = p.who === 'boss' ? '' : cur?.model || desk?.done?.model || models[p.who as DeskKey]
    const duty = p.who === 'boss' ? L.duty.main : DESKS.find(d => d.key === p.who)?.duty ?? ''
    const more = (desk?.running.length ?? 1) - 1
    const time = cur ? ` · ${seconds(now - cur.startedAt)}${more > 0 ? L.internExtra(more) : ''}` : ''
    rows.push(row(i, colorOf(p.who), `${titleOf(p.who)} · ${duty}${model ? ` · ${model}` : ''}`, `${p.act.status}${time}${p.act.task ? ` — ${p.act.task}` : ''}`))
  })
  const busyI = its.filter(i => i.node)
  rows.push(
    row(rows.length, INTERN.color, `${INTERN.title} ×${INTERN.seats} · ${INTERN.duty}`,
      busyI.length
        ? L.internRow(busyI.length, staff.extra, busyI.map(i => `${i.node!.desc}${i.helps ? L.internHelpTag(i.helps) : ''}`).join(' / '))
        : L.allIdle),
  )
  const H = top + rows.length * rowH + 2
  const W = MAP.w

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${Math.max(320, Math.min(720, width))}" shape-rendering="crispEdges">`,
    '<style>',
    'text{shape-rendering:auto}',
    '.tag{fill:#fffdf7;stroke-width:.7}.tgt{font:700 5px sans-serif;fill:#2b2622;text-anchor:middle}',
    '.wkt{fill:#fffdf7;stroke-width:.5}.wkb{animation:wkb 1.1s ease-in-out infinite alternate}@keyframes wkb{from{transform:translateX(0)}to{transform:translateX(9px)}}',
    '.bub{fill:#ffffff;stroke:#2b2622;stroke-width:.5}.emt{font:700 6px sans-serif;fill:#2b2622;text-anchor:middle}',
    '.rl{font:700 6.6px sans-serif;fill:#2b2622}.rr{font:6.6px sans-serif;fill:#4a4640}.roster{fill:#f6f3ee}',
    '.fr2,.fr3{animation-timing-function:step-end;animation-iteration-count:infinite}',
    '.fr2{animation-name:f2}.fr3{animation-name:f3}',
    '@keyframes f2{0%{opacity:1}50%,100%{opacity:0}}@keyframes f3{0%{opacity:1}33.33%,100%{opacity:0}}',
    '.walk2{animation:none}',
    '.walk{opacity:0;animation-name:wk;animation-timing-function:linear;animation-fill-mode:both}',
    '.arrive{animation-name:ar;animation-timing-function:linear;animation-fill-mode:both}',
    '@keyframes wk{0%,99.9%{opacity:1}100%{opacity:0}}@keyframes ar{0%,99.9%{opacity:0}100%{opacity:1}}',
    '.step{animation:stp .5s step-end infinite}@keyframes stp{0%{transform:translateY(0)}25%{transform:translateY(-.9px)}50%{transform:translateY(0)}75%{transform:translateY(-.9px)}}',
    '.emo{animation:bob 1.6s ease-in-out infinite}@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-1.5px)}}',
    ...css,
    '@media (prefers-color-scheme: dark){.roster{fill:#1e1f22}.rl{fill:#ecebe8}.rr{fill:#c9c7c2}}',
    '</style>',
    `<defs>${[...defs].map(([sp, id]) => `<g id="${id}">${sp.svg}</g>`).join('')}</defs>`,
    `<rect width="${W}" height="${H}" class="roster"/>`,
    `<rect width="${MAP.w}" height="${MAP.h}" fill="${MAP.bg}"/>`,
    MAP.back,
    ...behind,
    MAP.front,
    ...front,
    ...rows,
    '</svg>',
  ].join('')
}

// 크기 한도: 움직이는 그림은 131,072자까지. 앱이 멈춘 그림으로 다시 쓸 때(움직임 줄이기, 무거울 때)는
// <path/>가 <path></path>로, #색이 rgb(...)로 늘어나므로 그만큼 더해 어림하고, 넘으면 프레임을 차례로 줄임
export const SVG_LIMIT = 125000
const STILL_LIMIT = 129000
const stillLen = (svg: string): number => svg.length + 8 * (svg.match(/\/>/g)?.length ?? 0) + 12 * (svg.match(/="#/g)?.length ?? 0)
export function sceneSvgFit(view: FlowView, office: OfficeState, width: number, models: DeskModels): string | null {
  for (const level of [0, 1, 2, 3, 4]) {
    const svg = sceneSvg(view, office, width, models, level)
    if (svg.length <= SVG_LIMIT && stillLen(svg) <= STILL_LIMIT) return svg
  }
  return null
}

export function sceneAlt(view: FlowView): string {
  return plans(view)
    .map(p => `${titleOf(p.who)}: ${p.act.status}${p.act.task ? ` (${p.act.task})` : ''}`)
    .join(' / ')
}
