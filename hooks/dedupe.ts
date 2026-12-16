// ── 세션 간 중복 작업 알림 ─────────────────────────────────────────────
// 문서 변환과 웹 조회를 모드 저장소($.store, 모든 세션이 함께 씀)에 기록하고,
// 다른 세션(또는 다시 시작한 같은 세션)이 같은 일을 하려 하면 그 자리에서 Claude에게 알림.
//
// 방식
// - 알림은 기본적으로 막지 않음: 도구를 실행한 뒤 결과 뒤에 Claude만 읽는 맥락(context)으로 붙임.
// - 문서는 아래가 모두 맞을 때만 실행 전에 거절하고 사유로 변환본 .md를 알려 줌
//   (잘못 막는 비용이 markitdown 몇 초보다 크므로 조건을 좁힘)
//   · 사람이 보고 있는 세션 (isInteractive, 또는 데스크톱·모바일·VS Code 화면)
//   · 변환·읽기만 하는 호출 (markitdown 한 번만 실행하는 명령, offset·limit·pages 없는 Read)
//   · 변환본이 기록 때와 같음 (원본·.md 모두 크기·수정 시각 같음)
//   · 새 권한 없이 읽을 수 있는 .md (지금 폴더 아래이거나 이 세션이 만든 것)
// - 거절된 뒤 같은 세션이 같은 원본을 10분 안에 다시 다루면 그대로 실행하고, 그 뒤 10분은 다시 막지 않음.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, ToolCallResult } from 'claude-code'

import { stamp } from './board'

const DOC_KEY = 'dedupe.doc'
const WEB_KEY = 'dedupe.web'
const MAX_DOC = 1000
const MAX_WEB = 1000
const KEEP_MS = 30 * 24 * 3600 * 1000
const WEB_MS = 7 * 24 * 3600 * 1000
const RETRY_MS = 10 * 60 * 1000
const REWRITE_MS = 10 * 60 * 1000
// 파일 시스템 시계가 거친 경우를 위한 여유
const SLACK_MS = 2000
const MAX_SCRIPT = 512 * 1024
const MAX_SCRIPTS = 3
const MAX_WEB_PER_CALL = 10
const MAX_KEY = 300
const MAX_SRC = 200
const MAX_LINES = 5
const HEAD = '[work-desk 중복 알림]'

const DOC_RE = /\.(pdf|docx|doc|hwp|hwpx|xlsx|xls|pptx)$/i

// 사람이 보고 있는 세션인지 (session.start에서 정함)와 거절 뒤 다시 하기로 한 원본
type Escape = { deniedAt?: number; passedAt?: number }
const interactive = atom({ plugin: 'work-desk', key: 'dedupeInteractive' } as const, false)
const escapes = atom({ plugin: 'work-desk', key: 'dedupeEscapes' } as const, {} as Record<string, Escape>)

export type DocEntry = {
  // 정규화한 원본 경로 (Windows는 소문자)
  key: string
  src: string
  size: number
  mtime: number
  out: string
  outSize: number
  outMtime: number
  session: string
  folder: string
  at: number
}

export type WebEntry = {
  // 'u:주소' 또는 'q:검색어'
  key: string
  src: string
  session: string
  folder: string
  at: number
}

export type DedupeInput = Record<string, unknown> & { tool?: unknown }

type Run = () => Promise<ToolCallResult>

type Ctx = { me: string; folder: string; cwd: string; cwdKey: string; now: number; interactive: boolean }

// 실행 전 판단: deny가 있으면 실행하지 않고 거절, 아니면 실행 뒤 after가 기록하고 알림을 돌려줌
type Plan = { deny?: string; after: (r: ToolCallResult) => Promise<string | null> }

// ── 저장소 ────────────────────────────────────────────────────────────
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null

const isDocEntry = (x: unknown): x is DocEntry =>
  isObj(x) &&
  typeof x.key === 'string' &&
  typeof x.out === 'string' &&
  typeof x.size === 'number' &&
  typeof x.mtime === 'number' &&
  typeof x.outSize === 'number' &&
  typeof x.outMtime === 'number' &&
  typeof x.session === 'string' &&
  typeof x.at === 'number'

const isWebEntry = (x: unknown): x is WebEntry =>
  isObj(x) && typeof x.key === 'string' && typeof x.session === 'string' && typeof x.at === 'number'

async function readList<T>($: EngineInterface, key: string, ok: (x: unknown) => x is T): Promise<T[]> {
  const raw = await $.store.get(key)
  return Array.isArray(raw) ? raw.filter(ok) : []
}

// 기록은 최선만 다함: 다른 세션과 동시에 써서 세 번 다 어긋나면 이번 기록은 버림
async function writeList<T extends { at: number }>(
  $: EngineInterface,
  key: string,
  ok: (x: unknown) => x is T,
  cap: number,
  now: number,
  change: (old: T[]) => T[],
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const held = await $.store.get(key, { isVersioned: true })
    const old = (Array.isArray(held.value) ? held.value.filter(ok) : []).filter(n => now - n.at < KEEP_MS)
    const set = await $.store.set(key, change(old).slice(-cap), { ifVersion: held.version })
    if (set.isSet) return
  }
}

// ── 세션 상태 ─────────────────────────────────────────────────────────
// session.start에서 부름. 데스크톱 앱이 띄운 세션은 isInteractive가 false일 수 있어 화면 종류도 봄
export async function setInteractive($: EngineInterface, e: { isInteractive?: unknown; surface?: unknown }): Promise<void> {
  const seen = e.isInteractive === true || e.surface === 'desktop' || e.surface === 'mobile' || e.surface === 'vscode'
  await update($, interactive, () => seen)
}

async function setEscape($: EngineInterface, key: string, value: Escape, now: number): Promise<void> {
  await update($, escapes, cur => {
    const kept: Record<string, Escape> = {}
    for (const [k, v] of Object.entries(cur)) {
      const last = Math.max(v.deniedAt ?? 0, v.passedAt ?? 0)
      if (now - last < 2 * RETRY_MS) kept[k] = v
    }
    return { ...kept, [key]: value }
  })
}

// ── 경로 ──────────────────────────────────────────────────────────────
export type PathRef = { abs: string; key: string }

const baseName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

// Windows 경로(드라이브·UNC)는 대소문자를 무시해 비교
const keyOf = (abs: string): string => (/^[a-zA-Z]:|^\\\\/.test(abs) ? abs.toLowerCase() : abs)

// 절대 경로로 바꾸고 구분자·., ..를 정리. Windows면 비교용 key는 소문자
export function normPath(raw: string, cwd: string): PathRef {
  let s = raw.trim().replace(/^file:\/\//i, '').replace(/^\/(?=[a-zA-Z]:)/, '')
  const winCwd = /^[a-zA-Z]:/.test(cwd)
  // Git Bash 표기 /c/Users/... → C:/Users/...
  const gitBash = winCwd ? s.match(/^\/([a-zA-Z])(?=\/|$)(.*)$/) : null
  if (gitBash) s = `${gitBash[1]}:${gitBash[2] || '/'}`
  const isWin = winCwd || /^[a-zA-Z]:/.test(s)
  const isAbs = /^[a-zA-Z]:[\\/]/.test(s) || /^[\\/]/.test(s)
  if (!isAbs) s = `${cwd}/${s}`
  const unc = isWin && /^[\\/]{2}[^\\/]/.test(s)
  const drive = s.match(/^([a-zA-Z]:)/)?.[1]
  const rest = drive ? s.slice(drive.length) : s
  const parts: string[] = []
  for (const part of rest.split(/[\\/]+/)) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      parts.pop()
      continue
    }
    parts.push(part)
  }
  const sep = isWin ? '\\' : '/'
  const abs = `${drive ? drive.toUpperCase() : ''}${unc ? '\\\\' : sep}${parts.join(sep)}`
  return { abs, key: isWin ? abs.toLowerCase() : abs }
}

const isUnder = (key: string, dirKey: string): boolean => {
  const sep = dirKey.includes('\\') ? '\\' : '/'
  return key.startsWith(dirKey.endsWith(sep) ? dirKey : dirKey + sep)
}

type Sig = { size: number; mtime: number }

async function fileSig($: EngineInterface, path: string): Promise<Sig | null> {
  try {
    if (!(await $.fs.exists(path))) return null
    const st = await $.fs.stat(path)
    return st.kind === 'file' ? { size: st.size, mtime: Math.floor(st.mtimeMs) } : null
  } catch {
    return null
  }
}

// ── 명령 해석 ─────────────────────────────────────────────────────────
function words(segment: string): string[] {
  const out: string[] = []
  for (const m of segment.matchAll(/"([^"]*)"|'([^']*)'|([^\s"']+)/g)) out.push(m[1] ?? m[2] ?? m[3] ?? '')
  return out
}

const trimTail = (t: string): string => t.replace(/[;,)]+$/, '')

export type Conversion = { src: string; out?: string }

// items: 원본 문서와 출력 .md. pure: markitdown 한 번만 실행하고 -o 또는 >로 .md 하나를 쓰는 명령
export function parseCommand(command: string): { items: Conversion[]; pure: boolean } {
  if (!/markitdown/i.test(command)) return { items: [], pure: false }
  const segments = command.split(/&&|\|\||;|\r?\n/).filter(s => s.trim() !== '')
  const items: Conversion[] = []
  let pure = false
  for (const segment of segments) {
    if (!/markitdown/i.test(segment)) continue
    // 파이프·덧붙이기(>>)가 있으면 출력이 어디로 가는지 확실하지 않아 출력 파일로 보지 않음
    const plain = !segment.includes('|') && !segment.includes('>>')
    const w = words(segment)
    const srcs: string[] = []
    let out: string | undefined
    for (let i = 0; i < w.length; i++) {
      const t = w[i] ?? ''
      const low = t.toLowerCase()
      const nextWord = w[i + 1]
      if (low === '-o' || low === '--output' || low === '>' || low === '>>') {
        if (plain && low !== '>>' && nextWord) out = trimTail(nextWord)
        i++
        continue
      }
      if (low.startsWith('--output=')) {
        if (plain) out = trimTail(t.slice('--output='.length))
        continue
      }
      if (/^>[^>&]/.test(t)) {
        if (plain) out = trimTail(t.slice(1))
        continue
      }
      // 2>&1, 2>err.txt 같은 오류 출력 돌리기
      if (/^\d?>/.test(t)) continue
      const v = trimTail(t)
      // 와일드카드·변수가 든 경로는 어느 파일인지 알 수 없어 뺌
      if (DOC_RE.test(v) && !/[*?$%{}]/.test(v)) srcs.push(v)
    }
    const one = srcs.length === 1 ? srcs[0] : undefined
    if (one) items.push(out ? { src: one, out } : { src: one })
    else for (const src of srcs) items.push({ src })
    const exe = baseName(w.find(x => x !== '&') ?? '').toLowerCase()
    // 단일 & 뒤에 다른 명령이 붙으면(백그라운드·cmd 연결) 순수 변환이 아님
    if (segments.length === 1 && plain && /^markitdown(\.exe)?$/.test(exe) && !w.slice(1).includes('&') && one && out) pure = true
  }
  return { items, pure }
}

export const parseConversions = (command: string): Conversion[] => parseCommand(command).items

// 명령 앞의 cd / Set-Location 폴더 (상대 경로의 기준)
function baseDir(command: string, cwd: string): string {
  const m = command.match(/(?:^|&&|;|\n)\s*(?:cd|Set-Location|pushd)\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/i)
  const dir = m ? m[1] ?? m[2] ?? m[3] : undefined
  return dir ? normPath(dir, cwd).abs : cwd
}

// ── 웹 ────────────────────────────────────────────────────────────────
export type WebKey = { key: string; src: string }

const normQuery = (q: string): string => q.trim().replace(/\s+/g, ' ').toLowerCase()

function decode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '))
  } catch {
    return s
  }
}

// 긴 키는 앞부분 + 해시로 줄임 (FNV-1a 32비트)
function capKey(k: string): string {
  if (k.length <= MAX_KEY) return k
  let h = 0x811c9dc5
  for (let i = 0; i < k.length; i++) {
    h ^= k.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `${k.slice(0, MAX_KEY - 10)}~${h.toString(16)}`
}

const webKey = (key: string, src: string): WebKey => ({ key: capKey(key), src: src.slice(0, MAX_SRC) })

const SEARCH_HOST = /(^|\.)(google\.[a-z.]+|bing\.com|naver\.com|daum\.net|duckduckgo\.com)$/

// 주소 하나의 비교 키: 스킴·www·끝 슬래시·#조각·로그인 정보는 무시.
// 개인정보: 검색 엔진이 아니면 ? 뒤를 모두 버리고(토큰·서명·키 포함), 검색 엔진이면 q·query만 남김
export function urlKeys(raw: string): WebKey[] {
  const s = raw.trim().replace(/[)\].,;:'"`>]+$/, '')
  const m = s.match(/^(https?):\/\/([^/?#\s]+)([^?#\s]*)(\?[^#\s]*)?/i)
  const authority = m ? m[2] : undefined
  if (!m || !authority || /\$\{/.test(s)) return []
  const host = authority.replace(/^.*@/, '').toLowerCase().replace(/^www\./, '')
  const path = (m[3] ?? '').replace(/\/+$/, '')
  const scheme = (m[1] ?? 'https').toLowerCase()
  const plainKey = webKey(`u:${host}${path}`, `${scheme}://${host}${path}`)
  if (!SEARCH_HOST.test(host)) return [plainKey]
  let found: string | undefined
  for (const part of (m[4] ?? '').slice(1).split('&')) {
    const [k, v] = part.split('=')
    if ((k === 'q' || k === 'query') && v) {
      found = v
      break
    }
  }
  if (!found) return [plainKey]
  const q = decode(found)
  return [webKey(`u:${host}${path}?q=${normQuery(q)}`, `${scheme}://${host}${path}?q=${q}`), webKey(`q:${normQuery(q)}`, `검색 "${q}"`)]
}

const URL_RE = /https?:\/\/[^\s"'`<>\\]+/gi
const SCRIPT_RE = /[^\s"'`<>|()]+\.m?js(?![\w.])/gi

// ego-browser 명령(또는 명령이 불러오는 .mjs·.js 스크립트, 최대 3개)에 적힌 주소
async function egoKeys($: EngineInterface, command: string, cwd: string): Promise<WebKey[]> {
  const texts = [command]
  let scripts = 0
  for (const m of command.matchAll(SCRIPT_RE)) {
    if (scripts >= MAX_SCRIPTS) break
    scripts++
    const path = normPath(m[0], cwd).abs
    const sig = await fileSig($, path)
    if (!sig || sig.size > MAX_SCRIPT) continue
    try {
      texts.push(await $.fs.read(path))
    } catch {
      // 읽지 못한 스크립트는 건너뜀
    }
  }
  const keys: WebKey[] = []
  for (const text of texts) for (const m of text.matchAll(URL_RE)) keys.push(...urlKeys(m[0]))
  return keys
}

async function webKeysOf($: EngineInterface, tool: string, e: DedupeInput, cwd: string): Promise<WebKey[]> {
  const query = typeof e.query === 'string' ? e.query.trim() : ''
  const url = typeof e.url === 'string' ? e.url : ''
  const command = typeof e.command === 'string' ? e.command : ''
  if (tool === 'WebSearch' && query !== '') return [webKey(`q:${normQuery(query)}`, `검색 "${query}"`)]
  if (tool === 'WebFetch' && url !== '') return urlKeys(url)
  if ((tool === 'Bash' || tool === 'PowerShell') && /ego-browser/i.test(command)) return egoKeys($, command, cwd)
  return []
}

// ── 판단 ──────────────────────────────────────────────────────────────
const failed = (r: ToolCallResult): boolean => r.deny !== undefined || r.isError === true

const who = (n: DocEntry | WebEntry, ctx: Ctx): string => (n.session === ctx.me ? '이 세션' : `${n.folder} 세션`)

// 같은 원본(크기·수정 시각 같음)의 변환본 중, .md도 기록 때와 크기·수정 시각이 같은 가장 최근 것
async function freshDone($: EngineInterface, entries: DocEntry[], key: string, sig: Sig | null): Promise<DocEntry | null> {
  if (!sig) return null
  const cands = entries
    .filter(n => n.key === key && n.size === sig.size && n.mtime === sig.mtime)
    .sort((a, b) => b.at - a.at)
  for (const n of cands.slice(0, MAX_LINES)) {
    const out = await fileSig($, n.out)
    if (out && out.size === n.outSize && out.mtime === n.outMtime) return n
  }
  return null
}

// 새 권한 없이 읽을 수 있는 .md: 이 세션이 만든 것이거나 지금 폴더 아래
const reachable = (n: DocEntry, ctx: Ctx): boolean => n.session === ctx.me || isUnder(keyOf(n.out), ctx.cwdKey)

type DocTarget = { path: PathRef; out?: PathRef }

async function docPlan($: EngineInterface, ctx: Ctx, targets: DocTarget[], pure: boolean, isConvert: boolean): Promise<Plan | null> {
  if (targets.length === 0) return null
  const entries = await readList($, DOC_KEY, isDocEntry)
  const sigs = await Promise.all(targets.map(t => fileSig($, t.path.abs)))
  const done = await Promise.all(targets.map((t, i) => freshDone($, entries, t.path.key, sigs[i] ?? null)))
  // 이 세션이 이 원본을 다시 하기로 한 경우: 막지도 알리지도 않음
  let quiet = false

  const only = targets.length === 1 ? targets[0] : undefined
  const prior = done[0]
  if (only && prior) {
    const ek = `${ctx.me}|${only.path.key}`
    const esc = (await read($, escapes))[ek]
    if (esc?.passedAt !== undefined && ctx.now - esc.passedAt < RETRY_MS) {
      quiet = true
    } else if (esc?.deniedAt !== undefined && ctx.now - esc.deniedAt < RETRY_MS) {
      quiet = true
      await setEscape($, ek, { passedAt: ctx.now }, ctx.now)
    } else if (pure && ctx.interactive && reachable(prior, ctx)) {
      await setEscape($, ek, { deniedAt: ctx.now }, ctx.now)
      const tail = '꼭 다시 해야 하면 같은 호출을 한 번 더 하면 그대로 실행되고, 그 뒤 10분 동안 이 파일은 다시 막지 않음'
      const deny = isConvert
        ? `${HEAD} 이 파일은 ${who(prior, ctx)}이 ${stamp(prior.at)}에 이미 변환함: ${prior.out}. 다시 변환하지 말고 그 파일을 읽으세요. (원본 ${only.path.abs}와 변환본 모두 그때와 같음. ${tail})`
        : `${HEAD} 이 문서는 ${who(prior, ctx)}이 ${stamp(prior.at)}에 이미 텍스트로 변환함: ${prior.out}. 원본을 다시 읽지 말고 그 파일을 읽으세요. (원본과 변환본 모두 그때와 같음. ${tail})`
      return { deny, after: async () => null }
    }
  }

  return {
    after: async r => {
      if (failed(r)) return null
      const now = await $.clock.now()
      if (isConvert) {
        const added: DocEntry[] = []
        for (const [i, t] of targets.entries()) {
          const sig = sigs[i]
          if (!sig || !t.out) continue
          // 이번 호출이 실제로 쓴 .md만 기록: 비어 있거나 호출 전부터 있던 파일은 뺌
          const out = await fileSig($, t.out.abs)
          if (!out || out.size === 0 || out.mtime < ctx.now - SLACK_MS) continue
          added.push({
            key: t.path.key,
            src: t.path.abs,
            size: sig.size,
            mtime: sig.mtime,
            out: t.out.abs,
            outSize: out.size,
            outMtime: out.mtime,
            session: ctx.me,
            folder: ctx.folder,
            at: now,
          })
        }
        if (added.length > 0) {
          // 같은 .md를 가리키던 옛 기록(다른 원본이 덮어쓴 경우 포함)은 지움
          const outs = new Set(added.map(n => keyOf(n.out)))
          await writeList($, DOC_KEY, isDocEntry, MAX_DOC, now, old => [...old.filter(n => !outs.has(keyOf(n.out))), ...added])
        }
      }
      if (quiet) return null
      const lines = done
        .map((n, i) => (n ? `- ${targets[i]?.path.abs} → ${n.out} (${who(n, ctx)}, ${stamp(n.at)})` : null))
        .filter((l): l is string => l !== null)
        .slice(0, MAX_LINES)
      if (lines.length === 0) return null
      return [
        `${HEAD} 아래 문서는 이미 텍스트로 변환된 것이 있음 (원본과 변환본 모두 그때와 같음). 다음부터는 다시 변환하거나 원본을 읽지 말고 그 .md를 읽으세요.`,
        ...lines,
      ].join('\n')
    },
  }
}

async function webPlan($: EngineInterface, ctx: Ctx, keys: WebKey[]): Promise<Plan | null> {
  if (keys.length === 0) return null
  const unique = [...new Map(keys.map(k => [k.key, k])).values()].slice(0, MAX_WEB_PER_CALL)
  const wanted = new Set(unique.map(k => k.key))
  const all = await readList($, WEB_KEY, isWebEntry)
  const seen = all
    .filter(n => wanted.has(n.key) && n.session !== ctx.me && ctx.now - n.at < WEB_MS)
    .sort((a, b) => b.at - a.at)
  const lines: string[] = []
  const shown = new Set<string>()
  for (const n of seen) {
    const id = `${n.session}|${n.src}`
    if (shown.has(id)) continue
    shown.add(id)
    lines.push(`- ${n.src} → ${n.folder} 세션, ${stamp(n.at)}`)
    if (lines.length >= MAX_LINES) break
  }
  return {
    after: async r => {
      if (failed(r)) return null
      const now = await $.clock.now()
      // 이 세션이 10분 안에 이미 적은 키는 다시 쓰지 않음
      const fresh = unique.filter(k => !all.some(n => n.session === ctx.me && n.key === k.key && now - n.at < REWRITE_MS))
      if (fresh.length > 0) {
        const keysNow = new Set(fresh.map(k => k.key))
        const added: WebEntry[] = fresh.map(k => ({ key: k.key, src: k.src, session: ctx.me, folder: ctx.folder, at: now }))
        await writeList($, WEB_KEY, isWebEntry, MAX_WEB, now, old => [
          ...old.filter(n => !(n.session === ctx.me && keysNow.has(n.key))),
          ...added,
        ])
      }
      if (lines.length === 0) return null
      return [
        `${HEAD} 같은 조회를 다른 세션이 최근 7일 안에 이미 함:`,
        ...lines,
        '같은 조사를 처음부터 되풀이하지 말고 그 세션의 결론을 먼저 확인하세요: 메모판(read_board), 없으면 work-desk:scout에게 그 폴더 세션의 기록(search_session_transcripts)을 읽게 함. 페이지 내용은 저장하지 않으므로 이번 결과는 그대로 써도 됨.',
      ].join('\n')
    },
  }
}

const isBlank = (v: unknown): boolean => v === undefined || v === null || v === ''

async function planFor($: EngineInterface, tool: string, e: DedupeInput): Promise<Plan | null> {
  const filePath = typeof e.file_path === 'string' ? e.file_path : ''
  const isRead = tool === 'Read' && DOC_RE.test(filePath)
  const isShell = (tool === 'Bash' || tool === 'PowerShell') && typeof e.command === 'string'
  const command = isShell ? String(e.command) : ''
  const isConvert = isShell && /markitdown/i.test(command)
  const isWeb = tool === 'WebSearch' || tool === 'WebFetch' || (isShell && /ego-browser/i.test(command))
  if (!isRead && !isConvert && !isWeb) return null

  const cwd = await $.session.cwd()
  const ctx: Ctx = {
    me: await $.session.id(),
    folder: baseName(cwd),
    cwd,
    cwdKey: normPath(cwd, cwd).key,
    now: await $.clock.now(),
    interactive: await read($, interactive),
  }

  if (isRead) {
    // offset·limit·pages를 준 읽기는 일부·그림을 보려는 것이라 막지 않고 알림만 붙임
    const pure = isBlank(e.offset) && isBlank(e.limit) && isBlank(e.pages)
    return docPlan($, ctx, [{ path: normPath(filePath, cwd) }], pure, false)
  }
  if (isConvert) {
    const base = baseDir(command, cwd)
    const parsed = parseCommand(command)
    const targets = parsed.items.map(c => ({
      path: normPath(c.src, base),
      ...(c.out ? { out: normPath(c.out, base) } : {}),
    }))
    return docPlan($, ctx, targets, parsed.pure, true)
  }
  return webPlan($, ctx, await webKeysOf($, tool, e, cwd))
}

function withNote(r: ToolCallResult, note: string): ToolCallResult {
  if (r.deny !== undefined || r.isError) return r
  return { ...r, context: [...(r.context ?? []), note] } as ToolCallResult
}

// tool.call 훅 본체. run은 도구를 한 번만 실행함 (이 함수 안 어디서 실패해도 두 번 부르지 않음)
export async function dedupeCall($: EngineInterface, e: DedupeInput, run: Run): Promise<ToolCallResult> {
  const tool = String(e.tool)
  let plan: Plan | null = null
  try {
    plan = await planFor($, tool, e)
  } catch {
    plan = null
  }
  if (!plan) return run()
  if (plan.deny) return { deny: plan.deny }
  const r = await run()
  let note: string | null = null
  try {
    note = await plan.after(r)
  } catch {
    note = null
  }
  return note ? withNote(r, note) : r
}
