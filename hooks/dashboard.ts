// ── 패널 대시보드 그림 (데스크톱·모바일의 Svg용) ──────────────────────────
// 계산은 register.tsx가 하고, 여기서는 받은 값으로 SVG 문자열만 만듦.
import { L, duration } from './i18n'

export type DashData = {
  // 절약량 추정 (에이전트가 한 번도 안 돌았으면 null)
  // life: 모든 세션 누적 (since는 표시용 날짜), 아직 기록이 없으면 null
  saved: {
    usd: number
    off: number
    report: number
    runs: number
    main: string
    life: { usd: number; off: number; runs: number; since: string } | null
  } | null
  elapsedMs: number | null
  gauges: { label: string; pct: number }[]
  turns: number
  tools: number
  lastTurn: { seconds: number; tools: number } | null
  roles: { label: string; color: string; count: number }[]
  models: { name: string; runs: number; input: number; output: number }[]
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s)

export function kTok(n: number): string {
  if (n >= 1_000_000) return `${Math.round(n / 100_000) / 10}M`
  if (n >= 1000) return `${Math.round(n / 100) / 10}k`
  return String(n)
}

export const shortTime = duration

const money = (n: number): string => `${n >= 0 ? '' : '−'}$${Math.abs(n) >= 10 ? Math.abs(n).toFixed(1) : Math.abs(n).toFixed(2)}`

const level = (pct: number): string => (pct >= 85 ? '#b23a30' : pct >= 70 ? '#a8701a' : '#2e7d4f')

const STYLE = [
  '<style>',
  '.card{fill:#ffffff;stroke:#dcd8d0;stroke-width:1}',
  '.track{fill:none;stroke:#e6e2da}',
  '.h{font:600 12.5px sans-serif;fill:#5a5751;letter-spacing:.3px}',
  '.big{font:700 19px sans-serif;fill:#1b1a18}',
  '.mid{font:600 13px sans-serif;fill:#1b1a18}',
  '.sm{font:11.5px sans-serif;fill:#5a5751}',
  '.mono{font:12px monospace;fill:#3d3b37}',
  '.chip{font:600 12px sans-serif;fill:#ffffff}',
  '.bg{fill:#ece9e3}',
  '@media (prefers-color-scheme: dark){',
  '.card{fill:#1e1f22;stroke:#34363a}.track{stroke:#2c2e32}.bg{fill:#2a2c30}',
  '.h{fill:#a6a39d}.big,.mid{fill:#ecebe8}.sm{fill:#a6a39d}.mono{fill:#c9c7c2}}',
  '</style>',
].join('')

const wrap = (W: number, H: number, body: string[]): string =>
  [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`, STYLE, ...body, '</svg>'].join('')

// 고리 계기: 컨텍스트·사용 한도
function gauge(cx: number, cy: number, label: string, pct: number): string[] {
  const r = 25
  const c = 2 * Math.PI * r
  const v = Math.max(0, Math.min(100, pct))
  return [
    `<circle class="track" cx="${cx}" cy="${cy}" r="${r}" stroke-width="7"/>`,
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${level(v)}" stroke-width="7" stroke-linecap="round"`,
    ` stroke-dasharray="${((c * v) / 100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${cx} ${cy})"/>`,
    `<text class="mid" x="${cx}" y="${cy + 5}" text-anchor="middle">${Math.round(v)}%</text>`,
    `<text class="sm" x="${cx}" y="${cy + r + 20}" text-anchor="middle">${esc(label)}</text>`,
  ]
}

// 위: 계기 + 수치 칸 + 역할 위임 칩
export function statusSvg(d: DashData, width: number): string {
  const W = Math.max(320, Math.min(720, width))
  const out: string[] = []
  let y = 6

  // 계기 줄
  if (d.gauges.length > 0) {
    const n = d.gauges.length
    const slot = Math.min(130, (W - 12) / n)
    const start = (W - slot * n) / 2
    out.push(`<rect class="card" x="4" y="${y}" width="${W - 8}" height="104" rx="10"/>`)
    d.gauges.forEach((g, i) => out.push(...gauge(start + slot * i + slot / 2, y + 40, g.label, g.pct)))
    y += 114
  }

  // 수치 칸 4개
  const tiles: [string, string][] = [
    [L.tileElapsed, d.elapsedMs === null ? '—' : shortTime(d.elapsedMs)],
    [L.tileTurns, L.times(d.turns)],
    [L.tileTools, L.times(d.tools)],
    [L.tileLast, d.lastTurn ? shortTime(d.lastTurn.seconds * 1000) : '—'],
  ]
  const tw = (W - 8 - 3 * 8) / 4
  tiles.forEach(([label, value], i) => {
    const x = 4 + i * (tw + 8)
    out.push(
      `<rect class="card" x="${x}" y="${y}" width="${tw}" height="58" rx="10"/>`,
      `<text class="sm" x="${x + 12}" y="${y + 20}">${esc(label)}</text>`,
      `<text class="big" x="${x + 12}" y="${y + 45}">${esc(clip(value, Math.floor((tw - 20) / 11)))}</text>`,
    )
  })
  y += 68

  // 절약 칸 (추정): 에이전트 몫을 주 모델 단가로 쳤을 때와의 차이, 주 대화 밖에서 읽은 토큰
  // 누적 기록이 있으면 큰 숫자는 모든 세션 누적, 아래 줄에 이 세션
  if (d.saved) {
    const sv = d.saved
    const life = sv.life
    const big = life ? life.usd : sv.usd
    const good = big >= 0
    const head = life ? L.lifeHead(life.since) : L.savedHead(sv.main)
    const line1 = life ? L.lifeDetail(kTok(life.off), life.runs) : L.readFor(kTok(sv.off))
    const line2 = life ? L.sessionPart(money(sv.usd), kTok(sv.off), sv.runs) : L.reportBack(kTok(sv.report), sv.runs)
    out.push(
      `<rect class="card" x="4" y="${y}" width="${W - 8}" height="70" rx="10"/>`,
      `<text class="sm" x="16" y="${y + 20}">${esc(head)}</text>`,
      `<text class="big" x="16" y="${y + 52}" fill="${good ? '#2e7d4f' : '#b23a30'}" style="fill:${good ? '#2e7d4f' : '#b23a30'}">${esc(money(big))}</text>`,
      `<text class="sm" x="118" y="${y + 42}">${esc(line1)}</text>`,
      `<text class="sm" x="118" y="${y + 59}">${esc(line2)}</text>`,
    )
    y += 80
  }

  // 역할 위임 칩
  out.push(`<text class="h" x="6" y="${y + 14}">${esc(L.rolesHead)}</text>`)
  y += 22
  let x = 4
  for (const r of d.roles) {
    const text = `${r.label} ${r.count}`
    const w = 20 + text.length * 9
    if (x + w > W - 4) {
      x = 4
      y += 32
    }
    const isZero = r.count === 0
    out.push(
      `<rect x="${x}" y="${y}" width="${w}" height="24" rx="12" fill="${r.color}" opacity="${isZero ? 0.35 : 1}"/>`,
      `<text class="chip" x="${x + w / 2}" y="${y + 16.5}" text-anchor="middle">${esc(text)}</text>`,
    )
    x += w + 8
  }
  y += 32

  return wrap(W, y + 2, out)
}

const MODEL_COLOR: Record<string, string> = { Haiku: '#2e7d4f', Sonnet: '#a8701a', Opus: '#2b5c8a', Fable: '#6b4f96' }

// 아래: 모델별 사용
export function activitySvg(d: DashData, width: number): string {
  const W = Math.max(320, Math.min(720, width))
  const out: string[] = []
  let y = 4
  const heading = (t: string) => {
    out.push(`<text class="h" x="6" y="${y + 14}">${esc(t)}</text>`)
    y += 22
  }
  const empty = () => {
    out.push(`<text class="sm" x="6" y="${y + 13}">${esc(L.none)}</text>`)
    y += 24
  }

  // 모델별 사용: 입력·출력 막대를 따로 비례
  heading(L.modelsHeadDash)
  if (d.models.length === 0) empty()
  const maxIn = Math.max(1, ...d.models.map(m => m.input))
  const maxOut = Math.max(1, ...d.models.map(m => m.output))
  const barX = 84
  const barW = W - barX - 8
  for (const m of d.models) {
    const color = MODEL_COLOR[m.name] ?? '#5a5751'
    out.push(
      `<rect class="card" x="4" y="${y}" width="${W - 8}" height="50" rx="8"/>`,
      `<rect x="4" y="${y}" width="5" height="50" rx="2.5" fill="${color}"/>`,
      `<text class="mid" x="16" y="${y + 20}">${esc(clip(m.name, 9))}</text>`,
      `<text class="sm" x="16" y="${y + 38}">${esc(L.runs(m.runs))}</text>`,
      `<rect class="bg" x="${barX}" y="${y + 9}" width="${barW - 70}" height="9" rx="4.5"/>`,
      `<rect x="${barX}" y="${y + 9}" width="${Math.max(3, ((barW - 70) * m.input) / maxIn)}" height="9" rx="4.5" fill="${color}" opacity="0.45"/>`,
      `<text class="sm" x="${W - 12}" y="${y + 18}" text-anchor="end">${esc(L.input(kTok(m.input)))}</text>`,
      `<rect class="bg" x="${barX}" y="${y + 29}" width="${barW - 70}" height="9" rx="4.5"/>`,
      `<rect x="${barX}" y="${y + 29}" width="${Math.max(3, ((barW - 70) * m.output) / maxOut)}" height="9" rx="4.5" fill="${color}"/>`,
      `<text class="sm" x="${W - 12}" y="${y + 38}" text-anchor="end">${esc(L.output(kTok(m.output)))}</text>`,
    )
    y += 58
  }

  return wrap(W, y + 4, out)
}

// 그림 대신 읽는 글 (alt)
export function dashAlt(d: DashData): string {
  const g = d.gauges.map(x => `${x.label} ${x.pct}%`).join(', ')
  const sv = d.saved ? L.savedAlt(d.saved.usd.toFixed(2), kTok(d.saved.off)) : ''
  const life = d.saved?.life ? L.lifeAlt(money(d.saved.life.usd)) : ''
  return [g, L.altTurns(d.turns, d.tools), sv, life, d.roles.map(r => `${r.label} ${r.count}`).join(' ')].filter(Boolean).join(' / ')
}
