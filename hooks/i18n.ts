// ── 화면 글과 Claude에게 보내는 글의 언어별 표 ───────────────────────────
// 설정 language: auto(기본) | ko | en | ja | zh. auto는 시스템 로캘(ko·ja·zh로 시작하면 그 언어, 아니면 영어).
// register()가 한 번 setLang을 부르고, 다른 모듈은 L에서 읽음 (L은 같은 객체를 고쳐 쓰므로 import한 곳에서도 바뀜).

export type Lang = 'ko' | 'en' | 'ja' | 'zh'

export function resolveLang(v: unknown): Lang {
  if (v === 'ko' || v === 'en' || v === 'ja' || v === 'zh') return v
  let loc = ''
  try {
    loc = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase()
  } catch {
    // 로캘을 못 읽으면 영어
  }
  for (const l of ['ko', 'ja', 'zh'] as const) if (loc.startsWith(l)) return l
  return 'en'
}

const ko = {
  themeLabel: '작업 데스크',
  paneTitle: '작업 현황',
  unit: { h: '시간', m: '분', s: '초' },
  title: { boss: '부장', reviewer: '팀장', writer: '과장', worker: '대리', scout: '사원', intern: '인턴' },
  duty: { main: '지휘', scout: '탐색', worker: '실무', writer: '작성', reviewer: '검토', other: '기타', intern: '지원' } as Record<string, string>,
  limit: { five_hour: '5시간 한도', seven_day: '7일 한도', spend_limit: '지출 한도' } as Record<string, string>,
  context: '컨텍스트',

  // 세션 요약 (/desk, 터미널 패널)
  folder: (f: string) => `폴더: ${f}`,
  elapsed: (t: string) => `경과 시간: ${t}`,
  turnsTools: (t: number, n: number) => `턴 ${t}회 · 도구 호출 ${n}회`,
  lastTurnLine: (d: string, n: number) => `지난 턴: ${d} · 도구 ${n}회`,
  delegated: '역할 위임',
  savedLine: (usd: string, main: string, off: string, report: string, runs: number) =>
    `절약(추정): ${usd} (${main} 단가 기준) · 대신 읽음 ${off} 토큰 · 보고로 받음 약 ${report} · 에이전트 ${runs}회`,
  deskHead: '작업 현황 (사용량은 추정치)',
  memoOpened: '작업 현황 패널의 공유 메모판을 열었음. 올리려면 /memo 내용',
  sentTo: (to: string) => `${to} 세션에 요청 보냄`,
  posted: '메모판에 올림',

  // 명령·도구 설명
  cmdDesk: '작업 현황 패널을 열고 현재 세션 요약을 보여 줌 (/현황)',
  cmdDeskKo: '작업 현황 패널 열기와 세션 요약',
  cmdMemo: '세션 공유 메모판에 메모 올리기 (내용 없이 입력하면 메모판 열기)',
  memoHint: '[@폴더] [메모 내용]',
  shareDesc:
    "Post a short note to the shared board that all of the user's Claude sessions read (decisions, terms, deadlines, file locations). Use when the user asks to share something with other sessions, or to put it on the board (메모판).",
  noteField: 'The note, in Korean, at most 500 characters',

  // 역할 에이전트 지침 (Claude가 읽음)
  reportStyle: 'plain Korean 개조식',
  oneLine: 'one Korean line',
  shareLine: 'one specific line in Korean',
  writerRules: 'field-standard terminology, 개조식, numbers with their conditions',
  glossary: 'a project 용어집 if there is one',
  noIssues: '문제 없음',

  // 토스트
  toastDone: (d: string, n: number) => `작업 완료: ${d}, 도구 ${n}회`,
  ctx85: (p: number) => `컨텍스트 ${p}% 사용: /compact 또는 새 세션 권장`,
  ctx70: (p: number) => `컨텍스트 ${p}% 사용: 곧 /compact 고려`,
  limitUsed: (name: string, p: number) => `${name} ${p}% 사용`,

  // 안내 줄
  bandLast: (d: string, n: number) => `지난 턴 ${d} · 도구 ${n}회`,
  bandSaved: (usd: string, off: string, runs: number) => `💰 절약 ${usd} · 대신 읽음 ${off} · 에이전트 ${runs}회`,
  openPane: '현황 패널',
  hide: '숨기기',

  // 패널
  officeHead: '사무실 (실시간)',
  clearFlow: '지난 기록 지우기',
  sessionHead: '세션 현황',
  estimate: '추정치',
  boardHead: '공유 메모판 (모든 세션)',
  clearAll: '모두 지우기',
  memoPlaceholder: '메모 올리기 · @폴더 로 시작하면 그 세션에 요청',
  submit: '올리기',
  boardEmpty: '아직 없음 · 확정된 결정·마감·경로를 올리면 모든 세션이 읽음',
  requestTag: '📨 요청 · ',
  remove: '지우기',
  activity: '활동',
  modelsAlt: (n: number) => `모델 ${n}종 사용`,
  modelsHead: '모델별 사용 (이 세션)',
  none: '아직 없음',
  modelLine: (name: string, runs: number, inp: string, out: string) => `${name}: ${runs}회 · 입력 ${inp} · 출력 ${out}`,
  showBand: '안내 줄 다시 보이기',

  // 메모판
  boardSaveFailed: '메모판 저장 실패 (다른 세션과 동시에 씀)',
  toastMore: (n: number) => ` 외 ${n}건`,
  toastRequest: (from: string) => `요청 도착 (${from} → 이 세션)`,
  toastNote: (from: string) => `메모판 (${from})`,

  // 중복 작업 알림 (Claude가 읽음)
  dupHead: '[work-desk 중복 알림]',
  thisSession: '이 세션',
  sessionOf: (f: string) => `${f} 세션`,
  denyTail: '꼭 다시 해야 하면 같은 호출을 한 번 더 하면 그대로 실행되고, 그 뒤 10분 동안 이 파일은 다시 막지 않음',
  denyConvert: (who: string, at: string, out: string, src: string, tail: string) =>
    `이 파일은 ${who}이 ${at}에 이미 변환함: ${out}. 다시 변환하지 말고 그 파일을 읽으세요. (원본 ${src}와 변환본 모두 그때와 같음. ${tail})`,
  denyRead: (who: string, at: string, out: string, tail: string) =>
    `이 문서는 ${who}이 ${at}에 이미 텍스트로 변환함: ${out}. 원본을 다시 읽지 말고 그 파일을 읽으세요. (원본과 변환본 모두 그때와 같음. ${tail})`,
  docNotice: '아래 문서는 이미 텍스트로 변환된 것이 있음 (원본과 변환본 모두 그때와 같음). 다음부터는 다시 변환하거나 원본을 읽지 말고 그 .md를 읽으세요.',
  search: (q: string) => `검색 "${q}"`,
  webHead: '같은 조회를 다른 세션이 최근 7일 안에 이미 함:',
  webTail:
    '같은 조사를 처음부터 되풀이하지 말고 그 세션의 결론을 먼저 확인하세요: 메모판(read_board), 없으면 work-desk:scout에게 그 폴더 세션의 기록(search_session_transcripts)을 읽게 함. 페이지 내용은 저장하지 않으므로 이번 결과는 그대로 써도 됨.',

  // 작업 흐름·사무실
  mainDesc: '이 세션',
  started: '시작',
  busyCount: (n: number) => ` ${n}건`,
  internsBusy: (n: number, extra: number) => `인턴 ${n}명${extra ? ` (+${extra}건 대기)` : ''}`,
  atWork: (list: string) => `👥 근무 중: ${list}`,
  directing: '지시 중',
  idle: '대기',
  working: '근무 중',
  failed: '실패',
  reported: '보고 완료',
  handoff: (t: string) => `← ${t} 결과 인계`,
  internIdle: (t: string, n: number, duty: string) => `${t} ${n}명(${duty})`,
  internHelps: (t: string) => `${t} 업무 지원`,
  bossDirecting: '업무 지시 중',
  bossWaiting: '다음 지시 대기',
  bossCount: (r: number, d: number) => `근무 중 ${r}명 · 맡긴 일 ${d}건`,
  deskBusyN: (n: number) => `근무 ${n}건`,
  startedJust: '시작함',
  inProgress: (duty: string) => `${duty} 진행 중`,
  stopped: '중단됨',
  took: (t: string) => `걸린 시간 ${t}`,
  handDone: (t: string) => `← ${t} 결과 받아 처리`,
  toolsN: (n: number) => `도구 ${n}회`,
  noTask: '아직 맡은 일 없음',
  footRun: (t: string, n: number) => `${t} 경과 · 처리 ${n}건`,
  footDone: (n: number, out: string) => `처리 ${n}건${out ? ` · 출력 ${out}` : ''}`,

  // 사무실 장면
  rest: { seat: '자리 대기', coffee: '커피 타임', tea: '차 한잔', stretch: '기지개', sofa: '소파에서 쉬는 중' },
  handStart: (t: string) => `← ${t} 결과 받아 시작`,
  thinking: '일 받아 생각 중',
  searching: '자료 찾는 중',
  boardLook: '메모판 보는 중',
  reading: '서류 읽는 중',
  typing: '컴퓨터 작업 중',
  stuck: '막힘',
  reporting: '부장에게 보고 중',
  lastTask: (d: string) => `지난 일: ${d}`,
  helpsPrefix: (t: string) => `${t} 지원 · `,
  bossBusy: (n: number) => `지시 중 · 근무 ${n}명`,
  bossSelf: (a: string) => `직접 처리: ${a}`,
  bossThinking: '생각 중',
  bossCoffee: '커피 마시며 대기',
  internExtra: (n: number) => ` · 외 ${n}건은 인턴 지원`,
  internRow: (n: number, extra: number, list: string) => `근무 ${n}명${extra ? ` · 외 ${extra}건 대기` : ''} — ${list}`,
  internHelpTag: (t: string) => `(${t} 지원)`,
  allIdle: '모두 자리 대기',
  // 근무표 오른쪽 칸이 시작하는 x (지도 칸). 왼쪽 칸 글이 긴 언어는 넓힘
  rosterX: 96,

  // 대시보드 그림
  tileElapsed: '경과 시간',
  tileTurns: '턴',
  tileTools: '도구 호출',
  tileLast: '지난 턴',
  times: (n: number) => `${n}회`,
  runs: (n: number) => `${n}회`,
  savedHead: (m: string) => `절약 (추정, ${m} 단가 기준)`,
  readFor: (k: string) => `대신 읽음 ${k} 토큰`,
  reportBack: (r: string, n: number) => `보고로 받음 약 ${r} · 에이전트 ${n}회`,
  rolesHead: '역할별 위임',
  modelsHeadDash: '모델별 사용 (이 세션, 추정치)',
  input: (k: string) => `입력 ${k}`,
  output: (k: string) => `출력 ${k}`,
  savedAlt: (usd: string, off: string) => `절약 추정 $${usd}, 대신 읽음 ${off} 토큰`,
  altTurns: (t: number, n: number) => `턴 ${t}회, 도구 호출 ${n}회`,

  // 누적 절약 (모든 세션)
  bandLife: (life: string, sess: string, off: string, runs: number) => `💰 누적 절약 ${life} (이 세션 ${sess}) · 대신 읽음 ${off} · 에이전트 ${runs}회`,
  lifeLine: (usd: string, off: string, runs: number, since: string) =>
    `누적 절약(추정, 모든 세션): ${usd} · 대신 읽음 ${off} 토큰 · 에이전트 ${runs}회 (${since}부터)`,
  lifeHead: (since: string) => `누적 절약 (추정, 모든 세션, ${since}부터)`,
  lifeDetail: (off: string, runs: number) => `대신 읽음 ${off} 토큰 · 에이전트 ${runs}회`,
  sessionPart: (usd: string, off: string, runs: number) => `이 세션 ${usd} · 대신 읽음 ${off} · 에이전트 ${runs}회`,
  lifeAlt: (usd: string) => `누적 절약 추정 ${usd}`,

  // 백그라운드 작업 진행
  jobsHead: '백그라운드 작업 진행',
  left: (t: string) => `${t} 남음`,
}

export type Strings = typeof ko

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

const en: Strings = {
  themeLabel: 'Work desk',
  paneTitle: 'Work desk',
  unit: { h: 'h', m: 'm', s: 's' },
  title: { boss: 'Director', reviewer: 'Lead', writer: 'Manager', worker: 'Associate', scout: 'Staff', intern: 'Intern' },
  duty: { main: 'Orchestrate', scout: 'Scout', worker: 'Execute', writer: 'Write', reviewer: 'Review', other: 'Other', intern: 'Support' },
  limit: { five_hour: '5-hour limit', seven_day: '7-day limit', spend_limit: 'Spend limit' },
  context: 'Context',

  folder: f => `Folder: ${f}`,
  elapsed: t => `Elapsed: ${t}`,
  turnsTools: (t, n) => `Turns ${t} · tool calls ${n}`,
  lastTurnLine: (d, n) => `Last turn: ${d} · ${n} tool calls`,
  delegated: 'Delegated',
  savedLine: (usd, main, off, report, runs) =>
    `Saved (est.): ${usd} (at ${main} prices) · ${off} tokens read for you · reports about ${report} · ${runs} agent runs`,
  deskHead: 'Work desk (usage figures are estimates)',
  memoOpened: 'Opened the shared memo board in the work-desk pane. To post a note: /memo text',
  sentTo: to => `Request sent to the ${to} session`,
  posted: 'Posted to the memo board',

  cmdDesk: 'Open the work-desk pane and show a summary of this session (also /현황)',
  cmdDeskKo: 'Open the work-desk pane and show a session summary',
  cmdMemo: 'Post a note to the memo board shared by all sessions (no text: open the board)',
  memoHint: '[@folder] [note]',
  shareDesc:
    "Post a short note to the shared board that all of the user's Claude sessions read (decisions, terms, deadlines, file locations). Use when the user asks to share something with other sessions, or to put it on the board.",
  noteField: "The note, in the user's language, at most 500 characters",

  reportStyle: "plain concise bullets in the user's language",
  oneLine: "one line in the user's language",
  shareLine: "one specific line in the user's language",
  writerRules: 'field-standard terminology, numbers with their conditions',
  glossary: 'a project glossary if there is one',
  noIssues: 'no issues',

  toastDone: (d, n) => `Done: ${d}, ${n} tool calls`,
  ctx85: p => `Context ${p}% used: /compact or a new session recommended`,
  ctx70: p => `Context ${p}% used: consider /compact soon`,
  limitUsed: (name, p) => `${name} ${p}% used`,

  bandLast: (d, n) => `last turn ${d} · ${n} tool calls`,
  bandSaved: (usd, off, runs) => `💰 saved ${usd} · ${off} read for you · ${runs} agent runs`,
  openPane: 'Pane',
  hide: 'Hide',

  officeHead: 'Office (live)',
  clearFlow: 'Clear history',
  sessionHead: 'Session',
  estimate: 'estimates',
  boardHead: 'Shared memo board (all sessions)',
  clearAll: 'Clear all',
  memoPlaceholder: 'Post a note · start with @folder to send a request to that session',
  submit: 'Post',
  boardEmpty: 'Nothing yet · post settled decisions, deadlines and paths, and every session reads them',
  requestTag: '📨 Request · ',
  remove: 'Delete',
  activity: 'Activity',
  modelsAlt: n => `${n} models used`,
  modelsHead: 'Use by model (this session)',
  none: 'None yet',
  modelLine: (name, runs, inp, out) => `${name}: ${runs} runs · in ${inp} · out ${out}`,
  showBand: 'Show the info line again',

  boardSaveFailed: 'Could not save the memo board (another session wrote at the same time)',
  toastMore: n => ` and ${n} more`,
  toastRequest: from => `Request arrived (${from} → this session)`,
  toastNote: from => `Memo board (${from})`,

  dupHead: '[work-desk duplicate notice]',
  thisSession: 'this session',
  sessionOf: f => `the ${f} session`,
  denyTail: 'If it really must be redone, make the same call once more: it then runs as is, and this file is not blocked again for 10 minutes',
  denyConvert: (who, at, out, src, tail) =>
    `${cap(who)} already converted this file at ${at}: ${out}. Do not convert it again; read that file. (The original ${src} and the converted file are both unchanged since then. ${tail})`,
  denyRead: (who, at, out, tail) =>
    `${cap(who)} already converted this document to text at ${at}: ${out}. Do not read the original again; read that file. (The original and the converted file are both unchanged since then. ${tail})`,
  docNotice:
    'The documents below already have a text conversion (original and converted file unchanged since then). From now on, read that .md instead of converting again or reading the original.',
  search: q => `search "${q}"`,
  webHead: 'Another session already made the same lookup in the last 7 days:',
  webTail:
    "Do not repeat the same research from scratch; first check that session's conclusions: the memo board (read_board), otherwise have work-desk:scout read that folder session's transcripts (search_session_transcripts). Page contents are not stored, so this result may be used as is.",

  mainDesc: 'this session',
  started: 'started',
  busyCount: n => ` ×${n}`,
  internsBusy: (n, extra) => `Interns ${n}${extra ? ` (+${extra} waiting)` : ''}`,
  atWork: list => `👥 At work: ${list}`,
  directing: 'directing',
  idle: 'idle',
  working: 'working',
  failed: 'failed',
  reported: 'reported',
  handoff: t => `← handed over by ${t}`,
  internIdle: (t, n, duty) => `${t} ×${n} (${duty})`,
  internHelps: t => `helping ${t}`,
  bossDirecting: 'assigning work',
  bossWaiting: 'waiting for the next task',
  bossCount: (r, d) => `${r} at work · ${d} jobs handed out`,
  deskBusyN: n => `working ×${n}`,
  startedJust: 'just started',
  inProgress: () => 'in progress',
  stopped: 'stopped',
  took: t => `took ${t}`,
  handDone: t => `← took over from ${t}`,
  toolsN: n => `${n} tool calls`,
  noTask: 'no task yet',
  footRun: (t, n) => `${t} elapsed · ${n} jobs`,
  footDone: (n, out) => `${n} jobs${out ? ` · output ${out}` : ''}`,

  rest: { seat: 'waiting at the desk', coffee: 'coffee break', tea: 'tea break', stretch: 'stretching', sofa: 'resting on the sofa' },
  handStart: t => `← started from ${t}'s result`,
  thinking: 'thinking over the task',
  searching: 'looking things up',
  boardLook: 'checking the memo board',
  reading: 'reading documents',
  typing: 'working at the computer',
  stuck: 'stuck',
  reporting: 'reporting to the Director',
  lastTask: d => `last task: ${d}`,
  helpsPrefix: t => `helping ${t} · `,
  bossBusy: n => `directing · ${n} at work`,
  bossSelf: a => `working directly: ${a}`,
  bossThinking: 'thinking',
  bossCoffee: 'waiting over coffee',
  internExtra: n => ` · ${n} more with interns`,
  internRow: (n, extra, list) => `${n} at work${extra ? ` · ${extra} more waiting` : ''} — ${list}`,
  internHelpTag: t => ` (helping ${t})`,
  allIdle: 'all waiting at their desks',
  rosterX: 132,

  tileElapsed: 'Elapsed',
  tileTurns: 'Turns',
  tileTools: 'Tools',
  tileLast: 'Last turn',
  times: n => `${n}`,
  runs: n => `${n} runs`,
  savedHead: m => `Saved (est., at ${m} prices)`,
  readFor: k => `${k} tokens read for you`,
  reportBack: (r, n) => `reports about ${r} · ${n} agent runs`,
  rolesHead: 'Delegation by role',
  modelsHeadDash: 'Use by model (this session, estimates)',
  input: k => `in ${k}`,
  output: k => `out ${k}`,
  savedAlt: (usd, off) => `estimated savings $${usd}, ${off} tokens read for you`,
  altTurns: (t, n) => `${t} turns, ${n} tool calls`,

  bandLife: (life, sess, off, runs) => `💰 saved ${life} in total (this session ${sess}) · ${off} read for you · ${runs} agent runs`,
  lifeLine: (usd, off, runs, since) => `Saved in total (est., all sessions): ${usd} · ${off} tokens read for you · ${runs} agent runs (since ${since})`,
  lifeHead: since => `Saved in total (est., all sessions, since ${since})`,
  lifeDetail: (off, runs) => `${off} tokens read for you · ${runs} agent runs`,
  sessionPart: (usd, off, runs) => `this session ${usd} · ${off} read · ${runs} runs`,
  lifeAlt: usd => `estimated total savings ${usd}`,

  jobsHead: 'Background jobs',
  left: t => `${t} left`,
}

// 일본어·중국어: 화면 글만 옮김. Claude가 읽는 글(지침·도구 설명·중복 알림)은 영어 표를 그대로 씀
const ja: Strings = {
  ...en,
  themeLabel: '作業デスク',
  paneTitle: '作業状況',
  unit: { h: '時間', m: '分', s: '秒' },
  title: { boss: '部長', reviewer: '次長', writer: '課長', worker: '係長', scout: '社員', intern: 'インターン' },
  duty: { main: '指揮', scout: '調査', worker: '実務', writer: '作成', reviewer: 'レビュー', other: 'その他', intern: '支援' },
  limit: { five_hour: '5時間上限', seven_day: '7日上限', spend_limit: '支出上限' },
  context: 'コンテキスト',

  folder: f => `フォルダ: ${f}`,
  elapsed: t => `経過時間: ${t}`,
  turnsTools: (t, n) => `ターン ${t}回 · ツール呼び出し ${n}回`,
  lastTurnLine: (d, n) => `前回のターン: ${d} · ツール ${n}回`,
  delegated: '役割別の委任',
  savedLine: (usd, main, off, report, runs) =>
    `節約(推定): ${usd} (${main} の単価で換算) · 代わりに読んだ ${off} トークン · 報告で受け取った約 ${report} · エージェント ${runs}回`,
  deskHead: '作業状況 (使用量は推定値)',
  memoOpened: '作業状況パネルの共有メモボードを開きました。投稿するには /memo 内容',
  sentTo: to => `${to} のセッションに依頼を送信`,
  posted: 'メモボードに投稿',

  cmdDesk: '作業状況パネルを開き、このセッションの概要を表示 (/현황 でも可)',
  cmdDeskKo: '作業状況パネルとセッション概要',
  cmdMemo: '全セッション共有のメモボードに投稿 (内容なしで入力するとメモボードを開く)',
  memoHint: '[@フォルダ] [メモ内容]',

  toastDone: (d, n) => `作業完了: ${d}、ツール ${n}回`,
  ctx85: p => `コンテキスト ${p}% 使用: /compact または新しいセッションを推奨`,
  ctx70: p => `コンテキスト ${p}% 使用: そろそろ /compact を検討`,
  limitUsed: (name, p) => `${name} ${p}% 使用`,

  bandLast: (d, n) => `前回のターン ${d} · ツール ${n}回`,
  bandSaved: (usd, off, runs) => `💰 節約 ${usd} · 代わりに読んだ ${off} · エージェント ${runs}回`,
  openPane: '状況パネル',
  hide: '隠す',

  officeHead: 'オフィス (リアルタイム)',
  clearFlow: '過去の記録を消去',
  sessionHead: 'セッション状況',
  estimate: '推定値',
  boardHead: '共有メモボード (全セッション)',
  clearAll: 'すべて消去',
  memoPlaceholder: 'メモを投稿 · @フォルダ で始めるとそのセッションへの依頼',
  submit: '投稿',
  boardEmpty: 'まだありません · 確定した決定・締切・パスを投稿すると全セッションが読みます',
  requestTag: '📨 依頼 · ',
  remove: '削除',
  activity: 'アクティビティ',
  modelsAlt: n => `${n}種類のモデルを使用`,
  modelsHead: 'モデル別の使用量 (このセッション)',
  none: 'まだありません',
  modelLine: (name, runs, inp, out) => `${name}: ${runs}回 · 入力 ${inp} · 出力 ${out}`,
  showBand: '案内行を再表示',

  boardSaveFailed: 'メモボードを保存できません (他のセッションが同時に書き込み)',
  toastMore: n => ` ほか${n}件`,
  toastRequest: from => `依頼が到着 (${from} → このセッション)`,
  toastNote: from => `メモボード (${from})`,

  mainDesc: 'このセッション',
  started: '開始',
  busyCount: n => ` ${n}件`,
  internsBusy: (n, extra) => `インターン ${n}人${extra ? ` (+${extra}件待機)` : ''}`,
  atWork: list => `👥 勤務中: ${list}`,
  directing: '指示中',
  idle: '待機',
  working: '勤務中',
  failed: '失敗',
  reported: '報告完了',
  handoff: t => `← ${t}の結果を引き継ぎ`,
  internIdle: (t, n, duty) => `${t} ${n}人(${duty})`,
  internHelps: t => `${t}の業務を支援`,
  bossDirecting: '業務を指示中',
  bossWaiting: '次の指示を待機',
  bossCount: (r, d) => `勤務中 ${r}人 · 任せた仕事 ${d}件`,
  deskBusyN: n => `勤務 ${n}件`,
  startedJust: '開始',
  inProgress: duty => `${duty} 進行中`,
  stopped: '中断',
  took: t => `所要時間 ${t}`,
  handDone: t => `← ${t}の結果を受けて処理`,
  toolsN: n => `ツール ${n}回`,
  noTask: 'まだ担当なし',
  footRun: (t, n) => `${t} 経過 · 処理 ${n}件`,
  footDone: (n, out) => `処理 ${n}件${out ? ` · 出力 ${out}` : ''}`,

  rest: { seat: '席で待機', coffee: 'コーヒータイム', tea: 'お茶休憩', stretch: 'ストレッチ中', sofa: 'ソファで休憩中' },
  handStart: t => `← ${t}の結果を受けて開始`,
  thinking: '仕事を受けて思案中',
  searching: '資料を検索中',
  boardLook: 'メモボードを確認中',
  reading: '書類を確認中',
  typing: 'パソコン作業中',
  stuck: '行き詰まり',
  reporting: '部長に報告中',
  lastTask: d => `前回の仕事: ${d}`,
  helpsPrefix: t => `${t}支援 · `,
  bossBusy: n => `指示中 · 勤務 ${n}人`,
  bossSelf: a => `自分で処理: ${a}`,
  bossThinking: '思案中',
  bossCoffee: 'コーヒーを飲みながら待機',
  internExtra: n => ` · ほか${n}件はインターンが支援`,
  internRow: (n, extra, list) => `勤務 ${n}人${extra ? ` · ほか${extra}件待機` : ''} — ${list}`,
  internHelpTag: t => `(${t}支援)`,
  allIdle: '全員席で待機',
  rosterX: 104,

  tileElapsed: '経過時間',
  tileTurns: 'ターン',
  tileTools: 'ツール',
  tileLast: '前回',
  times: n => `${n}回`,
  runs: n => `${n}回`,
  savedHead: m => `節約 (推定、${m} の単価で換算)`,
  readFor: k => `代わりに読んだ ${k} トークン`,
  reportBack: (r, n) => `報告 約 ${r} · エージェント ${n}回`,
  rolesHead: '役割別の委任',
  modelsHeadDash: 'モデル別の使用量 (このセッション、推定値)',
  input: k => `入力 ${k}`,
  output: k => `出力 ${k}`,
  savedAlt: (usd, off) => `節約推定 $${usd}、代わりに読んだ ${off} トークン`,
  altTurns: (t, n) => `ターン ${t}回、ツール呼び出し ${n}回`,

  bandLife: (life, sess, off, runs) => `💰 累計節約 ${life} (このセッション ${sess}) · 代わりに読んだ ${off} · エージェント ${runs}回`,
  lifeLine: (usd, off, runs, since) => `累計節約(推定、全セッション): ${usd} · 代わりに読んだ ${off} トークン · エージェント ${runs}回 (${since}から)`,
  lifeHead: since => `累計節約 (推定、全セッション、${since}から)`,
  lifeDetail: (off, runs) => `代わりに読んだ ${off} トークン · エージェント ${runs}回`,
  sessionPart: (usd, off, runs) => `このセッション ${usd} · 代わりに読んだ ${off} · エージェント ${runs}回`,
  lifeAlt: usd => `累計節約推定 ${usd}`,

  jobsHead: 'バックグラウンド処理の進捗',
  left: t => `残り ${t}`,
}

const zh: Strings = {
  ...en,
  themeLabel: '工作台',
  paneTitle: '工作状态',
  unit: { h: '小时', m: '分', s: '秒' },
  title: { boss: '部长', reviewer: '经理', writer: '主管', worker: '专员', scout: '职员', intern: '实习生' },
  duty: { main: '指挥', scout: '检索', worker: '执行', writer: '撰写', reviewer: '审阅', other: '其他', intern: '协助' },
  limit: { five_hour: '5小时限额', seven_day: '7天限额', spend_limit: '支出限额' },
  context: '上下文',

  folder: f => `文件夹：${f}`,
  elapsed: t => `已用时间：${t}`,
  turnsTools: (t, n) => `${t} 轮 · 工具调用 ${n} 次`,
  lastTurnLine: (d, n) => `上一轮：${d} · 工具 ${n} 次`,
  delegated: '按角色委派',
  savedLine: (usd, main, off, report, runs) =>
    `节省（估算）：${usd}（按 ${main} 单价） · 代为读取 ${off} token · 报告约 ${report} · 智能体 ${runs} 次`,
  deskHead: '工作状态（用量为估算值）',
  memoOpened: '已打开工作状态面板中的共享便签板。发布便签：/memo 内容',
  sentTo: to => `已向 ${to} 会话发送请求`,
  posted: '已发布到便签板',

  cmdDesk: '打开工作状态面板并显示本会话摘要（也可用 /현황）',
  cmdDeskKo: '打开工作状态面板与会话摘要',
  cmdMemo: '在所有会话共享的便签板上发布便签（不带内容则打开便签板）',
  memoHint: '[@文件夹] [便签内容]',

  toastDone: (d, n) => `任务完成：${d}，工具 ${n} 次`,
  ctx85: p => `上下文已用 ${p}%：建议 /compact 或新建会话`,
  ctx70: p => `上下文已用 ${p}%：可考虑尽快 /compact`,
  limitUsed: (name, p) => `${name} 已用 ${p}%`,

  bandLast: (d, n) => `上一轮 ${d} · 工具 ${n} 次`,
  bandSaved: (usd, off, runs) => `💰 节省 ${usd} · 代为读取 ${off} · 智能体 ${runs} 次`,
  openPane: '状态面板',
  hide: '隐藏',

  officeHead: '办公室（实时）',
  clearFlow: '清除历史记录',
  sessionHead: '会话状态',
  estimate: '估算值',
  boardHead: '共享便签板（所有会话）',
  clearAll: '全部清除',
  memoPlaceholder: '发布便签 · 以 @文件夹 开头则作为请求发给该会话',
  submit: '发布',
  boardEmpty: '暂无 · 发布已确定的决定、截止时间和路径后，所有会话都会读取',
  requestTag: '📨 请求 · ',
  remove: '删除',
  activity: '活动',
  modelsAlt: n => `使用了 ${n} 种模型`,
  modelsHead: '按模型用量（本会话）',
  none: '暂无',
  modelLine: (name, runs, inp, out) => `${name}：${runs} 次 · 输入 ${inp} · 输出 ${out}`,
  showBand: '重新显示提示行',

  boardSaveFailed: '无法保存便签板（其他会话同时写入）',
  toastMore: n => ` 另有 ${n} 条`,
  toastRequest: from => `收到请求（${from} → 本会话）`,
  toastNote: from => `便签板（${from}）`,

  mainDesc: '本会话',
  started: '开始',
  busyCount: n => ` ${n} 项`,
  internsBusy: (n, extra) => `实习生 ${n} 人${extra ? `（+${extra} 项等待）` : ''}`,
  atWork: list => `👥 工作中：${list}`,
  directing: '指挥中',
  idle: '待命',
  working: '工作中',
  failed: '失败',
  reported: '已汇报',
  handoff: t => `← 接手${t}的结果`,
  internIdle: (t, n, duty) => `${t} ${n} 人（${duty}）`,
  internHelps: t => `协助${t}`,
  bossDirecting: '正在分派工作',
  bossWaiting: '等待下一项任务',
  bossCount: (r, d) => `工作中 ${r} 人 · 已分派 ${d} 项`,
  deskBusyN: n => `工作 ${n} 项`,
  startedJust: '已开始',
  inProgress: duty => `${duty}进行中`,
  stopped: '已中断',
  took: t => `用时 ${t}`,
  handDone: t => `← 接手${t}的结果处理`,
  toolsN: n => `工具 ${n} 次`,
  noTask: '尚无任务',
  footRun: (t, n) => `已用 ${t} · 处理 ${n} 项`,
  footDone: (n, out) => `处理 ${n} 项${out ? ` · 输出 ${out}` : ''}`,

  rest: { seat: '在座位待命', coffee: '咖啡时间', tea: '喝杯茶', stretch: '伸懒腰', sofa: '在沙发上休息' },
  handStart: t => `← 接手${t}的结果开始`,
  thinking: '接到任务正在思考',
  searching: '正在查找资料',
  boardLook: '正在查看便签板',
  reading: '正在阅读文件',
  typing: '正在电脑上工作',
  stuck: '遇到困难',
  reporting: '正在向部长汇报',
  lastTask: d => `上一项任务：${d}`,
  helpsPrefix: t => `协助${t} · `,
  bossBusy: n => `指挥中 · ${n} 人工作`,
  bossSelf: a => `亲自处理：${a}`,
  bossThinking: '思考中',
  bossCoffee: '边喝咖啡边待命',
  internExtra: n => ` · 另有 ${n} 项由实习生协助`,
  internRow: (n, extra, list) => `工作 ${n} 人${extra ? ` · 另有 ${extra} 项等待` : ''} — ${list}`,
  internHelpTag: t => `（协助${t}）`,
  allIdle: '全员在座位待命',
  rosterX: 96,

  tileElapsed: '已用时间',
  tileTurns: '轮次',
  tileTools: '工具调用',
  tileLast: '上一轮',
  times: n => `${n} 次`,
  runs: n => `${n} 次`,
  savedHead: m => `节省（估算，按 ${m} 单价）`,
  readFor: k => `代为读取 ${k} token`,
  reportBack: (r, n) => `报告约 ${r} · 智能体 ${n} 次`,
  rolesHead: '按角色委派',
  modelsHeadDash: '按模型用量（本会话，估算值）',
  input: k => `输入 ${k}`,
  output: k => `输出 ${k}`,
  savedAlt: (usd, off) => `估算节省 $${usd}，代为读取 ${off} token`,
  altTurns: (t, n) => `${t} 轮，工具调用 ${n} 次`,

  bandLife: (life, sess, off, runs) => `💰 累计节省 ${life}（本会话 ${sess}） · 代为读取 ${off} · 智能体 ${runs} 次`,
  lifeLine: (usd, off, runs, since) => `累计节省（估算，所有会话）：${usd} · 代为读取 ${off} token · 智能体 ${runs} 次（自 ${since} 起）`,
  lifeHead: since => `累计节省（估算，所有会话，自 ${since} 起）`,
  lifeDetail: (off, runs) => `代为读取 ${off} token · 智能体 ${runs} 次`,
  sessionPart: (usd, off, runs) => `本会话 ${usd} · 代为读取 ${off} · 智能体 ${runs} 次`,
  lifeAlt: usd => `估算累计节省 ${usd}`,

  jobsHead: '后台任务进度',
  left: t => `剩余 ${t}`,
}

const TABLES: Record<Lang, Strings> = { ko, en, ja, zh }

// 지금 언어의 표. 처음에는 한국어 (register가 setLang으로 바꿈)
export const L: Strings = { ...ko }

export function setLang(next: Lang): void {
  Object.assign(L, TABLES[next])
}

// 시간 길이: 1시간 2분 / 1h 2m
export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const u = L.unit
  if (h > 0) return `${h}${u.h} ${m}${u.m}`
  if (m > 0) return `${m}${u.m} ${s % 60}${u.s}`
  return `${s}${u.s}`
}

// 글 폭 어림: 한글·한자·가나는 글자 크기만큼, 그 밖은 0.58배 (SVG 이름표 폭)
export function textWidth(s: string, size: number): number {
  let w = 0
  for (const c of s) w += /[ᄀ-ᇿ　-鿿가-힯＀-￯]/.test(c) ? size : size * 0.58
  return w
}
