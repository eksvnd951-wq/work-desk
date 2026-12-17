export type BoardNote = { id: string; at: number; session: string; from: string; text: string; to?: string }

export type FlowNode = {
  id: string
  parent: string
  role: string
  type: string
  model: string
  desc: string
  // 이 일을 맡기기 직전에 결과를 넘긴 에이전트 (작성 → 검토 같은 인계)
  after?: string
  status: 'running' | 'done' | 'failed' | 'idle'
  startedAt: number
  endedAt: number
  tools: number
  action: string
  outTokens: number
}

export type DeskModelUse = { runs: number; input: number; output: number }

export type DeskTurn = { seconds: number; tools: number }

export type DeskStats = {
  turns: number
  tools: number
  byTool: Record<string, number>
  byRole: Record<string, number>
  byModel: Record<string, DeskModelUse>
  files: string[]
  lastTurn: DeskTurn | null
  warned: string[]
}

// 백그라운드 작업 출력 끝부분에서 읽은 진행 (tqdm·epoch 줄)
export type JobProgress = {
  percent: number
  n: string
  total: string
  elapsed?: string
  left?: string
  rate?: string
  desc?: string
}

// 이 세션이 백그라운드로 돌린 명령: 출력 파일, 마지막으로 바뀐 것을 본 시각, 읽은 진행
export type BgJob = {
  id: string
  path: string
  label: string
  startedAt: number
  p: JobProgress | null
  hidden?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'work-desk': {
      stats: Shaped<DeskStats>
      isBandHidden: boolean
      boardSeen: number
      boardDelivered: number
      boardRev: number
      flow: Shaped<FlowNode[]>
      flowTick: number
      paneOpened: boolean
      // 사무실 장면: 직원마다 지금 가는 자리, 출발한 자리, 출발 시각
      officeMoves: Shaped<Record<string, { st: string; spot: [number, number]; from: [number, number]; fromSt: string; at: number }>>
      // 인턴 자리 배정: 일 id → 자리 번호 (0~3)
      internSeats: Shaped<Record<string, number>>
      // 절약량 추정: 에이전트 턴 수, 대신 읽은 토큰, 보고 토큰, 실제·주 모델 환산 비용, 주 모델 id
      savings: Shaped<{ runs: number; off: number; report: number; actual: number; asMain: number; mainModel: string }>
      // 세션 간 중복 작업 알림: 사람이 보고 있는 세션인지, 거절 뒤 다시 하기로 한 원본(세션|원본 → 시각)
      dedupeInteractive: boolean
      dedupeEscapes: Record<string, { deniedAt?: number; passedAt?: number }>
      // 긴 백그라운드 작업 진행 (최근 5개)
      jobs: Shaped<BgJob[]>
    }
  }
}
