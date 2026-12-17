// ── 절약량 추정 ─────────────────────────────────────────────────────────
// 에이전트가 한 일을 주 모델이 직접 했다면 들었을 값과 실제 값의 차이,
// 그리고 에이전트가 대신 읽어 주 대화 문맥에 들어오지 않은 토큰.
import type { EngineInterface } from 'claude-code'

export type Savings = {
  runs: number // 에이전트 턴 수
  off: number // 에이전트가 새로 읽은 토큰 (입력 + 캐시 쓰기)
  report: number // 주 대화로 돌아온 보고 (추정 토큰)
  actual: number // 에이전트 실제 비용 ($)
  asMain: number // 같은 토큰을 주 모델 단가로 쳤을 때 ($)
  mainModel: string // 마지막 주 대화 모델 id
}
export const NO_SAVINGS: Savings = { runs: 0, off: 0, report: 0, actual: 0, asMain: 0, mainModel: '' }

type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number; model: string }

// API 정가 ($ / 100만 토큰): 입력, 출력, 캐시 읽기. 캐시 쓰기는 입력의 1.25배로 봄
const PRICE: Record<string, [number, number, number]> = {
  haiku: [0.1, 0.5, 0.01],
  sonnet: [2, 10, 0.1],
  opus: [4, 20, 0.2],
  fable: [8, 40, 0.2],
}

export function family(model: string): string {
  const m = model.toLowerCase()
  return Object.keys(PRICE).find(k => m.includes(k)) ?? 'opus'
}

export function costOf(u: Usage, model: string): number {
  const [inp, out, cr] = PRICE[family(model)] ?? PRICE.opus!
  return (u.input_tokens * inp + u.cache_creation_input_tokens * inp * 1.25 + u.cache_read_input_tokens * cr + u.output_tokens * out) / 1e6
}

// 보고 글자 수 → 토큰 (한글·영문 섞인 글 기준 대략 2.5자에 1토큰)
const reportTokens = (answer: string): number => Math.ceil(answer.length / 2.5)

export function addAgentTurn(s: Savings, u: Usage, answer: string): Savings {
  return {
    ...s,
    runs: s.runs + 1,
    off: s.off + u.input_tokens + u.cache_creation_input_tokens,
    report: s.report + reportTokens(answer),
    actual: s.actual + costOf(u, u.model),
    asMain: s.asMain + costOf(u, s.mainModel || 'opus'),
  }
}

export const savedUsd = (s: Savings): number => s.asMain - s.actual

// ── 누적 절약 (모든 세션, 다시 시작해도 남음) ─────────────────────────
// $.store 키 하나. 이 세션 절약량에 더한 몫을 그대로 더함 (이 버전이 처음 켜진 뒤부터 셈)
export type Lifetime = { saved: number; off: number; runs: number; since: number }
const LIFE_KEY = 'lifetimeSavings'

const isLifetime = (v: unknown): v is Lifetime =>
  typeof v === 'object' && v !== null && ['saved', 'off', 'runs', 'since'].every(k => typeof (v as Record<string, unknown>)[k] === 'number')

export async function readLifetime($: EngineInterface): Promise<Lifetime | null> {
  try {
    const v = await $.store.get(LIFE_KEY)
    return isLifetime(v) ? v : null
  } catch {
    return null
  }
}

// 다른 세션과 동시에 쓰면 버전을 보고 다시 시도 (board.ts writeNotes와 같은 방식). 저장소를 못 쓰면 이 세션 값만 셈
export async function addLifetime($: EngineInterface, d: Savings, now: number): Promise<void> {
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const held = await $.store.get(LIFE_KEY, { isVersioned: true })
      const cur = isLifetime(held.value) ? held.value : { saved: 0, off: 0, runs: 0, since: now }
      const next: Lifetime = { saved: cur.saved + savedUsd(d), off: cur.off + d.off, runs: cur.runs + d.runs, since: cur.since }
      if ((await $.store.set(LIFE_KEY, next, { ifVersion: held.version })).isSet) return
    }
  } catch {
    // 누적값은 덤: 실패해도 턴 처리는 계속함
  }
}

export function mainLabel(s: Savings): string {
  const f = family(s.mainModel || 'opus')
  return f.charAt(0).toUpperCase() + f.slice(1)
}

export function usd(n: number): string {
  const a = Math.abs(n)
  const v = a >= 10 ? a.toFixed(1) : a >= 0.1 ? a.toFixed(2) : a.toFixed(3)
  return `${n < 0 ? '−' : ''}$${v}`
}
