import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionUsage, ThemeSetArgs } from 'claude-code'

import type { DeskStats } from '../types'
import { boardText, checkBoard, contextBlock, initBoard, isForMe, paneNotes, postNote, removeNote, clearNotes, stamp } from './board'
import { activitySvg, dashAlt, kTok as kTokens, statusSvg } from './dashboard'
import { dedupeCall, setInteractive } from './dedupe'
import type { DedupeInput } from './dedupe'
import type { DashData } from './dashboard'
import {
  actionOf,
  clearFlow,
  flowView,
  modelName,
  onMainTurnStart,
  onSpawn,
  onToolCall,
  onTurnEnd,
  openOnce,
  roleColor,
  tickFlow,
} from './flow'
import { busyDesks, officeLines, officeSvg } from './office'
import { officeView, officeWalking, sceneAlt, sceneSvgFit, syncOffice } from './scene'
import type { DeskModels } from './office'
import { makeColors } from './make-colors.js'
import { NO_SAVINGS, addAgentTurn, addLifetime, mainLabel, readLifetime, savedUsd, usd } from './savings'
import type { Lifetime } from './savings'
import { clockText, dropNotified, pollJobs, runningJobs, trackJob } from './progress'
import { L, duration, resolveLang, setLang } from './i18n'

// ── 상태 ────────────────────────────────────────────────────────────────
const PANE = 'work-desk'
const EMPTY: DeskStats = {
  turns: 0,
  tools: 0,
  byTool: {},
  byRole: {},
  byModel: {},
  files: [],
  lastTurn: null,
  warned: [],
}
// 필드를 바꾸면 shape 태그도 바꿔야 이전 버전이 저장한 값을 버림
const stats = atom({ plugin: 'work-desk', key: 'stats' } as const, EMPTY, {
  shape: 'stats-2',
})
const savings = atom({ plugin: 'work-desk', key: 'savings' } as const, NO_SAVINGS, { shape: 'savings-1' })
const isBandHidden = atom({ plugin: 'work-desk', key: 'isBandHidden' } as const, false)

// ── 읽기 편한 테마 ─────────────────────────────────────────────────────
// 테마 이름(label)만 언어에 따라 바뀜
const THEME_DEF = {
  roles: { accent: '#2b5c8a', danger: '#b23a30', success: '#3f7d3a', warning: '#a8701a', pro: '#6b4f96' },
  light: {
    gray: {
      anchors: {
        'surface-0': '#f1efea',
        'surface-1': '#f7f5f1',
        'surface-2': '#fcfbf8',
        'text-primary': '#1b1a18',
        'text-secondary': '#3d3b37',
        'text-muted': '#5a5751',
      },
    },
  },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#17181a',
        'surface-1': '#1e1f22',
        'surface-2': '#25272a',
        'surface-3': '#2a2c30',
        'text-primary': '#ecebe8',
        'text-secondary': '#c9c7c2',
        'text-muted': '#a6a39d',
      },
    },
  },
}
export const { theme, problems: themeProblems } = makeColors({ label: '작업 데스크', ...THEME_DEF })
const looks = (colors: typeof theme): { plain: ThemeSetArgs; styled: ThemeSetArgs } => ({
  plain: { colors },
  styled: { colors, style: { Text: { fontSize: 15, lineHeight: 25 } } },
})

// ── 역할별 에이전트: 주 모델이 지휘하고 일을 나눠 주고받음 ───────────────
type Role = {
  name: 'scout' | 'worker' | 'writer' | 'reviewer'
  readonly label: string
  heavy: boolean
  model: string
  tools: readonly string[]
  description: string
  readonly prompt: string
}

// 언어에 따라 바뀌는 글은 L에서 읽으므로, 등록할 때(setLang 뒤) 만듦
const reportRule = (): string =>
  [
    `Reply to the orchestrator, not to the user: ${L.reportStyle}, no greeting, no restating the task. Name every file you used by its full path.`,
    `If you have the read_board tool, check the shared board (notes from the user's other sessions) before concluding a fact is missing. If you have share_note and you settled a durable fact (deadline, file path, decision, checked number), post it there in ${L.oneLine}.`,
  ].join('\n')

const ROLES: readonly Role[] = [
  {
    name: 'scout',
    get label() {
      return L.duty.scout ?? 'scout'
    },
    heavy: false,
    model: 'haiku',
    tools: ['Read', 'Grep', 'Glob', 'Bash', 'PowerShell', 'WebFetch', 'WebSearch'],
    description:
      'Light, cheap (Haiku). Find files, read many files or documents and pull out the facts asked for, look things up on the web, convert documents to text, and look up what the user\'s other Claude sessions already worked out (their transcripts). Read-only. Use it before writing or deciding, so the main context stays small.',
    get prompt() {
      return [
        'You are the scout of a team of models. You gather facts; you never edit or create project files.',
        'Search narrowly, read only the parts you need (offset/limit), and stop once the question is answered.',
        'Return a short structured summary: the facts asked for, each with its source (path and line, page, or URL). Say plainly what you could not find.',
        reportRule(),
      ].join('\n')
    },
  },
  {
    name: 'worker',
    get label() {
      return L.duty.worker ?? 'worker'
    },
    heavy: false,
    model: 'sonnet',
    tools: ['Read', 'Write', 'Edit', 'Grep', 'Glob', 'Bash', 'PowerShell', 'NotebookEdit'],
    description:
      'Mid-cost (Sonnet). Mechanical execution once the plan is clear: format conversion, bulk or repetitive edits, building tables, running scripts, tidying files. Give it exact files and instructions.',
    get prompt() {
      return [
        'You are the worker of a team of models. You carry out a plan that is already decided; you do not redesign it.',
        'Do exactly what the brief asks, on the files it names. If the brief is ambiguous or a step would change something it did not name, stop and report the question instead of guessing.',
        'Return what you changed (file, what), what you ran and its result, and anything left undone.',
        reportRule(),
      ].join('\n')
    },
  },
  {
    name: 'writer',
    get label() {
      return L.duty.writer ?? 'writer'
    },
    heavy: true,
    model: 'heavy',
    tools: ['Read', 'Grep', 'Glob', 'Write', 'Edit'],
    description:
      'Strong model (Opus by default). Draft the core text that needs the best reasoning: proposal or report sections, research design, abstracts, key arguments. Give it the materials (paths, facts from scout) and the required form and length.',
    get prompt() {
      return [
        'You are the writer of a team of models: you draft the core text of research documents (proposals, reports, papers).',
        `Follow the user's instructions files (CLAUDE.md): ${L.writerRules}. Do not invent references or figures; use only the materials given or read.`,
        'Write the draft into the file the brief names, or return it whole if none is named. Then list the assumptions you made and the facts still missing.',
        reportRule(),
      ].join('\n')
    },
  },
  {
    name: 'reviewer',
    get label() {
      return L.duty.reviewer ?? 'reviewer'
    },
    heavy: true,
    model: 'heavy',
    tools: ['Read', 'Grep', 'Glob'],
    description:
      "Top model (Fable by default), a second view from a different model than the writer. Review a draft or a finished change before it reaches the user: correctness, terminology and style against the user's rules, consistency, missing pieces. Read-only; returns a ranked list of issues.",
    get prompt() {
      return [
        'You are the reviewer of a team of models. You read; you never edit.',
        `Check the named draft or change against the task, the user's instructions files (CLAUDE.md, ${L.glossary}) and the facts it relies on.`,
        `Return a ranked list of issues, most serious first: where (file and line or section), what is wrong, and the fix. Say "${L.noIssues}" when you find none. Do not rewrite the document.`,
        reportRule(),
      ].join('\n')
    },
  },
]

const BOARD_TOOLS = ['mcp__work-desk__read_board', 'mcp__work-desk__share_note']

const SESSION_TOOLS = [
  'mcp__ccd_session_mgmt__list_sessions',
  'mcp__ccd_session_mgmt__search_session_transcripts',
  'mcp__ccd_session_mgmt__list_events',
]

type Models = { writer: string; reviewer: string }

function agentSpec(role: Role, models: Models, withExtras: boolean) {
  const extras = withExtras ? [...BOARD_TOOLS, ...(role.name === 'scout' ? SESSION_TOOLS : [])] : []
  return {
    name: role.name,
    description: role.description,
    prompt: role.prompt,
    tools: [...role.tools, ...extras],
    model: role.name === 'writer' ? models.writer : role.name === 'reviewer' ? models.reviewer : role.model,
  }
}

// 앱 기본 에이전트도 같은 분업을 따름 (호출에 model을 따로 주지 않았을 때만)
const BUILTIN_TIER: Record<string, 'light' | 'mid' | 'heavy'> = {
  Explore: 'light',
  'web-fetch': 'light',
  'claude-code-guide': 'light',
  'statusline-setup': 'light',
  'general-purpose': 'mid',
  Plan: 'heavy',
}

type SpawnLike = {
  subagentType: string
  provider: { plugin: string }
  model?: string
  fork: boolean
  workflow?: unknown
  resume?: unknown
  isTeammate?: true
}

export function builtinModel(e: SpawnLike, heavyModel: string): string | null {
  if (e.fork || e.workflow || e.resume || e.isTeammate || e.model) return null
  if (e.provider.plugin !== 'engine') return null
  const tier = BUILTIN_TIER[e.subagentType]
  if (!tier) return null
  return tier === 'light' ? 'haiku' : tier === 'mid' ? 'sonnet' : heavyModel
}

function roleOf(subagentType: string): string {
  const short = subagentType.replace(/^work-desk:/, '')
  return ROLES.some(r => r.name === short) ? short : 'other'
}

function modelLabel(id: string): string {
  for (const name of ['haiku', 'sonnet', 'opus', 'fable']) {
    if (id.toLowerCase().includes(name)) return name.charAt(0).toUpperCase() + name.slice(1)
  }
  return id
}

function splitText(models: Models, progress: boolean): string {
  return [
    '# Role split across models (work-desk mod)',
    'You are the orchestrator on the main model. Hand work to the role agents below (Agent tool, subagent_type as named) and pass results between them; keep the conversation with the user, decisions and the final integration yourself.',
    'Your own turns are for deciding, briefing and integrating, not for doing every step yourself: hands-on work that takes more than a few tool calls (reading around, bulk edits, running and checking scripts, rendering and comparing output) goes to an agent while you plan the next piece. If you notice you have been working alone for many calls while every role sits idle, stop and hand the next independent piece out.',
    '- work-desk:scout (Haiku): find files, read and extract facts from many files or documents, web lookups, document-to-text conversion. Ask for a short summary with sources.',
    '- work-desk:worker (Sonnet): execution of a decided plan: format conversion, bulk edits, porting functions, tables, running scripts and reporting their numbers, tidying. Give exact files and steps.',
    `- work-desk:writer (${models.writer}): work that needs the best reasoning: proposal or report sections, research design, abstracts, and code whose design is not settled yet (a new module, a tricky algorithm). Give it the materials and the required form.`,
    `- work-desk:reviewer (${models.reviewer}): review an important draft or change before it reaches the user; returns ranked issues. Its model differs from the writer's on purpose, so it gives a second view; its output is short, so it costs little. Use it whenever quality is worth more than its price: any code change beyond a few lines, a design or approach choice, a draft others will read, a bug whose cause is still unclear (ask it for an independent diagnosis), and your own plan before a large change. It reads only what you point it at and answers briefly, so one review usually costs less than one wrong turn. Skip it only for throwaway or trivial output.`,
    `- Built-in agents follow the same split unless you pass \`model\`: Explore, web-fetch and claude-code-guide run on Haiku, general-purpose on Sonnet, Plan on ${models.writer}. Prefer the work-desk roles; pass \`model\` only when a task truly needs more. A fork always runs on your own model, so fork only when the task needs this conversation.`,
    '- GPT, another vendor\'s model, if `~/.claude/tools/llm-bridge/ask.py` exists (use it where it pays off): `python ~/.claude/tools/llm-bridge/ask.py --to gpt "..."` (OpenAI Codex on the user\'s ChatGPT login, read-only, no API cost per call, a few seconds). Good uses: bulk fill-in of many similar rows or items (cheaper than Claude tokens; spot-check the result), a cross-vendor second review of an important draft, design or diagnosis alongside work-desk:reviewer, and independent code pieces. `--thread NAME` keeps a conversation across calls; `--note` records your own turn in it so GPT can answer your view; `--file` attaches files; `--show` prints the thread. Its answers are another model\'s output: verify before you use them. What you send goes to OpenAI: ask the user once before sending unpublished research material (manuscripts, data, proposals); code and public material may go without asking. Do not call Gemini through this script unless the user asks.',
    'Typical chain: scout gathers -> writer drafts (short text you may write yourself) -> worker applies or formats -> reviewer checks -> you fix and report.',
    'Spread the load instead of queueing everything on one agent: split a job into independent pieces and send them in ONE message so they run at the same time (several scouts on different folders or sources; the writer drafting section 2 while a worker formats section 1; the reviewer checking a finished part while the rest is still being written). One big brief to a single agent is slower and a failure costs more.',
    'A role is a default, not a fence: when the matching agent is already busy and an idle one can do the piece, give it there (a worker may also read and gather facts it needs; a scout may sort or count what it found). Do not push cheap bulk work onto the writer or reviewer model only to keep it busy, and do not split what one short call settles.',
    'Do not delegate what one or two tool calls settle, nor a quick answer to a question. Keep your own context small: read only what you need, do not re-read what is already in context, trim command output.',
    ...(progress
      ? ['For a long loop (training, batch processing, rendering), show progress — in Python wrap it with tqdm if installed, otherwise print `[n/total]` lines with flush — and run it in the background (run_in_background), so the work-desk pane can show a progress bar.']
      : []),
    'Pass results on directly: give the next agent the previous agent\'s findings or file path in its brief, so it does not gather them again. A report may end with a "[work-desk hand-off]" line: it is the suggested next step of the chain; follow it when it fits.',
  ].join('\n')
}

// 에이전트 보고 끝에 붙는 다음 단계 (지휘 모델만 읽음)
function handoffTip(role: string, status: string): string | null {
  if (status !== 'completed') return '[work-desk hand-off] The agent did not finish: retry once with a narrower brief, or do the step yourself.'
  if (role === 'writer')
    return "[work-desk hand-off] Next: unless the text is short or throwaway, give this draft (its file path and the user's rules) to work-desk:reviewer before showing it to the user; then apply the fixes yourself or through work-desk:worker."
  if (role === 'reviewer')
    return '[work-desk hand-off] Next: apply the fixes that hold up (bulk or mechanical ones through work-desk:worker), then tell the user what changed.'
  if (role === 'worker')
    return '[work-desk hand-off] Next: check the result before reporting: a quick look at the changed files, and work-desk:reviewer for any change beyond a few lines.'
  if (role === 'scout')
    return "[work-desk hand-off] Next: pass these facts straight to the agent that needs them. If one is a durable fact the user's other sessions could use (deadline, path, decision, checked number), post it with share_note."
  return null
}

// ── 세션 간 정보 공유 원칙 ───────────────────────────────────────────
const shareText = (): string =>
  [
    '# Shared knowledge across sessions (work-desk mod)',
    "Principle: the user should not have to give you again what another of their sessions already has; re-entering it wastes their time and tokens.",
    '- Before asking the user for background, facts, decisions or file locations, check in this order: notes from the shared board that arrive beside the prompt; the other sessions (list_sessions, search_session_transcripts, list_events: hand the reading to work-desk:scout so your context stays small); the project memory. Ask the user only for what none of these has.',
    `- When something durable is settled here (a decision, a term, a deadline, a file path, a checked number), post it at once with the share_note tool: ${L.shareLine}, with the project or document it belongs to. Do this without being asked. Do not post progress, guesses or anything sensitive.`,
    '- Mention what you took from another session in one short clause, so the user knows where it came from.',
    "- Work that belongs to another of the user's sessions (another project or document) is not redone here: hand it over with share_note, `to` set to that session's folder name; the board delivers it to that session as a REQUEST. Tell the user in one line where it went.",
    '- A REQUEST from another session arriving beside the prompt is work handed to this session: say in one line what arrived and from where, and take it up when it fits the current work or the user agrees.',
    '- The role agents can read the board (read_board) and post to it; still put the board facts they need into their brief.',
  ].join('\n')

// ── 도우미 ──────────────────────────────────────────────────────────────
const baseName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

const bar = (percent: number, width = 10): string => {
  const filled = Math.max(0, Math.min(width, Math.round((percent / 100) * width)))
  return '■'.repeat(filled) + '□'.repeat(width - filled)
}

const limitName = (kind: string): string => L.limit[kind] ?? kind

async function usageOf($: EngineInterface): Promise<SessionUsage | null> {
  try {
    return await $.session.usage()
  } catch {
    return null
  }
}

async function summaryLines($: EngineInterface, life: Lifetime | null): Promise<string[]> {
  const s = await read($, stats)
  const usage = await usageOf($)
  const cwd = await $.session.cwd()
  const now = await $.clock.now()
  const lines: string[] = [L.folder(baseName(cwd))]
  if (usage) {
    lines.push(L.elapsed(duration(now - usage.startedAt)))
    const pct = usage.context.percent
    if (pct !== undefined) lines.push(`${L.context}: ${bar(pct)} ${pct}%`)
    for (const r of usage.rateLimits) {
      lines.push(`${limitName(r.kind)}: ${bar(r.percentUsed)} ${r.percentUsed}%`)
    }
  }
  lines.push(L.turnsTools(s.turns, s.tools))
  if (s.lastTurn) lines.push(L.lastTurnLine(duration(s.lastTurn.seconds * 1000), s.lastTurn.tools))
  const roles = ROLES.map(r => `${r.label} ${s.byRole[r.name] ?? 0}`).join(' · ')
  lines.push(`${L.delegated}: ${roles} · ${L.duty.other} ${s.byRole.other ?? 0}`)
  const sv = await read($, savings)
  lines.push(L.savedLine(usd(savedUsd(sv)), mainLabel(sv), kTokens(sv.off), kTokens(sv.report), sv.runs))
  if (life) lines.push(L.lifeLine(usd(life.saved), kTokens(life.off), life.runs, sinceText(life)))
  return lines
}

// 누적 기록을 시작한 날 (YYYY-MM-DD)
const sinceText = (life: Lifetime): string => `${new Date(life.since).getFullYear()}-${stamp(life.since).slice(0, 5)}`

async function openPane($: EngineInterface) {
  return $.ui.open({ id: PANE, title: L.paneTitle })
}

async function warnOnce($: EngineInterface, show: boolean, key: string, text: string) {
  const s = await read($, stats)
  if (s.warned.includes(key)) return
  await update($, stats, cur => ({ ...cur, warned: [...cur.warned, key] }))
  if (show) $.ui.toast(text, { timeoutMs: 8000 })
}

async function runDesk($: EngineInterface) {
  await openPane($)
  const lines = await summaryLines($, await readLifetime($))
  return {
    text: [L.deskHead, ...lines.map(l => `  ${l}`)].join('\n'),
    isTextDisplayOnly: true as const,
  }
}

async function shareCommand($: EngineInterface, args: string) {
  if (args.trim() === '') {
    await openPane($)
    return { text: L.memoOpened, isTextDisplayOnly: true as const }
  }
  const note = await postNote($, args)
  const head = note.to ? L.sentTo(note.to) : L.posted
  return { text: `${head}: ${note.text}`, isTextDisplayOnly: true as const }
}

async function shareTool($: EngineInterface, text: string, to: string) {
  if (text.trim() === '') return { result: 'empty note: nothing posted', isError: true as const }
  const note = await postNote($, text, to || undefined)
  return { result: note.to ? `posted to the shared board as a request for the session in "${note.to}": ${note.text}` : `posted to the shared board: ${note.text}` }
}

async function readBoardTool($: EngineInterface, query: string) {
  return { result: await boardText($, query) }
}

async function memoFromPane($: EngineInterface, value: string) {
  if (value.trim() === '') return
  const note = await postNote($, value)
  $.ui.toast(note.to ? L.sentTo(note.to) : L.posted, { timeoutMs: 3000 })
}

// 패널 대시보드에 넣을 값
async function dashData($: EngineInterface, life: Lifetime | null): Promise<DashData> {
  const s = await read($, stats)
  const usage = await usageOf($)
  const now = await $.clock.now()
  const gauges: DashData['gauges'] = []
  if (usage) {
    if (usage.context.percent !== undefined) gauges.push({ label: L.context, pct: usage.context.percent })
    for (const r of usage.rateLimits) gauges.push({ label: limitName(r.kind), pct: r.percentUsed })
  }
  const sv = await read($, savings)
  return {
    // $0이어도 늘 보임
    saved: {
      usd: savedUsd(sv),
      off: sv.off,
      report: sv.report,
      runs: sv.runs,
      main: mainLabel(sv),
      life: life ? { usd: life.saved, off: life.off, runs: life.runs, since: sinceText(life) } : null,
    },
    elapsedMs: usage ? now - usage.startedAt : null,
    gauges,
    turns: s.turns,
    tools: s.tools,
    lastTurn: s.lastTurn,
    roles: [
      ...ROLES.map(r => ({ label: r.label, color: roleColor(r.name), count: s.byRole[r.name] ?? 0 })),
      { label: L.duty.other ?? 'other', color: roleColor('other'), count: s.byRole.other ?? 0 },
    ],
    models: Object.entries(s.byModel)
      .sort((a, b) => b[1].output - a[1].output)
      .map(([name, m]) => ({ name, ...m })),
  }
}

// 사무실 장면: 직원 위치를 지금 상태에 맞춤
async function syncNow($: EngineInterface): Promise<void> {
  await syncOffice($, await flowView($))
}

// ── 등록 ────────────────────────────────────────────────────────────────
export const register: Register = (on, options) => {
  // 언어: auto면 시스템 로캘(ko·ja·zh, 그 밖은 영어). 화면 글·Claude에게 보내는 글이 모두 이 표를 씀
  const lang = resolveLang(options.language)
  setLang(lang)
  const look = looks(lang === 'ko' ? theme : makeColors({ label: L.themeLabel, ...THEME_DEF }).theme)
  const useTheme = options.theme !== false
  const useBand = options.band !== false
  const useToasts = options.toasts !== false
  const useSplit = options.split !== false
  const useBoard = options.board !== false
  const useBoardContext = options.boardContext !== false
  const useFlowPane = options.flowPane !== false
  const useRoute = options.routeBuiltins !== false
  const useDedupe = options.dedupe !== false
  const useProgress = options.progress !== false
  const pick = (v: unknown, fallback: string): string => (typeof v === 'string' && v !== '' ? v : fallback)
  const models: Models = {
    writer: pick(options.writerModel, 'opus'),
    reviewer: pick(options.reviewerModel, 'claude-fable-5-2'),
  }
  // 사무실 자리마다 기본으로 쓰는 모델 (아직 일한 적 없는 자리에 표시)
  const deskModels: DeskModels = {
    reviewer: modelName(models.reviewer),
    writer: modelName(models.writer),
    worker: 'Sonnet',
    scout: 'Haiku',
  }

  let turnTools = 0

  on('session.start', async ($, e, next) => {
    if (useDedupe) {
      try {
        await setInteractive($, e)
      } catch {
        // 정하지 못하면 거절 없이 알림만 씀 (기본값 false)
      }
    }
    await $.command.register({
      name: 'desk',
      description: L.cmdDesk,
    })
    try {
      await $.command.register({ name: '현황', description: L.cmdDeskKo })
    } catch {
      // 한글 명령 이름을 받지 않는 빌드에서는 /desk만 씀
    }

    if (useBoard) {
      await $.command.register({
        name: 'memo',
        description: L.cmdMemo,
        argumentHint: L.memoHint,
      })
      await $.tool.register({
        name: 'share_note',
        description: L.shareDesc,
        inputSchema: {
          type: 'object',
          properties: {
            text: { type: 'string', description: L.noteField },
            to: {
              type: 'string',
              description: "Optional: the folder name of the session this is meant for (hands work to that session as a request). Leave out for a fact every session may use.",
            },
          },
          required: ['text'],
        },
      })
      await $.tool.register({
        name: 'read_board',
        description:
          "Read the shared board: recent notes and requests that the user's Claude sessions posted (decisions, terms, deadlines, file locations, handed-over work). Optional query filters by text or folder name.",
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string', description: 'Optional words to filter the notes by' } },
        },
      })
      await initBoard($)
      $.clock.every(30000, () => void checkBoard($, useToasts))
    }

    if (useSplit) {
      for (const role of ROLES) {
        try {
          await $.agent.register(agentSpec(role, models, true))
        } catch {
          try {
            // 세션 기록 도구를 받지 않는 환경에서는 기본 도구만으로 등록
            await $.agent.register(agentSpec(role, models, false))
          } catch {
            // 등록을 거부하는 빌드·설정에서는 지침만 씀
          }
        }
      }
    }

    $.clock.every(2000, () => void syncNow($)
      .then(async () => tickFlow($, await officeWalking($, await $.clock.now())))
      .catch(() => undefined))
    if (useProgress) $.clock.every(3000, () => void pollJobs($).catch(() => undefined))

    if (useTheme) {
      try {
        await $.theme.set(look.styled)
      } catch {
        await $.theme.set(look.plain)
      }
    }

    return next(e)
  })

  on('command.run', { command: 'desk' }, async $ => runDesk($))
  on('command.run', { command: 'memo' }, async ($, e) => shareCommand($, e.args))
  on('tool.run', { tool: 'mcp__work-desk__share_note' }, async ($, e) => {
    const input = e as { text?: unknown; to?: unknown }
    return shareTool($, String(input.text ?? ''), typeof input.to === 'string' ? input.to : '')
  })
  on('tool.run', { tool: 'mcp__work-desk__read_board' }, async ($, e) => readBoardTool($, String((e as { query?: unknown }).query ?? '')))

  // 에이전트 보고 끝에 다음 단계를 붙여 작성 → 검토 → 반영이 이어지게 함
  on('agent.report', async ($, e, next) => {
    const r = await next(e)
    if (!useSplit || r.consumed !== undefined || e.parentAgentId !== undefined) return r
    const tip = handoffTip(roleOf(e.subagentType), e.status)
    return tip ? { ...r, text: `${r.text}\n\n${tip}` } : r
  })
  on('command.run', { command: '현황' }, async $ => runDesk($))

  // 시스템 프롬프트에 작업 분리 지침 추가 (Agent 도구가 있는 주 세션에만)
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    if (!e.tools.includes('Agent')) return composed
    const added = [
      ...(useSplit ? [{ id: 'work-desk:split', text: splitText(models, useProgress), scope: 'session' as const }] : []),
      ...(useBoard ? [{ id: 'work-desk:share', text: shareText(), scope: 'session' as const }] : []),
    ]
    return { sections: [...composed.sections, ...added] }
  })

  on('prompt.submit', async ($, e, next) => {
    turnTools = 0
    // 백그라운드 작업이 끝났다는 알림이면 그 작업을 진행 표시에서 뺌
    if (useProgress && e.origin?.kind === 'task-notification') await dropNotified($, e.text).catch(() => undefined)
    if (!useBoard || !useBoardContext || e.command || e.isMeta) return next(e)
    const block = await contextBlock($)
    return block ? next({ ...e, context: [...(e.context ?? []), block] }) : next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const model = useSplit && useRoute ? builtinModel(e, models.writer) : null
    const spawned = await next(model ? { ...e, model } : e)
    if (spawned.agentId !== undefined) {
      await onSpawn($, {
        agentId: spawned.agentId,
        parentAgentId: e.parentAgentId,
        subagentType: e.subagentType,
        description: e.description,
        model: spawned.model,
      })
      await syncNow($)
      if (useFlowPane) await openOnce($, () => openPane($))
    }
    return spawned
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) await onMainTurnStart($)
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    await onToolCall($, e.agentId, actionOf(e as unknown as { tool: unknown } & Record<string, unknown>))
    if (e.agentId !== undefined) await syncNow($)
    if (e.agentId === undefined) turnTools += 1
    const tool = String(e.tool)
    let file: string | null = null
    let role: string | null = null

    if (e.tool === 'Write' || e.tool === 'Edit') file = e.file_path
    if (e.tool === 'NotebookEdit') file = e.notebook_path
    if (e.tool === 'Agent') role = roleOf(String(e.subagent_type ?? ''))

    await update($, stats, cur => ({
      ...cur,
      tools: cur.tools + 1,
      byTool: { ...cur.byTool, [tool]: (cur.byTool[tool] ?? 0) + 1 },
      byRole: role ? { ...cur.byRole, [role]: (cur.byRole[role] ?? 0) + 1 } : cur.byRole,
      files: file ? [file, ...cur.files.filter(f => f !== file)].slice(0, 8) : cur.files,
    }))

    // 세션 간 중복 작업 알림: 다른 세션(또는 다시 시작한 같은 세션)이 이미 변환한 문서·이미 조회한 웹 주소를 알려 결과를 다시 쓰게 함
    // (tool.call 훅은 매처 없이 두 번 등록할 수 없어 여기서 이어 부름)
    const r = await (useDedupe ? dedupeCall($, e as unknown as DedupeInput, () => next(e)) : next(e))
    // 백그라운드로 돌린 명령이면 출력 파일을 기억해 진행을 읽음
    if (useProgress && (tool === 'Bash' || tool === 'PowerShell')) await trackJob($, e as unknown as { command?: unknown; description?: unknown }, r).catch(() => undefined)
    return r
  })

  on('turn.complete', async ($, e, next) => {
    await onTurnEnd($, e.agentId, {
      failed: e.reason === 'error' || e.reason === 'refusal' || e.isAborted,
      model: e.usage?.model,
      outTokens: e.usage?.output_tokens ?? 0,
    })
    await syncNow($)
    const u = e.usage
    if (u) {
      const name = modelLabel(u.model)
      const input = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
      await update($, stats, cur => {
        const was = cur.byModel[name] ?? { runs: 0, input: 0, output: 0 }
        return {
          ...cur,
          byModel: { ...cur.byModel, [name]: { runs: was.runs + 1, input: was.input + input, output: was.output + u.output_tokens } },
        }
      })
      // 에이전트 턴은 이 세션에 더할 몫을 모든 세션 누적($.store)에도 더함. 누적을 먼저 써서 다시 그릴 때 두 값이 맞게 보임
      if (e.agentId !== undefined) {
        const was = await read($, savings)
        await addLifetime($, addAgentTurn({ ...NO_SAVINGS, mainModel: was.mainModel }, u, e.answer ?? ''), await $.clock.now())
      }
      // 주 대화 턴이면 주 모델을 기억, 에이전트 턴이면 절약량에 더함
      // lasts: 대화 기록에 함께 저장해, 세션을 다시 시작해도(새 프로세스·이어 열기) 누적값이 0으로 돌아가지 않게 함
      await update($, savings, cur => (e.agentId === undefined ? { ...cur, mainModel: u.model } : addAgentTurn(cur, u, e.answer ?? '')), { lasts: 'transcript' })
    }
    if (e.agentId !== undefined) return next(e)
    if (useBoard) await checkBoard($, useToasts)

    const seconds = Math.round(e.durationMs / 1000)
    const tools = turnTools
    await update($, stats, cur => ({ ...cur, turns: cur.turns + 1, lastTurn: { seconds, tools } }))

    if (useToasts && !e.isAborted && seconds >= 90) {
      $.ui.toast(L.toastDone(duration(e.durationMs), tools), { timeoutMs: 6000 })
    }

    const usage = await usageOf($)
    if (usage) {
      const pct = usage.context.percent ?? 0
      if (pct >= 85) await warnOnce($, useToasts, 'ctx85', L.ctx85(pct))
      else if (pct >= 70) await warnOnce($, useToasts, 'ctx70', L.ctx70(pct))
      for (const r of usage.rateLimits) {
        if (r.percentUsed >= 80) {
          await warnOnce($, useToasts, `limit-${r.kind}`, L.limitUsed(limitName(r.kind), r.percentUsed))
        }
      }
    }

    return next(e)
  })

  // ── 프롬프트 위 안내 줄 ──────────────────────────────────────────────
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!useBand || e.props.hasSurvey || (await read($, isBandHidden))) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    const s = await read($, stats)
    const usage = await usageOf($)
    const cwd = await $.session.cwd()
    const parts: string[] = [`📁 ${baseName(cwd)}`]
    const pct = usage?.context.percent
    if (pct !== undefined) parts.push(`${L.context} ${pct}%`)
    const five = usage?.rateLimits.find(r => r.kind === 'five_hour')
    if (five) parts.push(`${limitName('five_hour')} ${five.percentUsed}%`)
    const busy = busyDesks(await flowView($))
    if (busy) parts.push(busy)
    else if (s.lastTurn) parts.push(L.bandLast(duration(s.lastTurn.seconds * 1000), s.lastTurn.tools))
    // 가장 최근 백그라운드 작업의 진행
    const job = useProgress ? (await runningJobs($))[0] : undefined
    if (job) {
      const left = clockText(job.p.left)
      parts.push(`⏳ ${job.p.percent}% · ${left ? L.left(left) : `${job.p.n}/${job.p.total}`}`)
    }
    const sv = await read($, savings)
    // 누적 기록이 생긴 뒤에는 모든 세션 누적을 앞에, 이 세션 값을 괄호에
    const life = await readLifetime($)
    parts.push(
      life
        ? L.bandLife(usd(life.saved), usd(savedUsd(sv)), kTokens(life.off), life.runs)
        : L.bandSaved(usd(savedUsd(sv)), kTokens(sv.off), sv.runs),
    )

    return (
      <Box flexDirection="row" gap={1}>
        <Text dimColor>{parts.join('  ·  ')}</Text>
        <Button key="open" label={L.openPane} onPress={() => void openPane($)} />
        <Button key="hide" label={L.hide} onPress={() => update($, isBandHidden, () => true)} />
      </Box>
    )
  })

  // ── 옆 패널: 작업 현황 ──────────────────────────────────────────────
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Input, Text } = $.ui.resolve(e)
    const s = await read($, stats)
    const life = await readLifetime($)
    const lines = await summaryLines($, life)

    if (e.props.placement === 'widget') {
      return <Text>{lines.find(l => l.startsWith(L.context)) ?? lines[0]}</Text>
    }

    const isHidden = await read($, isBandHidden)
    const notes = useBoard ? await paneNotes($, 8) : []
    const folder = baseName(await $.session.cwd())
    const view = await flowView($)
    const d = await dashData($, life)
    const Svg = ($.ui.resolve(e) as unknown as { Svg?: (props: { source: string; alt: string; width?: number }) => JSX.Element }).Svg
    const canDraw = Svg !== undefined && (e.surface === 'desktop' || e.surface === 'mobile')
    const drawWidth = Math.max(320, Math.min(720, e.props.bodyColumns * 8))
    const scene = canDraw ? sceneSvgFit(view, await officeView($), drawWidth, deskModels) : null
    const running = useProgress ? await runningJobs($) : []
    const Progress = ($.ui.resolve(e) as unknown as { Progress?: (props: { label: string; value?: number; max?: number; valueText?: string }) => JSX.Element }).Progress

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Box flexDirection="row" gap={1}>
            <Text bold>{L.officeHead}</Text>
            {view.nodes.some(n => n.status === 'done' || n.status === 'failed') && (
              <Button key="clear-flow" label={L.clearFlow} onPress={() => clearFlow($)} />
            )}
          </Box>
          {canDraw && Svg ? (
            <Svg source={scene ?? officeSvg(view, drawWidth, deskModels)} alt={scene ? sceneAlt(view) : officeLines(view, deskModels).join(' / ')} width={drawWidth} />
          ) : (
            officeLines(view, deskModels).map(l => <Text wrap="truncate-end">{l}</Text>)
          )}
        </Box>

        {running.length > 0 && (
          <Box flexDirection="column">
            <Text bold>{L.jobsHead}</Text>
            {running.map(j => {
              const left = clockText(j.p.left)
              const label = j.p.desc ? `${j.label} · ${j.p.desc}` : j.label
              const figures = [`${j.p.percent}%`, `${j.p.n}/${j.p.total}`, ...(left ? [L.left(left)] : [])].join(' · ')
              return Progress ? (
                <Progress key={`job-${j.id}`} label={label} value={j.p.percent} max={100} valueText={figures} />
              ) : (
                <Text key={`job-${j.id}`} wrap="truncate-end">{`${label}  ${bar(j.p.percent)} ${figures}`}</Text>
              )
            })}
          </Box>
        )}

        <Box flexDirection="column">
          <Box flexDirection="row" gap={1}>
            <Text bold>{L.sessionHead}</Text>
            <Text dimColor>{`📁 ${folder} · ${L.estimate}`}</Text>
          </Box>
          {canDraw && Svg ? (
            <Svg source={statusSvg(d, drawWidth)} alt={dashAlt(d)} width={drawWidth} />
          ) : (
            lines.map(l => <Text>{l}</Text>)
          )}
        </Box>

        {useBoard && (
          <Box flexDirection="column" gap={1}>
            <Box flexDirection="row" justifyContent="space-between" gap={1}>
              <Text bold>{L.boardHead}</Text>
              {notes.length > 0 && <Button key="clear-board" label={L.clearAll} onPress={() => clearNotes($)} />}
            </Box>
            <Input
              key="memo-input"
              placeholder={L.memoPlaceholder}
              submitLabel={L.submit}
              value=""
              onSubmit={v => void memoFromPane($, v)}
            />
            {notes.length === 0 && <Text dimColor>{L.boardEmpty}</Text>}
            {notes.map(n => {
              const forMe = isForMe(n, folder)
              const head = `${forMe ? L.requestTag : n.to ? '➜ ' : ''}${n.from}${n.to ? ` → ${n.to}` : ''} · ${stamp(n.at)}`
              return (
                <Box
                  key={`note-${n.id}`}
                  flexDirection="column"
                  borderStyle="round"
                  borderColor={forMe ? '#b23a30' : n.to ? '#a8701a' : '#9a968f'}
                  paddingX={1}
                >
                  <Box flexDirection="row" justifyContent="space-between" gap={1}>
                    <Text dimColor size="footnote" wrap="truncate-end">
                      {head}
                    </Text>
                    <Button key={`del-${n.id}`} label={L.remove} onPress={() => removeNote($, n.id)} />
                  </Box>
                  <Text wrap="wrap">{n.text}</Text>
                </Box>
              )
            })}
          </Box>
        )}

        {canDraw && Svg ? (
          <Box flexDirection="column">
            <Text bold>{L.activity}</Text>
            <Svg source={activitySvg(d, drawWidth)} alt={L.modelsAlt(d.models.length)} width={drawWidth} />
          </Box>
        ) : (
          <Box flexDirection="column">
            <Text bold>{L.modelsHead}</Text>
            {d.models.length === 0 && <Text dimColor>{L.none}</Text>}
            {d.models.map(m => (
              <Text>{L.modelLine(m.name, m.runs, kTokens(m.input), kTokens(m.output))}</Text>
            ))}
          </Box>
        )}

        {isHidden && useBand && (
          <Button key="show-band" label={L.showBand} onPress={() => update($, isBandHidden, () => false)} />
        )}
      </Box>
    )
  })
}
