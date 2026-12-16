// ── 작업 흐름: 누가 누구에게 무엇을 맡겼고, 지금 무엇을 하는지 ─────────────────
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { FlowNode } from '../types'
import { L } from './i18n'

const MAX_NODES = 14

export const flow = atom({ plugin: 'work-desk', key: 'flow' } as const, [] as FlowNode[], { shape: 'flow-2' })
// 진행 중인 에이전트가 있을 때 경과 시간을 다시 그리기 위한 박자
export const flowTick = atom({ plugin: 'work-desk', key: 'flowTick' } as const, 0)
export const paneOpened = atom({ plugin: 'work-desk', key: 'paneOpened' } as const, false)

// 역할 이름은 언어 표(L.duty)에서 읽음
const info = (key: string, color: string) => ({
  get label() {
    return L.duty[key] ?? key
  },
  color,
})
const OTHER = info('other', '#5a5751')
const ROLE_INFO: Record<string, { label: string; color: string }> = {
  main: info('main', '#2b5c8a'),
  scout: info('scout', '#2e7d4f'),
  worker: info('worker', '#a8701a'),
  writer: info('writer', '#6b4f96'),
  reviewer: info('reviewer', '#b23a30'),
  other: OTHER,
}

export function roleColor(key: string): string {
  return (ROLE_INFO[key] ?? OTHER).color
}

export function roleKey(subagentType: string): string {
  const short = subagentType.replace(/^work-desk:/, '')
  return short in ROLE_INFO && short !== 'main' ? short : 'other'
}

export function modelName(id: string): string {
  for (const name of ['haiku', 'sonnet', 'opus', 'fable']) {
    if (id.toLowerCase().includes(name)) return name.charAt(0).toUpperCase() + name.slice(1)
  }
  return id
}

const fileName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

// 도구 호출 하나를 사람이 읽는 한 줄로
export function actionOf(e: { tool: unknown } & Record<string, unknown>): string {
  const tool = String(e.tool)
  const str = (k: string) => (typeof e[k] === 'string' ? (e[k] as string) : '')
  if (str('file_path')) return `${tool} ${fileName(str('file_path'))}`
  if (str('notebook_path')) return `${tool} ${fileName(str('notebook_path'))}`
  if (str('command')) return `${tool}: ${clip(str('command').replace(/\s+/g, ' '), 50)}`
  if (str('pattern')) return `${tool} "${clip(str('pattern'), 30)}"`
  if (str('query')) return `${tool} "${clip(str('query'), 30)}"`
  if (str('url')) return `${tool} ${clip(str('url'), 40)}`
  if (str('description')) return `${tool}: ${clip(str('description'), 40)}`
  return tool.replace(/^mcp__[^_]+__/, '')
}

async function change($: EngineInterface, fn: (nodes: FlowNode[]) => FlowNode[]): Promise<void> {
  await update($, flow, nodes => fn(nodes).slice(-MAX_NODES))
}

async function ensureMain($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  await change($, nodes =>
    nodes.some(n => n.id === 'main')
      ? nodes
      : [{ id: 'main', parent: '', role: 'main', type: 'main', model: '', desc: '', status: 'idle', startedAt: now, endedAt: 0, tools: 0, action: '', outTokens: 0 }, ...nodes],
  )
}

export async function onMainTurnStart($: EngineInterface): Promise<void> {
  await ensureMain($)
  const now = await $.clock.now()
  await change($, nodes => nodes.map(n => (n.id === 'main' ? { ...n, status: 'running', startedAt: now, endedAt: 0, tools: 0, action: '' } : n)))
}

export async function onSpawn(
  $: EngineInterface,
  spawn: { agentId: string; parentAgentId?: string; subagentType: string; description: string; model: string },
): Promise<void> {
  await ensureMain($)
  const now = await $.clock.now()
  const parent = spawn.parentAgentId ?? 'main'
  const nodes = await read($, flow)
  const boss = nodes.find(n => n.id === parent)
  // 같은 지휘 아래에서 방금 끝난 에이전트의 결과를 받아 맡긴 일이면 인계로 표시
  // 끝난 시각이 같으면 나중에 맡긴 쪽
  const prev = nodes
    .filter(n => n.parent === parent && n.status === 'done' && n.endedAt >= (boss?.startedAt ?? 0))
    .reduce<FlowNode | undefined>((best, n) => (best === undefined || n.endedAt >= best.endedAt ? n : best), undefined)
  const node: FlowNode = {
    id: spawn.agentId,
    parent,
    role: roleKey(spawn.subagentType),
    type: spawn.subagentType,
    model: modelName(spawn.model),
    desc: spawn.description,
    ...(prev ? { after: prev.id } : {}),
    status: 'running',
    startedAt: now,
    endedAt: 0,
    tools: 0,
    action: '',
    outTokens: 0,
  }
  // 오래된 끝난 노드부터 밀어냄 (지휘 노드는 남김)
  await change($, nodes => {
    const next = [...nodes.filter(n => n.id !== node.id), node]
    while (next.length > MAX_NODES) {
      const i = next.findIndex(n => n.id !== 'main' && n.status !== 'running')
      if (i < 0) break
      next.splice(i, 1)
    }
    return next
  })
}

export async function onToolCall($: EngineInterface, agentId: string | undefined, action: string): Promise<void> {
  const id = agentId ?? 'main'
  if (id === 'main') await ensureMain($)
  await change($, nodes => nodes.map(n => (n.id === id ? { ...n, tools: n.tools + 1, action } : n)))
}

export async function onTurnEnd(
  $: EngineInterface,
  agentId: string | undefined,
  info: { failed: boolean; model?: string; outTokens: number },
): Promise<void> {
  const id = agentId ?? 'main'
  const now = await $.clock.now()
  await change($, nodes =>
    nodes.map(n =>
      n.id === id
        ? {
            ...n,
            status: id === 'main' ? 'idle' : info.failed ? 'failed' : 'done',
            endedAt: now,
            model: info.model ? modelName(info.model) : n.model,
            outTokens: n.outTokens + info.outTokens,
          }
        : n,
    ),
  )
}

export async function clearFlow($: EngineInterface): Promise<void> {
  await change($, nodes => nodes.filter(n => n.id === 'main' || n.status === 'running'))
}

// 진행 중인 에이전트가 있으면 박자를 올려 경과 시간을 다시 그림
export async function tickFlow($: EngineInterface, walking = false): Promise<void> {
  const nodes = await read($, flow)
  if (walking || nodes.some(n => n.status === 'running' && n.id !== 'main')) await update($, flowTick, n => n + 1)
}

// 첫 위임 때 패널을 한 번 열어 줌
export async function openOnce($: EngineInterface, open: () => Promise<unknown>): Promise<void> {
  if (await read($, paneOpened)) return
  await update($, paneOpened, () => true)
  await open()
}

export type FlowView = { nodes: FlowNode[]; now: number }

export async function flowView($: EngineInterface): Promise<FlowView> {
  await read($, flowTick)
  return { nodes: await read($, flow), now: await $.clock.now() }
}

// ── 그리기 ──────────────────────────────────────────────────────────────
export function seconds(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const u = L.unit
  return s >= 60 ? `${Math.floor(s / 60)}${u.m} ${s % 60}${u.s}` : `${s}${u.s}`
}

export function roleLabel(n: FlowNode): string {
  const info = ROLE_INFO[n.role] ?? OTHER
  const label = n.role === 'other' ? n.type : info.label
  return n.model ? `${label} · ${n.model}` : label
}

