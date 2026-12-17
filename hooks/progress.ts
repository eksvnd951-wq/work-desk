// ── 긴 백그라운드 작업 진행 표시 ─────────────────────────────────────────
// 이 세션이 백그라운드로 돌린 Bash·PowerShell 명령의 출력 파일 끝부분(최대 8KB)만 읽어
// tqdm 줄(37%|███▋ | 37/100 [00:12<00:20, 3.10it/s])이나 epoch 37/100 같은 줄의 마지막 값을 찾음.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { BgJob, JobProgress } from '../types'

export const jobs = atom({ plugin: 'work-desk', key: 'jobs' } as const, [] as BgJob[], { shape: 'jobs-1' })

const MAX_JOBS = 5
const TAIL = 8192
const DONE_QUIET_MS = 2 * 60 * 1000 // 100% 뒤 이만큼 바뀌지 않으면 숨김
const QUIET_MS = 10 * 60 * 1000 // 진행 중이라도 이만큼 바뀌지 않으면 숨김
const GONE_MS = 24 * 60 * 60 * 1000 // 이만큼 바뀌지 않으면 완전히 뺌
const LAST_LINES = 20

// 출력 파일 상태는 atom 밖에 둠 (바뀔 때마다 atom을 쓰면 화면이 다시 그려짐)
const meta = new Map<string, { seenAt: number; size: number; mtime: number }>()

// tqdm 기본 형식: [desc: ]37%|bar| n/total [elapsed<remaining, rate[, postfix]]
const TQDM = /^(?:(.*?):\s*)?(\d{1,3})%\|.*?\|\s*([\d.]+[kMGT]?)\/([\d.]+[kMGT]?)\s*\[([^<\]]*)<([^,\]]*)(?:,\s*([^\]]*))?\]/
// 맨 a/b는 (가) epoch·step 같은 낱말 뒤, (나) [n/m], (다) 줄 맨 앞 n/m 일 때만 진행으로 봄
const KW = /\b(epoch|step|iteration|iter|batch|frame|file|image|page|chunk|sample)s?\s*[[:]?\s*(\d+)\s*\/\s*(\d+)(?![\w./\\])/gi
const BR = /\[\s*(\d+)\s*\/\s*(\d+)\s*\](?!\w)/g
const LS = /^\s*(\d+)\s*\/\s*(\d+)\s*(?:$|[[(|:\-–])/
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g

const clean = (s: string | undefined): string | undefined => {
  const t = (s ?? '').trim()
  return t === '' || t.startsWith('?') ? undefined : t
}

function parseLine(line: string): JobProgress | null {
  if (line.includes('%|')) {
    // tqdm 줄인데 형식이 다 맞지 않으면(쓰는 도중 잘린 줄) 다른 형식으로 잘못 읽지 않음
    const m = line.match(TQDM)
    if (!m) return null
    return {
      percent: Math.min(100, Number(m[2])),
      n: m[3] ?? '',
      total: m[4] ?? '',
      elapsed: clean(m[5]),
      left: clean(m[6]),
      rate: clean(m[7]?.split(',')[0]),
      desc: clean(m[1]),
    }
  }
  const hits: { at: number; n: string; t: string; desc?: string }[] = []
  for (const m of line.matchAll(KW)) hits.push({ at: m.index ?? 0, n: m[2] ?? '', t: m[3] ?? '', desc: m[1] })
  for (const m of line.matchAll(BR)) if (!hits.some(h => h.n === m[1] && h.t === m[2])) hits.push({ at: m.index ?? 0, n: m[1] ?? '', t: m[2] ?? '' })
  const ls = line.match(LS)
  if (ls) hits.push({ at: 0, n: ls[1] ?? '', t: ls[2] ?? '' })
  hits.sort((x, y) => x.at - y.at)
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i]!
    const n = Number(h.n)
    const total = Number(h.t)
    if (total > 0 && n <= total) return { percent: Math.round((n / total) * 100), n: String(n), total: String(total), desc: clean(h.desc) }
  }
  return null
}

// 출력 끝부분에서 가장 마지막 진행 줄 (tqdm은 \r로 같은 줄을 고쳐 씀). 끝 20줄만 봄
export function parseProgress(text: string): JobProgress | null {
  const lines = text.replace(ANSI, '').split(/[\r\n]+/).map(l => l.trim()).filter(l => l !== '').slice(-LAST_LINES)
  for (let i = lines.length - 1; i >= 0; i--) {
    const p = parseLine(lines[i]!)
    if (p) return p
  }
  return null
}

// tqdm 시간(00:20, 1:02:03) → 0:20, 1:02:03
export function clockText(t: string | undefined): string | null {
  if (!t || !/^\d+(:\d+){1,2}$/.test(t)) return null
  const sec = t.split(':').reduce((a, x) => a * 60 + Number(x), 0)
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = String(sec % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

type ShellCall = { tool?: unknown; command?: unknown; description?: unknown }

// tool.call 결과에 백그라운드 작업 id·출력 파일이 있으면 기억 (최근 5개)
export async function trackJob($: EngineInterface, e: ShellCall, r: unknown): Promise<void> {
  const res = (r as { result?: { backgroundTaskId?: unknown; backgroundOutputPath?: unknown } } | null)?.result
  const id = res?.backgroundTaskId
  const path = res?.backgroundOutputPath
  if (typeof id !== 'string' || typeof path !== 'string' || path === '') return
  const desc = typeof e.description === 'string' ? e.description.trim() : ''
  const cmd = typeof e.command === 'string' ? e.command.replace(/\s+/g, ' ').trim() : ''
  const label = desc || (cmd.length > 40 ? `${cmd.slice(0, 39)}…` : cmd) || id
  const now = await $.clock.now()
  const job: BgJob = { id, path, label, startedAt: now, p: null }
  meta.set(id, { seenAt: now, size: 0, mtime: 0 })
  await update($, jobs, cur => {
    const list = [job, ...cur.filter(j => j.id !== id)]
    while (list.length > MAX_JOBS) {
      // 가장 오래된 것부터, 숨긴 작업을 먼저 버림
      let k = list.map(j => j.hidden === true).lastIndexOf(true)
      if (k < 1) k = list.length - 1
      meta.delete(list[k]!.id)
      list.splice(k, 1)
    }
    return list
  })
}

const idIn = (text: string, id: string): boolean =>
  new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(text)

// 끝났다는 알림(task-notification)에 id가 있는 작업을 뺌
export async function dropNotified($: EngineInterface, text: string): Promise<void> {
  const list = await read($, jobs)
  const ids = list.filter(j => idIn(text, j.id)).map(j => j.id)
  if (ids.length === 0) return
  for (const id of ids) meta.delete(id)
  await update($, jobs, cur => cur.filter(j => !ids.includes(j.id)))
}

const sameP = (a: JobProgress | null, b: JobProgress | null): boolean =>
  a === b || (a !== null && b !== null && a.percent === b.percent && a.n === b.n && a.total === b.total && a.left === b.left)

// 몇 초마다: 바뀐 출력 파일만 끝부분을 다시 읽음. 오래 바뀌지 않은 작업은 숨기고, 하루가 지나면 뺌
// 보이는 값(진행·숨김)이 바뀐 작업만 atom에 씀
export async function pollJobs($: EngineInterface): Promise<void> {
  const list = await read($, jobs)
  if (list.length === 0) return
  const now = await $.clock.now()
  const changed = new Map<string, BgJob>()
  const gone = new Set<string>()
  for (const j of list) {
    const m = meta.get(j.id) ?? { seenAt: now, size: 0, mtime: 0 }
    let { size, mtime } = m
    let p = j.p
    try {
      const st = await $.fs.stat(j.path)
      size = st.size
      mtime = st.mtimeMs
    } catch {
      // 파일이 아직 없거나 읽을 수 없음: 그대로 두고 오래되면 숨김
    }
    let moved = false
    if (size !== m.size || mtime !== m.mtime) {
      moved = true
      m.seenAt = now
      if (size > 0) {
        try {
          const offset = Math.max(0, size - TAIL)
          let text = await $.fs.read(j.path, { offset, length: TAIL })
          if (offset > 0) text = text.slice(Math.max(0, text.search(/[\r\n]/) + 1)) // 잘린 첫 줄 버림
          p = parseProgress(text) ?? p
        } catch {
          // 읽지 못하면 지난 값 유지
        }
      }
    }
    m.size = size
    m.mtime = mtime
    meta.set(j.id, m)
    const quiet = now - m.seenAt
    if (quiet > GONE_MS) {
      gone.add(j.id)
      meta.delete(j.id)
      continue
    }
    const hidden = !moved && (j.hidden === true || quiet > QUIET_MS || (p !== null && p.percent >= 100 && quiet > DONE_QUIET_MS))
    if (!sameP(p, j.p) || hidden !== (j.hidden === true)) changed.set(j.id, { ...j, p, hidden })
  }
  if (changed.size === 0 && gone.size === 0) return
  // 읽는 사이 새로 시작한 작업이 있어도 지우지 않도록 id로 합침
  await update($, jobs, cur => cur.filter(j => !gone.has(j.id)).map(j => changed.get(j.id) ?? j))
}

// 진행 줄이 하나라도 읽힌 작업 (최근 것부터), 숨긴 작업 제외
export async function runningJobs($: EngineInterface): Promise<(BgJob & { p: JobProgress })[]> {
  return (await read($, jobs)).filter((j): j is BgJob & { p: JobProgress } => j.p !== null && j.hidden !== true)
}
