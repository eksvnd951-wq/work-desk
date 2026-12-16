// ── 세션 공유 메모판 ─────────────────────────────────────────────────────
// 메모는 모드의 저장소($.store, ~/.claude 아래 파일 하나)에 두어 모든 세션이 함께 읽음.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { BoardNote } from '../types'
import { L } from './i18n'

const KEY = 'board'
const MAX_NOTES = 40
const MAX_TEXT = 500
const CONTEXT_NOTES = 5
const FRESH_MS = 7 * 24 * 3600 * 1000

// 이 세션이 이미 본 시각(토스트)과 Claude에게 이미 전달한 시각
export const boardSeen = atom({ plugin: 'work-desk', key: 'boardSeen' } as const, 0)
export const boardDelivered = atom({ plugin: 'work-desk', key: 'boardDelivered' } as const, 0)
// 메모판이 바뀌면 올려서 패널을 다시 그림
export const boardRev = atom({ plugin: 'work-desk', key: 'boardRev' } as const, 0)

const isNote = (n: unknown): n is BoardNote =>
  typeof n === 'object' &&
  n !== null &&
  typeof (n as BoardNote).id === 'string' &&
  typeof (n as BoardNote).at === 'number' &&
  typeof (n as BoardNote).text === 'string'

export async function readNotes($: EngineInterface): Promise<BoardNote[]> {
  const raw = await $.store.get(KEY)
  return Array.isArray(raw) ? raw.filter(isNote) : []
}

async function writeNotes($: EngineInterface, change: (notes: BoardNote[]) => BoardNote[]): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const held = await $.store.get(KEY, { isVersioned: true })
    const notes = Array.isArray(held.value) ? held.value.filter(isNote) : []
    const set = await $.store.set(KEY, change(notes).slice(-MAX_NOTES), { ifVersion: held.version })
    if (set.isSet) {
      await update($, boardRev, n => n + 1)
      return
    }
  }
  throw new Error(L.boardSaveFailed)
}

const baseName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

// "@폴더 내용"이면 그 폴더에서 일하는 세션에 보내는 요청
export function splitAddress(text: string): { to?: string; body: string } {
  const m = text.trim().match(/^@(\S+)\s+([\s\S]+)$/)
  return m && m[1] && m[2] ? { to: m[1], body: m[2].trim() } : { body: text.trim() }
}

const sameFolder = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

export async function postNote($: EngineInterface, text: string, to?: string): Promise<BoardNote> {
  const parsed = splitAddress(text)
  const target = (to ?? parsed.to ?? '').trim().replace(/^@/, '')
  const clean = parsed.body.slice(0, MAX_TEXT)
  const now = await $.clock.now()
  const note: BoardNote = {
    id: `${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    at: now,
    session: await $.session.id(),
    from: baseName(await $.session.cwd()),
    text: clean,
    ...(target ? { to: target } : {}),
  }
  await writeNotes($, notes => [...notes, note])
  // 내가 올린 메모는 나에게 알리거나 다시 전달하지 않음
  await update($, boardSeen, n => Math.max(n, now))
  return note
}

export async function removeNote($: EngineInterface, id: string): Promise<void> {
  await writeNotes($, notes => notes.filter(n => n.id !== id))
}

export async function clearNotes($: EngineInterface): Promise<void> {
  await writeNotes($, () => [])
}

export function stamp(at: number): string {
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// 다른 세션이 새로 올린 메모를 토스트로 알림
export async function checkBoard($: EngineInterface, showToast: boolean): Promise<void> {
  const seen = await read($, boardSeen)
  const me = await $.session.id()
  const folder = baseName(await $.session.cwd())
  const notes = await readNotes($)
  const fresh = notes.filter(n => n.at > seen && n.session !== me && (!n.to || sameFolder(n.to, folder)))
  if (fresh.length === 0) return
  await update($, boardSeen, () => Math.max(...fresh.map(n => n.at)))
  await update($, boardRev, n => n + 1)
  if (showToast) {
    const asks = fresh.filter(n => n.to)
    const last = asks.length > 0 ? asks[asks.length - 1] : fresh[fresh.length - 1]
    if (!last) return
    const more = fresh.length > 1 ? L.toastMore(fresh.length - 1) : ''
    const head = last.to ? L.toastRequest(last.from) : L.toastNote(last.from)
    $.ui.toast(`${head}: ${last.text.slice(0, 60)}${more}`, { timeoutMs: 8000 })
  }
}

// 다른 세션에 맡긴 일인지: 나에게 온 요청
export const isForMe = (n: BoardNote, folder: string): boolean => n.to !== undefined && sameFolder(n.to, folder)

// Claude에게 아직 전달하지 않은 다른 세션 메모를 프롬프트 옆 숨은 맥락으로 붙임
export async function contextBlock($: EngineInterface): Promise<string | null> {
  const delivered = await read($, boardDelivered)
  const me = await $.session.id()
  const folder = baseName(await $.session.cwd())
  const now = await $.clock.now()
  const notes = (await readNotes($)).filter(
    n => n.session !== me && n.at > delivered && now - n.at < FRESH_MS && (!n.to || sameFolder(n.to, folder)),
  )
  await update($, boardDelivered, () => now)
  if (notes.length === 0) return null
  const asks = notes.filter(n => isForMe(n, folder))
  const facts = notes.filter(n => !n.to).slice(-CONTEXT_NOTES)
  const out = [
    "[work-desk shared board] Notes the user's other Claude sessions posted since this session last saw the board.",
  ]
  if (asks.length > 0) {
    out.push(
      'Requests addressed to this session (another session handed this work here): tell the user in one line what arrived and from where, and take it up when it fits the current work or the user agrees.',
      ...asks.map(n => `- REQUEST (from ${n.from}, ${stamp(n.at)}) ${n.text}`),
    )
  }
  if (facts.length > 0) {
    out.push('Shared facts: take them into account where relevant; do not mention them otherwise.', ...facts.map(n => `- (${n.from}, ${stamp(n.at)}) ${n.text}`))
  }
  return out.join('\n')
}

// 에이전트·Claude가 읽는 메모판 전체 (read_board 도구)
export async function boardText($: EngineInterface, query: string): Promise<string> {
  const q = query.trim().toLowerCase()
  const notes = (await readNotes($)).filter(n => q === '' || `${n.from} ${n.to ?? ''} ${n.text}`.toLowerCase().includes(q))
  if (notes.length === 0) return q ? `no board notes match "${query}"` : 'the shared board is empty'
  return notes
    .slice(-20)
    .map(n => `- (${n.from}${n.to ? ` → ${n.to}` : ''}, ${stamp(n.at)}) ${n.text}`)
    .join('\n')
}

// 처음 켜진 세션은 지금 시각부터 새 메모로 셈 (옛 메모로 토스트를 쏟지 않음)
export async function initBoard($: EngineInterface): Promise<void> {
  if ((await read($, boardSeen)) === 0) {
    const now = await $.clock.now()
    await update($, boardSeen, () => now)
  }
}

// 패널용: 메모판이 바뀌면 다시 그리도록 boardRev를 읽고 최근 메모를 돌려줌
export async function paneNotes($: EngineInterface, count: number): Promise<BoardNote[]> {
  await read($, boardRev)
  return (await readNotes($)).slice(-count).reverse()
}
