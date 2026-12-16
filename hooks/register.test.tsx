import { expect, mock, test } from 'claude-code/testing'

import { normPath, parseConversions, urlKeys } from './dedupe'
import { themeProblems } from './register'
import { resolveLang } from './i18n'

const PANE = {
  plugin: 'work-desk',
  component: 'Pane',
  requestId: 'work-desk',
  props: {
    title: '작업 현황',
    isFocused: false,
    bodyColumns: 50,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

function engine(on: any) {
  on('command.register', () => ({ value: { command: 'desk' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('theme.set', () => ({ value: { isDrawn: true } }))
  on('session.cwd', () => ({ value: cwd }))
  // 파일 시스템: files에 있는 파일만 있음 (경로는 대소문자·구분자 무시)
  on('fs.exists', (_: any, e: any) => {
    if (fsBroken) throw new Error('EACCES')
    return { value: fileOf(e.path) !== undefined }
  })
  on('fs.stat', (_: any, e: any) => {
    if (fsBroken) throw new Error('EACCES')
    const f = fileOf(e.path)
    return { value: { kind: 'file', size: f?.size ?? 0, mtimeMs: f?.mtime ?? 0, isLink: false } }
  })
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: 50000, window: 200000, percent: 25 },
      rateLimits: [{ kind: 'five_hour', percentUsed: 12 }],
    },
  }))
  clock = mock.clock(on, { now: 90000 })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  on('agent.register', (_: any, e: any) => {
    registered.push({ name: e.name, model: e.model })
    prompts.push(String(e.prompt ?? ''))
    return { value: { agent: `work-desk:${e.name}` } }
  })
  on('turn.complete', (_: any, e: any) => ({ text: e.answer }))
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__work-desk__${e.name}` } }))
  on('session.id', () => ({ value: sessionId }))
  on('prompt.submit', (_: any, e: any) => ({ text: e.text, context: e.context }))
  spawned = 0
  on('agent.spawn', (_: any, e: any) => (spawnModels.push(e.model), { model: e.subagentType === 'work-desk:scout' ? 'claude-haiku-5-5' : 'claude-fable-5-2', agentId: `agent-${++spawned}` }))
  mock.store(on)
}

let sessionId = 'session-A'
const HOME = 'C:\\Users\\me\\Desktop\\my-project'
let cwd = HOME
let files: Record<string, { size: number; mtime: number }> = {}
const fileOf = (p: string) => files[String(p).replace(/\//g, '\\').toLowerCase()]
let fsBroken = false
let clock: any
let spawned = 0
let spawnModels: (string | undefined)[] = []

let registered: { name: string; model: string }[] = []
let prompts: string[] = []

// 기본값 auto는 실행 환경의 로캘을 따르므로, 한국어 화면을 보는 테스트는 ko로 고정
const KO = { options: { language: 'ko' } } as const

test('the pane counts tool calls and draws the office, on every surface', KO, async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.tool.call({ tool: 'Write', file_path: 'C:\\x\\보고서.md', content: 'a' })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /도구 호출 2회/ }))?.text).toContain('턴 0회')
  // 자주 쓴 도구·최근 수정한 파일은 패널에서 뺌
  expect(await ui.find({ type: 'Text', text: /^보고서\.md$/ })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^○ 팀장/ }))?.text).toBe('○ 팀장(검토 · Fable): 대기')
  expect((await ui.find({ type: 'Text', text: /컨텍스트/ }))?.text).toContain('25%')
  expect((await ui.find({ type: 'Text', text: /폴더/ }))?.text).toBe('폴더: my-project')
  expect((await ui.find({ type: 'Text', text: /경과/ }))?.text).toBe('경과 시간: 1분 30초')
  await ui.unmount()

  // 데스크톱은 같은 값을 그림(계기·수치 칸·막대)으로 그림
  const desk = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const sources = (await desk.findAll({ type: 'Svg' })).map((x: any) => String(x?.props?.source ?? ''))
  const status = sources.find(x => x.includes('경과 시간')) ?? ''
  expect(status).toContain('25%')
  expect(status).toContain('1분 30초')
  expect(status).toContain('도구 호출')
  expect(sources.some(x => x.includes('최근 수정한 파일') || x.includes('자주 쓴 도구'))).toBe(false)
  // 사무실 장면: 도트 지도 위 직원 5명과 근무표, 그림 한도(131072자) 안
  const office = sources.find(x => x.includes('부장')) ?? ''
  expect(office).toContain('shape-rendering="crispEdges"')
  expect(office.length).toBeLessThan(131072)
  for (const title of ['팀장', '과장', '대리', '사원', '인턴']) expect(office).toContain(title)
  await desk.unmount()
})

test('the band shows folder and context, and hides', KO, async ($, on) => {
  engine(on)
  const BAND = {
    plugin: 'work-desk',
    component: 'AbovePrompt',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 5,
      bodyColumns: 100,
      scroll: { offset: 0, bodyRows: 5 },
      view: {},
    },
  } as const
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const line = await ui.find({ type: 'Text', text: /컨텍스트/ })
  expect(line?.text).toContain('my-project')
  expect(line?.text).toContain('5시간 한도 12%')
  await ui.press({ key: 'hide' })
  expect(await ui.find({ type: 'Text', text: /컨텍스트/ })).toBeUndefined()
  await ui.unmount()
})

const COMPOSE = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'], outputStyle: null, traits: [] } as const

test('the split guidance is added only where the Agent tool is offered', KO, async ($, on) => {
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' }] }))
  const withAgent = await $.prompt.compose({ ...COMPOSE, tools: ['Agent', 'Read'] })
  expect(withAgent.sections.map(s => s.id)).toContain('work-desk:split')
  const without = await $.prompt.compose({ ...COMPOSE, tools: ['Read'] })
  expect(without.sections.map(s => s.id)).not.toContain('work-desk:split')
})

test('the split guidance can be turned off', { options: { language: 'ko', split: false } }, async ($, on) => {
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' }] }))
  const r = await $.prompt.compose({ ...COMPOSE, tools: ['Agent'] })
  expect(r.sections.map(s => s.id)).not.toContain('work-desk:split')
})

test('Desktop paints the theme', () => {
  expect(themeProblems.filter(l => l.startsWith("Desktop won't paint"))).toEqual([])
})

test('four role agents register with their models', KO, async ($, on) => {
  registered = []
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(registered).toEqual([
    { name: 'scout', model: 'haiku' },
    { name: 'worker', model: 'sonnet' },
    { name: 'writer', model: 'opus' },
    { name: 'reviewer', model: 'claude-fable-5-2' },
  ])
})

test('writer and reviewer models are set apart', { options: { language: 'ko', writerModel: 'sonnet', reviewerModel: 'opus' } }, async ($, on) => {
  registered = []
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(registered.find(r => r.name === 'writer')?.model).toBe('sonnet')
  expect(registered.find(r => r.name === 'reviewer')?.model).toBe('opus')
})

test('the pane shows delegation by role and use by model', KO, async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Agent', subagent_type: 'work-desk:scout', description: 'find', prompt: 'find files' } as any)
  const usage = (model: string, out: number) => ({
    model, input_tokens: 1000, output_tokens: out, cache_read_input_tokens: 0, cache_creation_input_tokens: 0,
  })
  await $.turn.complete({ answer: '', durationMs: 1000, isAborted: false, turnId: 't1', agentId: 'a1', reason: 'answer', usage: usage('claude-haiku-5-5', 300) } as any)
  await $.turn.complete({ answer: '', durationMs: 2000, isAborted: false, turnId: 't2', reason: 'answer', usage: usage('claude-opus-5-5', 1500) } as any)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /역할 위임/ }))?.text).toContain('탐색 1')
  expect((await ui.find({ type: 'Text', text: /^Haiku/ }))?.text).toBe('Haiku: 1회 · 입력 1k · 출력 300')
  expect((await ui.find({ type: 'Text', text: /^Opus/ }))?.text).toBe('Opus: 1회 · 입력 1k · 출력 1.5k')
  await ui.unmount()
})

test('savings: agent work priced at the main model, and tokens read outside the main context', KO, async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const usage = (model: string, out: number) => ({
    model, input_tokens: 1000, output_tokens: out, cache_read_input_tokens: 0, cache_creation_input_tokens: 0,
  })
  await $.turn.complete({ answer: '', durationMs: 2000, isAborted: false, turnId: 't1', reason: 'answer', usage: usage('claude-opus-5-5', 1500) } as any)
  await $.turn.complete({ answer: '찾음: a.md, b.md', durationMs: 1000, isAborted: false, turnId: 't2', agentId: 'a1', reason: 'answer', usage: usage('claude-haiku-5-5', 300) } as any)
  const out = await $.command.run({ command: 'desk', args: '', origin: { kind: 'composer' } } as any)
  // Opus 환산 $0.0100 − Haiku 실제 $0.00025 = $0.00975
  expect(String((out as any).text)).toContain('절약(추정): $0.010 (Opus 단가 기준) · 대신 읽음 1k 토큰 · 보고로 받음 약 6 · 에이전트 1회')
})

test('a memo posted in one session reaches the other session once, as hidden context', KO, async ($, on) => {
  engine(on)
  sessionId = 'session-A'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'memo', args: '보고서 제출 마감 12-10 18시', origin: { kind: 'composer' } } as any)

  sessionId = 'session-B'
  const first = await $.prompt.submit({ text: '다음 작업', wait: false, origin: { kind: 'composer' } } as any)
  expect((first as any).context?.[0]).toContain('보고서 제출 마감 12-10 18시')
  const second = await $.prompt.submit({ text: '그다음', wait: false, origin: { kind: 'composer' } } as any)
  expect((second as any).context ?? []).toEqual([])
  sessionId = 'session-A'
})

test('the flow shows who handed what to whom, live', KO, async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: '보고서 정리', turnId: 'm1' } as any)
  await $.agent.spawn({ prompt: 'find', description: '참고문헌 파일 찾기', subagentType: 'work-desk:scout', provider: { plugin: 'work-desk' }, parentModel: 'claude-opus-5-5' } as any)
  await $.tool.call({ tool: 'Read', file_path: 'C:/x/refs.bib', agentId: 'agent-1' } as any)

  const live = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const intern = await live.find({ type: 'Text', text: /^● 사원/ })
  expect(intern?.text).toContain('● 사원(탐색 · Haiku): 근무 중 — 참고문헌 파일 찾기')
  expect(intern?.text).toContain('Read refs.bib')
  await live.unmount()

  const desk = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const svg = await desk.find({ type: 'Svg' })
  expect(String((svg as any)?.props?.source ?? '')).toContain('참고문헌 파일 찾기')
  await desk.unmount()

  await $.turn.complete({ answer: 'ok', durationMs: 3000, isAborted: false, turnId: 'a1', agentId: 'agent-1', reason: 'answer' } as any)
  const done = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await done.find({ type: 'Text', text: /^✓ 사원/ }))?.text).toContain('✓ 사원(탐색 · Haiku): 보고 완료 — 참고문헌 파일 찾기')
  await done.unmount()
})

test('a memo addressed to a folder reaches only the session working there, as a request', KO, async ($, on) => {
  engine(on)
  sessionId = 'session-A'
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'memo', args: '@my-project 그림 3 캡션 다시 써 주기', origin: { kind: 'composer' } } as any)
  await $.command.run({ command: 'memo', args: '@other-project 이건 다른 곳', origin: { kind: 'composer' } } as any)

  sessionId = 'session-B' // cwd my-project
  const got = await $.prompt.submit({ text: '다음', wait: false, origin: { kind: 'composer' } } as any)
  const block = String((got as any).context?.[0] ?? '')
  expect(block).toContain('REQUEST (from my-project')
  expect(block).toContain('그림 3 캡션')
  expect(block).not.toContain('다른 곳')

  const board = await $.tool.run({ tool: 'mcp__work-desk__read_board', query: '캡션' } as any)
  expect(String((board as any).result)).toContain('→ my-project')
  sessionId = 'session-A'
})

test('a finished draft comes back with the next step of the chain', KO, async ($, on) => {
  engine(on)
  on('agent.report', (_: any, e: any) => ({ text: e.text }))
  const r = await $.agent.report({ agentId: 'w1', subagentType: 'work-desk:writer', provider: { plugin: 'work-desk' }, status: 'completed', text: '초안 작성함' } as any)
  expect((r as any).text).toContain('초안 작성함')
  expect((r as any).text).toContain('work-desk:reviewer')
  const nested = await $.agent.report({ agentId: 'w2', parentAgentId: 'x', subagentType: 'work-desk:writer', provider: { plugin: 'work-desk' }, status: 'completed', text: '하위' } as any)
  expect((nested as any).text).toBe('하위')
})

test('the flow marks a hand-off from the writer to the reviewer', KO, async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: '초안', turnId: 'm1' } as any)
  await $.agent.spawn({ prompt: 'p', description: '2절 초안', subagentType: 'work-desk:writer', provider: { plugin: 'work-desk' }, parentModel: 'claude-opus-5-5' } as any)
  await $.turn.complete({ answer: 'ok', durationMs: 3000, isAborted: false, turnId: 'a1', agentId: 'agent-1', reason: 'answer' } as any)
  await $.agent.spawn({ prompt: 'p', description: '2절 검토', subagentType: 'work-desk:reviewer', provider: { plugin: 'work-desk' }, parentModel: 'claude-opus-5-5' } as any)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /2절 검토/ }))?.text).toContain('← 과장 결과 인계')
  await ui.unmount()
  const desk = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const svg = await desk.find({ type: 'Svg' })
  // 사무실 장면: 팀장 줄에 과장 결과를 받아 시작했다고 표시
  expect(String((svg as any)?.props?.source ?? '')).toContain('← 과장 결과 받아 시작')
  await desk.unmount()
})

test('built-in agents follow the split unless the call names a model', KO, async ($, on) => {
  engine(on)
  spawnModels = []
  const base = { prompt: 'p', description: 'd', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', fork: false, background: false, tool_use_id: 't' }
  await $.agent.spawn({ ...base, subagentType: 'Explore' } as any)
  await $.agent.spawn({ ...base, subagentType: 'general-purpose' } as any)
  await $.agent.spawn({ ...base, subagentType: 'Plan' } as any)
  await $.agent.spawn({ ...base, subagentType: 'general-purpose', model: 'opus' } as any)
  await $.agent.spawn({ ...base, subagentType: 'fork', fork: true } as any)
  await $.agent.spawn({ ...base, subagentType: 'other:agent', provider: { plugin: 'other' } } as any)
  expect(spawnModels).toEqual(['haiku', 'sonnet', 'opus', 'opus', undefined, undefined])
})

test('routing of built-in agents can be turned off', { options: { language: 'ko', routeBuiltins: false } }, async ($, on) => {
  engine(on)
  spawnModels = []
  await $.agent.spawn({ prompt: 'p', description: 'd', subagentType: 'Explore', provider: { plugin: 'engine' }, parentModel: 'x', fork: false } as any)
  expect(spawnModels).toEqual([undefined])
})

// ── 세션 간 중복 작업 알림 ──────────────────────────────────────────────
const CONVERT_A = 'C:/tools/markitdown.exe "C:/docs/보고서.pdf" -o "C:/tmp/a/보고서.md"'
const CONVERT_B = '& "markitdown.exe" "c:\\DOCS\\보고서.pdf" -o "C:\\tmp\\b\\보고서.md"'
const PDF = 'c:\\docs\\보고서.pdf'
const MD_A = 'c:\\tmp\\a\\보고서.md'
const MD_A_SHOWN = 'C:\\tmp\\a\\보고서.md'
const READ_PDF = { tool: 'Read', file_path: 'C:/Docs/보고서.PDF' } as any
// 변환 호출 시각(시계 90000) 뒤에 쓰인 .md
const fresh = () => ({ [PDF]: { size: 100, mtime: 5000 }, [MD_A]: { size: 40, mtime: 95000 } })
// 거절 사유: 플러그인 거절은 { deny }, 오류 결과로 바뀌어 오면 그 text
const denied = (r: any): string => String(r?.deny ?? (r?.isError ? r?.text : '') ?? '')
const noteOf = (r: any): string => String(r?.context ?? '')

function asSession(id: string, folder: string) {
  sessionId = id
  cwd = `C:\\work\\${folder}`
}

function restore() {
  sessionId = 'session-A'
  cwd = HOME
  files = {}
  fsBroken = false
}

// 사람이 보고 있는 세션(isInteractive)인지 session.start로 알려 줌
async function start($: any, isInteractive = true) {
  await $.session.start({ cwd: '/', surface: isInteractive ? 'terminal' : null, isInteractive })
}

test('another session converting the same document gets the .md as a notice, not a refusal', KO, async ($, on) => {
  try {
    engine(on)
    files = fresh()
    await start($)
    asSession('session-A', 'proj-a')
    expect(denied(await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any))).toBe('')

    // B 세션 폴더 밖의 .md라 읽으려면 새 권한이 필요할 수 있음: 막지 않고 결과 뒤에 알림
    asSession('session-B', 'proj-b')
    const again = await $.tool.call({ tool: 'PowerShell', command: CONVERT_B } as any)
    expect(denied(again)).toBe('')
    expect(noteOf(again)).toContain('proj-a 세션')
    expect(noteOf(again)).toContain(MD_A_SHOWN)
    const read = await $.tool.call(READ_PDF)
    expect(denied(read)).toBe('')
    expect(noteOf(read)).toContain(MD_A_SHOWN)
  } finally {
    restore()
  }
})

test('the same session is sent to its own .md, may insist once, and is stopped again after 10 minutes', KO, async ($, on) => {
  try {
    engine(on)
    files = fresh()
    await start($)
    asSession('session-A', 'proj-a')
    await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any)

    const why = denied(await $.tool.call(READ_PDF))
    expect(why).toContain('이 세션이')
    expect(why).toContain(MD_A_SHOWN)
    expect(why).toContain('원본을 다시 읽지 말고 그 파일을 읽으세요')
    // 다시 하면 그대로 실행 (도구가 달라도 같은 원본이면 같은 출구), 그 뒤로는 막지도 알리지도 않음
    expect(denied(await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any))).toBe('')
    const quiet = await $.tool.call(READ_PDF)
    expect(denied(quiet)).toBe('')
    expect(noteOf(quiet)).not.toContain('work-desk 중복 알림')

    await clock.advance(11 * 60 * 1000)
    expect(denied(await $.tool.call(READ_PDF))).toContain(MD_A_SHOWN)
  } finally {
    restore()
  }
})

test('a session nobody is watching gets the notice only', KO, async ($, on) => {
  try {
    engine(on)
    files = fresh()
    await start($, false)
    asSession('session-A', 'proj-a')
    await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any)
    const r = await $.tool.call(READ_PDF)
    expect(denied(r)).toBe('')
    expect(noteOf(r)).toContain(MD_A_SHOWN)
  } finally {
    restore()
  }
})

test('a Read of some pages gets the notice only', KO, async ($, on) => {
  try {
    engine(on)
    files = fresh()
    await start($)
    asSession('session-A', 'proj-a')
    await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any)
    const r = await $.tool.call({ ...READ_PDF, pages: '1-2' })
    expect(denied(r)).toBe('')
    expect(noteOf(r)).toContain(MD_A_SHOWN)
  } finally {
    restore()
  }
})

test('a changed original (new modification time) gets no notice', KO, async ($, on) => {
  try {
    engine(on)
    files = fresh()
    await start($)
    asSession('session-A', 'proj-a')
    await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any)

    files[PDF] = { size: 100, mtime: 7000 }
    const r = await $.tool.call(READ_PDF)
    expect(denied(r)).toBe('')
    expect(noteOf(r)).not.toContain('work-desk 중복 알림')
  } finally {
    restore()
  }
})

test('a deleted .md gets no notice', KO, async ($, on) => {
  try {
    engine(on)
    files = fresh()
    await start($)
    asSession('session-A', 'proj-a')
    await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any)

    delete files[MD_A]
    const r = await $.tool.call(READ_PDF)
    expect(denied(r)).toBe('')
    expect(noteOf(r)).not.toContain('work-desk 중복 알림')
  } finally {
    restore()
  }
})

test('an .md overwritten by another document no longer counts for the first one', KO, async ($, on) => {
  try {
    engine(on)
    files = fresh()
    await start($)
    asSession('session-A', 'proj-a')
    await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any)

    files['c:\\docs\\다른.docx'] = { size: 70, mtime: 5000 }
    files[MD_A] = { size: 55, mtime: 96000 }
    await $.tool.call({ tool: 'Bash', command: 'markitdown "C:/docs/다른.docx" -o "C:/tmp/a/보고서.md"' } as any)
    const r = await $.tool.call(READ_PDF)
    expect(denied(r)).toBe('')
    expect(noteOf(r)).not.toContain('work-desk 중복 알림')
  } finally {
    restore()
  }
})

test('piped output and an .md older than the call are not recorded', KO, async ($, on) => {
  try {
    engine(on)
    files = fresh()
    await start($)
    asSession('session-A', 'proj-a')
    await $.tool.call({ tool: 'PowerShell', command: 'markitdown "C:/docs/보고서.pdf" | Out-File "C:/tmp/a/보고서.md"' } as any)
    expect(denied(await $.tool.call(READ_PDF))).toBe('')

    files[MD_A] = { size: 40, mtime: 1000 }
    await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any)
    expect(denied(await $.tool.call(READ_PDF))).toBe('')
  } finally {
    restore()
  }
})

test('duplicate-work notices can be turned off', { options: { language: 'ko', dedupe: false } }, async ($, on) => {
  try {
    engine(on)
    files = fresh()
    await start($)
    asSession('session-A', 'proj-a')
    await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any)
    const r = await $.tool.call(READ_PDF)
    expect(denied(r)).toBe('')
    expect(noteOf(r)).not.toContain('work-desk 중복 알림')
  } finally {
    restore()
  }
})

test('the tool still runs when the file system refuses', KO, async ($, on) => {
  try {
    engine(on)
    files = fresh()
    fsBroken = true
    await start($)
    asSession('session-A', 'proj-a')
    const r = await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any)
    expect(denied(r)).toBe('')
    expect((r as any).result === undefined).toBe(false)
    expect(denied(await $.tool.call(READ_PDF))).toBe('')
  } finally {
    restore()
  }
})

test('the tool still runs when the store fails', KO, async ($, on) => {
  try {
    on('session.cwd', () => ({ value: 'C:\\work\\proj-a' }))
    on('session.id', () => ({ value: 'session-A' }))
    on('fs.exists', () => ({ value: true }))
    on('fs.stat', () => ({ value: { kind: 'file', size: 10, mtimeMs: 95000, isLink: false } }))
    on('store.get', () => {
      throw new Error('store down')
    })
    on('store.set', () => {
      throw new Error('store down')
    })
    mock.clock(on, { now: 90000 })
    on('tool.call', () => ({ result: {} }))
    const r = await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any)
    expect(denied(r)).toBe('')
    expect((r as any).result === undefined).toBe(false)
    const web = await $.tool.call({ tool: 'WebFetch', url: 'https://example.com/a', prompt: 'p' } as any)
    expect((web as any).result === undefined).toBe(false)
  } finally {
    restore()
  }
})

test('a web search done in another session comes back with where and when', KO, async ($, on) => {
  try {
    engine(on)
    asSession('session-A', 'proj-a')
    await $.tool.call({ tool: 'WebSearch', query: 'Coffee  bean roasting curve', mode: 'standard' } as any)

    asSession('session-F', 'proj-f')
    const r = await $.tool.call({
      tool: 'Bash',
      command: `ego-browser nodejs -e 'await page.goto("https://www.google.com/search?q=coffee+bean+roasting+curve")'`,
    } as any)
    expect(denied(r)).toBe('')
    const note = noteOf(r)
    expect(note).toContain('proj-a 세션')
    expect(note).toContain('검색 "Coffee  bean roasting curve"')
  } finally {
    restore()
  }
})

test('paths, markitdown commands and search addresses are read alike across spellings', () => {
  expect(normPath('/c/Users/Me/../me/a.PDF', 'C:\\x').key).toBe('c:\\users\\me\\a.pdf')
  expect(normPath('docs\\a.pdf', 'C:\\Work\\p').abs).toBe('C:\\Work\\p\\docs\\a.pdf')
  expect(normPath('file:///C:/Work/a.docx', 'C:\\x').abs).toBe('C:\\Work\\a.docx')
  expect(parseConversions('cd "C:/w" && markitdown a.docx > out/a.md')).toEqual([{ src: 'a.docx', out: 'out/a.md' }])
  expect(parseConversions('markitdown "x.hwpx" -o "x.md"; markitdown y.xlsx --output=y.md')).toEqual([
    { src: 'x.hwpx', out: 'x.md' },
    { src: 'y.xlsx', out: 'y.md' },
  ])
  expect(parseConversions('for f in *.pdf; do markitdown "$f" -o "$f.md"; done')).toEqual([])
  expect(urlKeys('https://search.naver.com/search.naver?query=%EC%BB%A4%ED%94%BC').map(k => k.key)).toContain('q:커피')
  expect(urlKeys('http://www.Example.com/a/#top')[0]?.key).toBe('u:example.com/a')
  // 파이프·덧붙이기는 출력 파일로 보지 않음
  expect(parseConversions('markitdown a.pdf | Out-File a.md')).toEqual([{ src: 'a.pdf' }])
  expect(parseConversions('markitdown a.pdf >> a.md')).toEqual([{ src: 'a.pdf' }])
  // 개인정보: 검색 엔진이 아닌 주소는 ? 뒤를 버리고, 검색 엔진은 q만 남김
  const plain = urlKeys('https://user:pw@files.example.com/doc?id=1&token=abc')[0]
  expect(plain?.key).toBe('u:files.example.com/doc')
  expect(plain?.src).toBe('https://files.example.com/doc')
  const search = urlKeys('https://www.google.com/search?q=a+b&sig=zz&key=k').map(k => k.src).join(' ')
  expect(search).not.toContain('sig=')
  expect(search).not.toContain('key=')
  expect(urlKeys(`https://example.com/${'x'.repeat(400)}`)[0]?.key.length).toBeLessThan(301)
})

// ── 언어 설정 (language: en / ja / zh) ───────────────────────────────────
const EN = { options: { language: 'en' } } as const
const HANGUL = /[가-힣]/
const BAND_PROPS = {
  plugin: 'work-desk',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 5, bodyColumns: 100, scroll: { offset: 0, bodyRows: 5 }, view: {} },
} as const

test('English: the band line and the pane have no Korean', EN, async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ ...BAND_PROPS, surface: 'desktop' })
  const line = String((await band.find({ type: 'Text', text: /Context/ }))?.text ?? '')
  expect(line).toContain('Context 25%')
  expect(line).toContain('5-hour limit 12%')
  expect(line).toContain('💰 saved')
  expect(HANGUL.test(line)).toBe(false)
  await band.unmount()

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /^Office \(live\)$/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /^Shared memo board \(all sessions\)$/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /^○ Lead/ }))?.text).toBe('○ Lead (Review · Fable): idle')
  const texts = (await ui.findAll({ type: 'Text' })).map((x: any) => String(x?.text ?? ''))
  expect(texts.filter(t => HANGUL.test(t))).toEqual([])
  await ui.unmount()

  // 데스크톱 그림(사무실 장면·대시보드)에도 한글이 없음
  const desk = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const sources = (await desk.findAll({ type: 'Svg' })).map((x: any) => String(x?.props?.source ?? ''))
  expect(sources.some(x => x.includes('Director'))).toBe(true)
  expect(sources.filter(x => HANGUL.test(x)).length).toBe(0)
  await desk.unmount()
})

test('English: /memo replies in English', EN, async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.command.run({ command: 'memo', args: 'report due 12-10 18:00', origin: { kind: 'composer' } } as any)
  expect(String((out as any).text)).toBe('Posted to the memo board: report due 12-10 18:00')
  const ask = await $.command.run({ command: 'memo', args: '@other-project redo figure 3', origin: { kind: 'composer' } } as any)
  expect(String((ask as any).text)).toBe('Request sent to the other-project session: redo figure 3')
})

test('English: agent prompts and the board guidance do not ask for Korean', EN, async ($, on) => {
  prompts = []
  engine(on)
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' }] }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(prompts.length).toBe(4)
  for (const p of prompts) {
    expect(p).not.toContain('Korean')
    expect(HANGUL.test(p)).toBe(false)
    expect(p).toContain("in the user's language")
  }
  const r = await $.prompt.compose({ ...COMPOSE, tools: ['Agent', 'Read'] })
  const share = r.sections.find(s => s.id === 'work-desk:share')?.text ?? ''
  expect(share).toContain("one specific line in the user's language")
  expect(share).not.toContain('Korean')
})

test('English: the duplicate-work notice is in English', EN, async ($, on) => {
  try {
    engine(on)
    files = fresh()
    await start($)
    asSession('session-A', 'proj-a')
    await $.tool.call({ tool: 'Bash', command: CONVERT_A } as any)
    asSession('session-B', 'proj-b')
    const note = noteOf(await $.tool.call({ tool: 'PowerShell', command: CONVERT_B } as any))
    expect(note).toContain('[work-desk duplicate notice]')
    expect(note).toContain('the proj-a session')
    expect(note).toContain(MD_A_SHOWN)
    expect(note).not.toContain('중복 알림')
  } finally {
    restore()
  }
})

test('Japanese: the band line', { options: { language: 'ja' } }, async ($, on) => {
  engine(on)
  const band = await $.ui.mount({ ...BAND_PROPS, surface: 'desktop' })
  const line = String((await band.find({ type: 'Text', text: /コンテキスト/ }))?.text ?? '')
  expect(line).toContain('コンテキスト 25%')
  expect(line).toContain('5時間上限 12%')
  expect(HANGUL.test(line)).toBe(false)
  await band.unmount()
})

test('Chinese: /memo replies in Chinese', { options: { language: 'zh' } }, async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.command.run({ command: 'memo', args: '12-10 截止', origin: { kind: 'composer' } } as any)
  expect(String((out as any).text)).toBe('已发布到便签板: 12-10 截止')
})

test('resolveLang: auto는 지원 언어 중 하나, 명시한 ja는 그대로', () => {
  expect(['ko', 'en', 'ja', 'zh']).toContain(resolveLang('auto'))
  expect(resolveLang('ja')).toBe('ja')
})
