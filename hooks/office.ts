// ── 사무실 현황판: 에이전트를 직급별 고정 자리로 그림 ─────────────────────────
// 자리는 늘 그대로 있고, 일이 들어오면 그 자리의 불이 켜지는 방식이라 화면이 흔들리지 않음.
import type { FlowNode } from '../types'
import { seconds, type FlowView } from './flow'
import { L, textWidth } from './i18n'

const HANGUL = /[가-힯]/
// 한국어가 아닐 때만 직급 뒤 괄호 앞에 공백
const sp = (): string => (HANGUL.test(L.title.boss) ? '' : ' ')

export type DeskKey = 'reviewer' | 'writer' | 'worker' | 'scout'

// 직급·역할 이름은 언어 표(L.title, L.duty)에서 읽음
type Rank = keyof typeof L.title
const rank = <T extends object>(t: Rank, duty: string, rest: T) => ({
  get title() {
    return L.title[t]
  },
  get duty() {
    return L.duty[duty] ?? duty
  },
  ...rest,
})

export const DESKS: { key: DeskKey; title: string; duty: string; color: string }[] = [
  rank('reviewer', 'reviewer', { key: 'reviewer' as const, color: '#b23a30' }),
  rank('writer', 'writer', { key: 'writer' as const, color: '#6b4f96' }),
  rank('worker', 'worker', { key: 'worker' as const, color: '#a8701a' }),
  rank('scout', 'scout', { key: 'scout' as const, color: '#2e7d4f' }),
]
export const INTERN = rank('intern', 'intern', { color: '#4f7c8f', seats: 4 })
const BOSS = rank('boss', 'main', { color: '#2b5c8a' })

// 모드의 역할 에이전트는 제 자리로, 그 밖의 에이전트(Explore·general-purpose·fork 등)는 인턴(null)
export function deskOf(n: FlowNode): DeskKey | null {
  return DESKS.some(d => d.key === n.role) ? (n.role as DeskKey) : null
}

export type DeskModels = Record<DeskKey, string>

// last: 가장 늦게 시작한 일(실행 중 포함), done: 가장 늦게 끝난 일 (보고·막힘·지난 일은 done 기준)
export type DeskState = { running: FlowNode[]; last?: FlowNode; done?: FlowNode; count: number; out: number }

export function deskStates(nodes: FlowNode[]): Record<DeskKey, DeskState> {
  const out = {} as Record<DeskKey, DeskState>
  for (const d of DESKS) out[d.key] = { running: [], count: 0, out: 0 }
  for (const n of nodes) {
    if (n.id === 'main') continue
    const k = deskOf(n)
    if (!k) continue
    const s = out[k]
    s.count += 1
    s.out += n.outTokens
    if (n.status === 'running') s.running.push(n)
    if (!s.last || n.startedAt >= s.last.startedAt) s.last = n
    if (n.status !== 'running' && (!s.done || n.endedAt >= s.done.endedAt)) s.done = n
  }
  for (const d of DESKS) out[d.key].running.sort((a, b) => a.startedAt - b.startedAt)
  return out
}

const deskTitle = (key: DeskKey | null): string => DESKS.find(d => d.key === key)?.title ?? INTERN.title

// 인턴 자리: 역할 밖 에이전트와, 한 자리에 동시에 몰린 두 번째 일부터 맡음.
// seats(일 id → 자리 번호)는 장면 쪽에서 저장해 넘김: 이미 앉은 일은 끝날 때까지 그 자리, 책상 주인이 끝나도 인턴 일은 인턴이 계속함.
export type Intern = { node?: FlowNode; helps?: string }
export type InternSeats = Record<string, number>

// 책상 주인이 맡은 일: 인턴 자리에 앉은 일은 빼고 가장 먼저 시작한 일
export function deskOwner(s: DeskState, seats: InternSeats = {}): FlowNode | undefined {
  return s.running.find(n => seats[n.id] === undefined)
}

export function interns(nodes: FlowNode[], seats: InternSeats = {}): { seats: Intern[]; extra: number } {
  const st = deskStates(nodes)
  const jobs: Intern[] = []
  for (const n of nodes) if (n.id !== 'main' && n.status === 'running' && !deskOf(n)) jobs.push({ node: n })
  for (const d of DESKS) {
    const own = deskOwner(st[d.key], seats)
    for (const n of st[d.key].running) if (n !== own) jobs.push({ node: n, helps: d.title })
  }
  jobs.sort((a, b) => (a.node?.startedAt ?? 0) - (b.node?.startedAt ?? 0))
  const out: Intern[] = Array.from({ length: INTERN.seats }, () => ({}))
  const rest: Intern[] = []
  for (const j of jobs) {
    const k = seats[j.node?.id ?? '']
    if (k !== undefined && out[k] && !out[k].node) out[k] = j
    else rest.push(j)
  }
  let extra = 0
  for (const j of rest) {
    let h = 0
    for (const c of j.node?.id ?? '') h = (h * 31 + c.charCodeAt(0)) | 0
    let placed = false
    for (let k = 0; k < INTERN.seats && !placed; k++) {
      const i = (Math.abs(h) + k) % INTERN.seats
      if (!out[i]?.node) {
        out[i] = j
        placed = true
      }
    }
    if (!placed) extra += 1
  }
  return { seats: out, extra }
}

// 일하는 자리 이름만 (안내 줄용: 도구가 바뀔 때마다 글이 바뀌지 않게)
export function busyDesks(view: FlowView): string | null {
  const st = deskStates(view.nodes)
  const busy = DESKS.filter(d => st[d.key].running.length > 0).map(d => {
    const n = st[d.key].running.length
    return `${d.title}${n > 1 ? L.busyCount(n) : ''}`
  })
  const its = interns(view.nodes)
  const ni = its.seats.filter(i => i.node).length
  if (ni) busy.push(L.internsBusy(ni, its.extra))
  return busy.length ? L.atWork(busy.join(', ')) : null
}

// 터미널처럼 그림이 없는 화면용
export function officeLines(view: FlowView, models: DeskModels): string[] {
  const st = deskStates(view.nodes)
  const main = view.nodes.find(n => n.id === 'main')
  const lines = [`${main?.status === 'running' ? '●' : '○'} ${BOSS.title}${sp()}(${BOSS.duty}): ${main?.status === 'running' ? `${L.directing}${main.action ? ` ▸ ${main.action}` : ''}` : L.idle}`]
  for (const d of DESKS) {
    const s = st[d.key]
    const head = `${d.title}${sp()}(${d.duty} · ${s.last?.model || models[d.key]})`
    const cur = s.running[0]
    if (cur) {
      const hand = handFrom(view.nodes, cur)
      lines.push(`● ${head}: ${L.working}${s.running.length > 1 ? L.busyCount(s.running.length) : ''} — ${cur.desc} · ${seconds(view.now - cur.startedAt)}${` ▸ ${cur.action || L.started}`}${hand ? ` ${L.handoff(hand)}` : ''}`)
    } else if (s.last) {
      const mark = s.last.status === 'failed' ? '✗' : '✓'
      lines.push(`${mark} ${head}: ${s.last.status === 'failed' ? L.failed : L.reported} — ${s.last.desc} · ${seconds(s.last.endedAt - s.last.startedAt)}`)
    } else {
      lines.push(`○ ${head}: ${L.idle}`)
    }
  }
  const its = interns(view.nodes).seats.filter(i => i.node)
  if (!its.length) lines.push(`○ ${L.internIdle(INTERN.title, INTERN.seats, INTERN.duty)}: ${L.idle}`)
  for (const i of its) {
    const n = i.node!
    lines.push(`● ${INTERN.title}${sp()}(${i.helps ? L.internHelps(i.helps) : INTERN.duty} · ${n.model}): ${n.desc} · ${seconds(view.now - n.startedAt)}${` ▸ ${n.action || L.started}`}`)
  }
  return lines
}

// 앞 사람 결과를 넘겨받은 일: 그 사람이 끝난 뒤 처음 맡긴 일만 인계로 봄
// (그 뒤 잇달아 맡긴 일까지 모두 인계로 표시하면 과장됨)
export function handFrom(nodes: FlowNode[], n: FlowNode): string | null {
  const prev = n.after ? nodes.find(x => x.id === n.after) : undefined
  if (!prev || prev.id === 'main') return null
  const first = nodes.find(x => x.parent === n.parent && x.after === n.after)
  return first?.id === n.id ? deskTitle(deskOf(prev)) : null
}

// ── 그리기 ──────────────────────────────────────────────────────────────
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// 한글은 넓게, 영문·숫자는 좁게 세어 픽셀 폭에 맞춰 자름
function fit(s: string, px: number, size: number): string {
  let w = 0
  let i = 0
  const chars = [...s]
  for (; i < chars.length; i++) {
    const c = chars[i] ?? ''
    w += /[ᄀ-ᇿ　-鿿가-힯＀-￯]/.test(c) ? size : size * 0.56
    if (w > px) break
  }
  return i >= chars.length ? s : `${chars.slice(0, Math.max(1, i - 1)).join('')}…`
}

// 사람 한 명: 머리, 머리카락, 상체, 책상, 모니터
function person(cx: number, cy: number, color: string, active: boolean, boss = false): string[] {
  const body = active ? color : '#b9b5ad'
  const out = [
    `<rect class="mon" x="${cx + 16}" y="${cy + 2}" width="20" height="15" rx="2"/>`,
    `<rect x="${cx + 18}" y="${cy + 4}" width="16" height="11" rx="1" fill="${active ? color : '#d9d5cd'}" opacity="${active ? 0.85 : 1}" class="${active ? 'glow' : ''}"/>`,
    `<path d="M${cx - 15} ${cy + 30} Q${cx - 15} ${cy + 13} ${cx} ${cy + 13} Q${cx + 15} ${cy + 13} ${cx + 15} ${cy + 30} Z" fill="${body}"/>`,
    `<circle cx="${cx}" cy="${cy}" r="10" fill="#f0cba8"/>`,
    `<path d="M${cx - 10} ${cy - 1} Q${cx - 10} ${cy - 11} ${cx} ${cy - 11} Q${cx + 10} ${cy - 11} ${cx + 10} ${cy - 1} Q${cx + 4} ${cy - 6} ${cx - 10} ${cy - 1} Z" fill="#3b2f2a"/>`,
    `<rect class="desk" x="${cx - 24}" y="${cy + 27}" width="64" height="6" rx="2"/>`,
  ]
  if (boss) out.push(`<path d="M${cx} ${cy + 14} L${cx - 3} ${cy + 19} L${cx} ${cy + 27} L${cx + 3} ${cy + 19} Z" fill="#b23a30"/>`)
  if (!active) out.push(`<text class="zz" x="${cx + 9}" y="${cy - 9}">z</text>`)
  return out
}

function pill(x: number, y: number, text: string, fill: string): string[] {
  const w = (HANGUL.test(text) ? text.length * 11 : textWidth(text, 11)) + 14 // 한글 글은 예전 폭 그대로
  return [
    `<rect x="${x - w}" y="${y}" width="${w}" height="19" rx="9.5" fill="${fill}"/>`,
    `<text class="pill" x="${x - w / 2}" y="${y + 13.5}" text-anchor="middle">${esc(text)}</text>`,
  ]
}

const DONE = '#3f7d3a'
const FAIL = '#b23a30'
const IDLE = '#9a968f'

export function officeSvg(view: FlowView, width: number, models: DeskModels): string {
  const W = Math.max(320, Math.min(720, width))
  const P = 8
  const st = deskStates(view.nodes)
  const main = view.nodes.find(n => n.id === 'main')
  const out: string[] = []

  // 부장 자리
  const bossH = 78
  const bossActive = main?.status === 'running'
  const totalRunning = DESKS.reduce((a, d) => a + st[d.key].running.length, 0) + view.nodes.filter(n => n.id !== 'main' && n.status === 'running' && !deskOf(n)).length
  const totalDone = DESKS.reduce((a, d) => a + st[d.key].count, 0)
  out.push(`<rect class="room" x="${P}" y="${P}" width="${W - 2 * P}" height="${bossH}" rx="12" stroke="${bossActive ? BOSS.color : 'none'}" stroke-width="2"/>`)
  out.push(...person(P + 34, P + 26, BOSS.color, bossActive, true))
  // 직급 이름 뒤에 역할: 한글 두 글자면 늘 36, 긴 이름(영어 등)은 그만큼 뒤로
  const subX = P + 84 + Math.max(36, Math.ceil(textWidth(BOSS.title, 15)) + 6)
  const bossSubFull = `${BOSS.duty} · ${L.mainDesc}${main?.model ? ` · ${main.model}` : ''}`
  const bossSub = HANGUL.test(bossSubFull) ? bossSubFull : fit(bossSubFull, W - P - subX - 100, 11)
  out.push(`<text class="ttl" x="${P + 84}" y="${P + 26}">${esc(BOSS.title)}</text>`, `<text class="sub" x="${subX}" y="${P + 26}">${esc(bossSub)}</text>`)
  const bossLine = bossActive ? (main?.action ? `▸ ${main.action}` : L.bossDirecting) : L.bossWaiting
  out.push(`<text class="act" x="${P + 84}" y="${P + 46}">${esc(fit(bossLine, W - P * 2 - 100, 12))}</text>`)
  out.push(`<text class="sub" x="${P + 84}" y="${P + 65}">${esc(L.bossCount(totalRunning, totalDone))}</text>`)
  out.push(...pill(W - P - 10, P + 12, bossActive ? L.directing : L.idle, bossActive ? BOSS.color : IDLE))

  // 직원 자리
  const cols = W >= 600 ? 4 : 2
  const gap = 8
  const rowGap = 20
  const cw = (W - 2 * P - (cols - 1) * gap) / cols
  const ch = 150
  const top = P + bossH + 30
  const rowsN = Math.ceil(DESKS.length / cols)
  const busX = W / 2
  const links: string[] = []

  DESKS.forEach((d, i) => {
    const s = st[d.key]
    const x = P + (i % cols) * (cw + gap)
    const y = top + Math.floor(i / cols) * (ch + rowGap)
    const cur = s.running[0]
    const active = cur !== undefined
    const last = s.last
    const status = active ? 'run' : last?.status === 'failed' ? 'fail' : last ? 'done' : 'idle'

    // 부장 자리에서 일하는 자리로 지시선: 가운데 통로로 내려가 그 줄 위에서 꺾음
    if (active) {
      const dx = x + cw / 2
      links.push(`<path class="order" d="M${busX} ${P + bossH} V${y - rowGap / 2 - 2} H${dx} V${y}" stroke="${d.color}"/>`)
    }

    out.push(`<rect class="card" x="${x}" y="${y}" width="${cw}" height="${ch}" rx="10" stroke="${active ? d.color : status === 'fail' ? FAIL : ''}" stroke-width="${active ? 2.4 : status === 'fail' ? 1.6 : 1}"/>`)
    out.push(...person(x + 26, y + 26, d.color, active))
    // 이름표
    out.push(`<text class="ttl" x="${x + 72}" y="${y + 22}">${esc(fit(d.title, cw - 94, 15))}</text>`)
    out.push(`<text class="sub" x="${x + 72}" y="${y + 39}">${esc(d.duty)} · ${esc(cur?.model || last?.model || models[d.key])}</text>`)

    // 상태 표시
    const label = active ? (s.running.length > 1 ? L.deskBusyN(s.running.length) : L.working) : status === 'fail' ? L.failed : status === 'done' ? L.reported : L.idle
    const tone = active ? d.color : status === 'fail' ? FAIL : status === 'done' ? DONE : IDLE
    if (cw >= 200) out.push(...pill(x + cw - 8, y + 8, label, tone))
    else out.push(`<circle cx="${x + cw - 12}" cy="${y + 14}" r="5" fill="${tone}" class="${active ? 'blink' : ''}"/>`)

    // 말풍선: 맡은 일과 지금 하는 일
    const by = y + 66
    const bw = cw - 16
    out.push(`<path class="bubble" d="M${x + 8} ${by + 8} Q${x + 8} ${by} ${x + 16} ${by} H${x + 30} L${x + 34} ${by - 6} L${x + 40} ${by} H${x + 8 + bw - 8} Q${x + 8 + bw} ${by} ${x + 8 + bw} ${by + 8} V${by + 50} Q${x + 8 + bw} ${by + 58} ${x + 8 + bw - 8} ${by + 58} H${x + 16} Q${x + 8} ${by + 58} ${x + 8} ${by + 50} Z"/>`)
    const textW = bw - 16
    let l1 = ''
    let l2 = ''
    let l3 = ''
    if (cur) {
      l1 = cur.desc
      l2 = `▸ ${cur.action || L.started}`
      const hand = handFrom(view.nodes, cur)
      l3 = hand ? L.handoff(hand) : L.inProgress(d.duty)
    } else if (last) {
      l1 = last.desc
      l2 = status === 'fail' ? L.stopped : L.took(seconds(last.endedAt - last.startedAt))
      const hand = handFrom(view.nodes, last)
      l3 = hand ? L.handDone(hand) : L.toolsN(last.tools)
    } else {
      l1 = L.noTask
    }
    out.push(`<text class="task" x="${x + 16}" y="${by + 17}">${esc(fit(l1, textW, 12.5))}</text>`)
    if (l2) out.push(`<text class="act" x="${x + 16}" y="${by + 34}">${esc(fit(l2, textW, 11.5))}</text>`)
    const isHand = l3.startsWith('←')
    if (l3) out.push(`<text class="${isHand ? 'hand' : 'sub'}" x="${x + 16}" y="${by + 50}"${isHand ? ` fill="${d.color}"` : ''}>${esc(fit(l3, textW, 11))}</text>`)

    // 아래: 처리 건수
    const foot = cur ? L.footRun(seconds(view.now - cur.startedAt), s.count) : L.footDone(s.count, s.out ? `${Math.round(s.out / 100) / 10}k` : '')
    out.push(`<text class="sub" x="${x + 10}" y="${y + ch - 9}">${esc(fit(foot, cw - 20, 11))}</text>`)
  })

  const H = top + rowsN * (ch + rowGap) - rowGap + P
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`,
    '<style>',
    '.floor{fill:#efebe3}.room{fill:#e3ecf5}.card{fill:#ffffff;stroke:#dcd8d0}',
    '.desk{fill:#b08d63}.mon{fill:#4a4640}.bubble{fill:#f6f3ee;stroke:#e2ddd4;stroke-width:1}',
    '.ttl{font:700 15px sans-serif;fill:#1b1a18}.sub{font:11px sans-serif;fill:#6b6862}',
    '.task{font:600 12.5px sans-serif;fill:#1b1a18}.act{font:11.5px monospace;fill:#3d3b37}.hand{font:600 11px sans-serif}',
    '.pill{font:700 11px sans-serif;fill:#ffffff}.zz{font:italic 700 11px sans-serif;fill:#9a968f}',
    '.order{fill:none;stroke-width:2;stroke-dasharray:6 4;animation:flow 1s linear infinite}',
    '.glow{animation:glow 1.4s ease-in-out infinite}.blink{animation:glow 1.2s ease-in-out infinite}',
    '@keyframes flow{to{stroke-dashoffset:-20}}@keyframes glow{0%,100%{opacity:.95}50%{opacity:.35}}',
    '@media (prefers-color-scheme: dark){.floor{fill:#17181a}.room{fill:#1f2a36}.card{fill:#1e1f22;stroke:#34363a}',
    '.desk{fill:#6b5640}.mon{fill:#0f0f10}.bubble{fill:#2a2c30;stroke:#3a3c41}.ttl,.task{fill:#ecebe8}.sub{fill:#a6a39d}.act{fill:#c9c7c2}}',
    '</style>',
    `<rect class="floor" x="0" y="0" width="${W}" height="${H}" rx="14"/>`,
    ...links,
    ...out,
    '</svg>',
  ].join('')
}
