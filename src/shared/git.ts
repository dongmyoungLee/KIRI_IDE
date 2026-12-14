import type { ServiceId } from './server'
import type { FileDiff } from './gitDiff'

/** Git 탭이 저장소를 보여 줄 수 없는 이유 */
export type GitProblem = 'unregistered' | 'noFolder' | 'notRepo' | 'noGit' | 'error'

/** M 수정 / A 추가 / D 삭제 / R 이름 변경 / C 복사 / T 종류 변경 / U 충돌 / ? 추적 안 됨 */
export type GitFileCode = 'M' | 'A' | 'D' | 'R' | 'C' | 'T' | 'U' | '?'

export interface GitFile {
  code: GitFileCode
  path: string
  /** 이름이 바뀐 파일의 원래 경로. 아니면 '' */
  oldPath: string
  /** 추가·삭제 줄 수. 바이너리이거나 세지 못했으면 null */
  added: number | null
  deleted: number | null
  binary: boolean
}

export type GitRefKind = 'head' | 'branch' | 'remote' | 'tag'
export interface GitRef {
  kind: GitRefKind
  name: string
  /** HEAD 가 가리키는 브랜치(또는 분리된 HEAD 자신) */
  current: boolean
}

export interface GitCommitInfo {
  hash: string
  parents: string[]
  author: string
  email: string
  /** 커밋 시각(ms) */
  time: number
  subject: string
  refs: GitRef[]
}

export interface GitStatus {
  /** 현재 브랜치. 분리된 HEAD 면 '' */
  branch: string
  detached: boolean
  /** HEAD 커밋. 아직 커밋이 없으면 '' */
  head: string
  /** 추적 브랜치(예: origin/main). 없으면 '' */
  upstream: string
  /** 추적 브랜치가 설정돼 있지만 원격에서 사라졌으면 true */
  upstreamGone: boolean
  ahead: number
  behind: number
  /** add 된 것(스테이지) */
  staged: GitFile[]
  /** 작업 폴더에서 수정됐지만 add 안 된 것(추적 안 되는 파일, 충돌 포함) */
  unstaged: GitFile[]
}

export interface GitRepoState extends GitStatus {
  /** 저장소 최상위 폴더 */
  root: string
  hasRemote: boolean
  /** 추적 브랜치가 없을 때 처음 푸시할 원격(origin 또는 하나뿐인 원격). 없으면 '' */
  pushRemote: string
  /** commit 됐지만 아직 푸시 안 된 커밋(최근 것부터, 일부) */
  unpushed: GitCommitInfo[]
  unpushedCount: number
  /** 원격에 올라가 있는 커밋(최근 것부터, 일부) */
  pushed: GitCommitInfo[]
  /** 브랜치·태그·원격 위치가 바뀌면 달라지는 값(그래프를 다시 읽을지 판단) */
  refsKey: string
  /** 파일이 너무 많아 목록을 잘랐으면 true */
  filesTruncated: boolean
}

export type GitRepoView =
  | { ok: true; path: string; repo: GitRepoState }
  | { ok: false; path: string; problem: GitProblem; message: string }

export interface GitLogData {
  commits: GitCommitInfo[]
  hasMore: boolean
  /** HEAD 에는 있고 추적 브랜치(없으면 모든 원격)에는 없는 커밋 */
  unpushed: string[]
  /** 추적 브랜치에는 있고 HEAD 에는 없는 커밋(받을 것) */
  incoming: string[]
  /** 어느 원격에도 없는 커밋(다른 로컬 브랜치 포함) */
  localOnly: string[]
  head: string
  upstream: string
  hasRemote: boolean
}

export interface GitCommitDetail {
  hash: string
  parents: string[]
  author: string
  email: string
  time: number
  /** 제목과 본문 전체 */
  message: string
  files: GitFile[]
  filesTruncated: boolean
}

export type GitDiffTarget =
  | { kind: 'commit'; hash: string; path: string; oldPath: string }
  | { kind: 'staged'; path: string; oldPath: string }
  | { kind: 'unstaged'; path: string }
  | { kind: 'untracked'; path: string }

export type GitAction =
  | { type: 'stage'; paths: string[] }
  | { type: 'unstage'; paths: string[] }
  | { type: 'stageAll' }
  | { type: 'unstageAll' }
  | { type: 'commit'; message: string }
  | { type: 'push' }
  | { type: 'pull' }
  | { type: 'fetch' }
  /** "변경 사항"의 파일을 되돌린다. 추적되는 파일은 patch 로 백업한 뒤 되돌리고, 새 파일은 휴지통으로 보낸다. */
  | { type: 'discard'; paths: string[] }
  | { type: 'discardAll' }
  /** 푸시 전 커밋을 hash 부터 맨 위(HEAD)까지 취소한다(reset --soft hash^). 변경 내용은 스테이지에 남는다. */
  | { type: 'undoCommits'; hash: string }
  /** 푸시 전 커밋을 모두 취소한다(reset --soft, 추적 브랜치와 갈라진 지점까지) */
  | { type: 'undoAllCommits' }

export type GitActionType = GitAction['type']
export type GitActionResult = { ok: true; output: string } | { ok: false; error: string }

/** preload 가 화면에 내놓는 Git 탭 API */
export interface GitApi {
  gitStatus(client: string, service: ServiceId): Promise<GitRepoView>
  gitLog(client: string, service: ServiceId, limit: number): Promise<GitLogData>
  gitCommit(client: string, service: ServiceId, hash: string): Promise<GitCommitDetail>
  gitDiff(client: string, service: ServiceId, target: GitDiffTarget): Promise<FileDiff>
  /** stage, commit, push 등. 전환 중에는 거절한다. 실패 사유는 결과에 담는다. */
  gitAction(client: string, service: ServiceId, action: GitAction): Promise<GitActionResult>
  /** 변경 취소 전에 patch 를 백업해 두는 폴더({dataDir}\{업체}\discarded) */
  gitBackupDir(client: string): Promise<string>
}

export const GIT_LOG_PAGE = 200
export const GIT_LOG_MAX = 5000
export const GIT_FILES_MAX = 2000

const SEP = '\u001f'
/** git log --format 에 넘기는 한 커밋의 필드 구성(-z 로 커밋을 나눈다) */
export const GIT_LOG_FORMAT = ['%H', '%P', '%an', '%ae', '%ct', '%D', '%s'].join('%x1f')

const FILE_CODES: readonly string[] = ['M', 'A', 'D', 'R', 'C', 'T', 'U', '?']
function toCode(c: string): GitFileCode {
  return FILE_CODES.includes(c) ? (c as GitFileCode) : 'M'
}

function file(code: GitFileCode, path: string, oldPath = ''): GitFile {
  return { code, path, oldPath, added: null, deleted: null, binary: false }
}

/** "a b c rest with space" 에서 앞의 n 칸을 건너뛴 나머지 */
function afterFields(text: string, n: number): string {
  let at = 0
  for (let i = 0; i < n; i++) {
    const next = text.indexOf(' ', at)
    if (next < 0) return ''
    at = next + 1
  }
  return text.slice(at)
}

/** `git status --porcelain=v2 --branch -z` 출력을 읽는다 */
export function parseStatus(stdout: string): GitStatus {
  const out: GitStatus = { branch: '', detached: false, head: '', upstream: '', upstreamGone: false, ahead: 0, behind: 0, staged: [], unstaged: [] }
  const tokens = stdout.split('\u0000')
  let sawAb = false
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === '') continue
    if (t.startsWith('# ')) {
      const [key, ...rest] = t.slice(2).split(' ')
      const value = rest.join(' ')
      if (key === 'branch.oid') out.head = value === '(initial)' ? '' : value
      else if (key === 'branch.head') {
        out.detached = value === '(detached)'
        out.branch = out.detached ? '' : value
      } else if (key === 'branch.upstream') out.upstream = value
      else if (key === 'branch.ab') {
        const m = /^\+(\d+) -(\d+)$/.exec(value)
        if (m) {
          sawAb = true
          out.ahead = Number(m[1])
          out.behind = Number(m[2])
        }
      }
      continue
    }
    const kind = t[0]
    if (kind === '?') {
      out.unstaged.push(file('?', t.slice(2)))
    } else if (kind === '1' || kind === '2') {
      const x = t[2]
      const y = t[3]
      const path = afterFields(t, kind === '1' ? 8 : 9)
      let orig = ''
      if (kind === '2') orig = tokens[++i] ?? ''
      if (x !== '.') out.staged.push(file(toCode(x), path, x === 'R' || x === 'C' ? orig : ''))
      if (y !== '.') out.unstaged.push(file(toCode(y), path, y === 'R' || y === 'C' ? orig : ''))
    } else if (kind === 'u') {
      out.unstaged.push(file('U', afterFields(t, 10)))
    }
  }
  out.upstreamGone = out.upstream !== '' && !sawAb
  return out
}

export interface NumStat { added: number | null; deleted: number | null; binary: boolean }

/** `git diff --numstat -z` 출력을 경로(바뀐 뒤 이름)별로 읽는다 */
export function parseNumstat(stdout: string): Map<string, NumStat> {
  const map = new Map<string, NumStat>()
  const tokens = stdout.split('\u0000')
  for (let i = 0; i < tokens.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(tokens[i])
    if (!m) continue
    let path = m[3]
    if (path === '') {
      // 이름 변경: 원래 경로와 새 경로가 따로 따라온다
      path = tokens[i + 2] ?? ''
      i += 2
    }
    const binary = m[1] === '-' || m[2] === '-'
    map.set(path, { added: binary ? null : Number(m[1]), deleted: binary ? null : Number(m[2]), binary })
  }
  return map
}

/** `git diff --name-status -z` 출력을 읽는다 */
export function parseNameStatus(stdout: string): GitFile[] {
  const files: GitFile[] = []
  const tokens = stdout.split('\u0000')
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === '') continue
    const code = toCode(t[0])
    if (code === 'R' || code === 'C') {
      const oldPath = tokens[i + 1] ?? ''
      const path = tokens[i + 2] ?? ''
      i += 2
      if (path !== '') files.push(file(code, path, oldPath))
    } else {
      const path = tokens[i + 1] ?? ''
      i += 1
      if (path !== '') files.push(file(code, path))
    }
  }
  return files
}

/** 파일 목록에 줄 수를 채운다 */
export function withNumstat(files: GitFile[], stats: Map<string, NumStat>): GitFile[] {
  return files.map((f) => {
    const s = stats.get(f.path)
    return s ? { ...f, added: s.added, deleted: s.deleted, binary: s.binary } : f
  })
}

/** `--decorate=full` 의 %D 한 줄을 이름표 목록으로 바꾼다. 원격의 HEAD 표시는 뺀다. */
export function parseRefs(decoration: string): GitRef[] {
  const refs: GitRef[] = []
  for (const raw of decoration.split(', ')) {
    let name = raw.trim()
    if (name === '') continue
    let current = false
    if (name.startsWith('HEAD -> ')) {
      current = true
      name = name.slice('HEAD -> '.length)
    }
    if (name === 'HEAD') refs.push({ kind: 'head', name: 'HEAD', current: true })
    else if (name.startsWith('tag: ')) refs.push({ kind: 'tag', name: name.slice('tag: '.length).replace(/^refs\/tags\//, ''), current: false })
    else if (name.startsWith('refs/heads/')) refs.push({ kind: 'branch', name: name.slice('refs/heads/'.length), current })
    else if (name.startsWith('refs/remotes/')) {
      const short = name.slice('refs/remotes/'.length)
      if (!short.endsWith('/HEAD')) refs.push({ kind: 'remote', name: short, current: false })
    }
  }
  return refs
}

/** `git log -z --format=GIT_LOG_FORMAT` 출력을 읽는다 */
export function parseLog(stdout: string): GitCommitInfo[] {
  const commits: GitCommitInfo[] = []
  for (const record of stdout.split('\u0000')) {
    const f = record.replace(/^\n+/, '').split(SEP)
    if (f.length < 7 || f[0] === '') continue
    commits.push({
      hash: f[0],
      parents: f[1] === '' ? [] : f[1].split(' '),
      author: f[2],
      email: f[3],
      time: Number(f[4]) * 1000,
      refs: parseRefs(f[5]),
      subject: f.slice(6).join(SEP)
    })
  }
  return commits
}

/** unpushed 푸시 전 / incoming 받을 커밋 / local 다른 로컬 브랜치에만 있음 / pushed 원격에 있음 / none 원격이 없어 구분하지 않음 */
export type PushState = 'unpushed' | 'incoming' | 'local' | 'pushed' | 'none'

export function pushStates(log: Pick<GitLogData, 'commits' | 'unpushed' | 'incoming' | 'localOnly' | 'hasRemote'>): Map<string, PushState> {
  const unpushed = new Set(log.unpushed)
  const incoming = new Set(log.incoming)
  const local = new Set(log.localOnly)
  const map = new Map<string, PushState>()
  for (const c of log.commits) {
    map.set(c.hash, !log.hasRemote ? 'none' : unpushed.has(c.hash) ? 'unpushed' : incoming.has(c.hash) ? 'incoming' : local.has(c.hash) ? 'local' : 'pushed')
  }
  return map
}

/**
 * "여기까지 푸시됨" 경계선을 그을 줄: HEAD 에서 거슬러 올라가며 처음 만나는, 이미 원격에 있는 커밋의 위.
 * 그런 커밋이 읽은 범위에 없으면 -1.
 */
export function pushBoundaryIndex(commits: GitCommitInfo[], head: string, states: Map<string, PushState>): number {
  if (head === '') return -1
  const reach = new Set<string>([head])
  for (let i = 0; i < commits.length; i++) {
    const c = commits[i]
    if (!reach.has(c.hash)) continue
    if (states.get(c.hash) === 'pushed') return i
    for (const p of c.parents) reach.add(p)
  }
  return -1
}

/** 화면에서 받은 저장소 안 상대 경로가 안전한지(절대 경로, 상위 폴더, 제어 문자 거절) */
export function isSafeRepoPath(p: unknown): p is string {
  if (typeof p !== 'string' || p === '' || p.length > 4096) return false
  if (/[\u0000\r\n]/.test(p) || p.startsWith('/') || p.startsWith('\\') || /^[A-Za-z]:/.test(p) || p.startsWith('-')) return false
  return !p.split(/[\\/]/).some((seg) => seg === '..')
}

export function isCommitHash(h: unknown): h is string {
  return typeof h === 'string' && /^[0-9a-f]{7,64}$/.test(h)
}

export function shortHash(hash: string): string {
  return hash.slice(0, 7)
}

export const FILE_CODE_LABELS: Record<GitFileCode, string> = {
  M: '수정', A: '추가', D: '삭제', R: '이름 변경', C: '복사', T: '종류 변경', U: '충돌', '?': '추적 안 됨'
}

/** 파일 행 오른쪽에 보이는 상태 글자(VS Code 방식: 추적 안 됨은 U, 충돌은 !) */
export const FILE_CODE_LETTERS: Record<GitFileCode, string> = { M: 'M', A: 'A', D: 'D', R: 'R', C: 'C', T: 'T', U: '!', '?': 'U' }

export const GIT_PROBLEM_TEXT: Record<GitProblem, string> = {
  unregistered: '폴더가 등록되지 않았습니다.',
  noFolder: '폴더를 찾지 못했습니다.',
  notRepo: 'git 저장소가 아닙니다.',
  noGit: 'git 실행 파일을 찾지 못했습니다.',
  error: '저장소를 읽지 못했습니다.'
}

export const GIT_ACTION_LABELS: Record<GitActionType, string> = {
  stage: '스테이지', unstage: '스테이지 해제', stageAll: '모두 스테이지', unstageAll: '모두 스테이지 해제',
  commit: '커밋', push: '푸시', pull: '받기(pull)', fetch: '원격 확인(fetch)',
  discard: '변경 취소', discardAll: '모든 변경 취소', undoCommits: '커밋 취소', undoAllCommits: '모든 커밋 취소'
}

/** 변경 취소 대상을 나눈 것 */
export interface DiscardPlan {
  /** 추적되는 파일: patch 로 백업한 뒤 되돌린다 */
  tracked: GitFile[]
  /** 추적 안 되는 새 파일: 휴지통으로 보낸다 */
  untracked: GitFile[]
  /** 충돌 상태: 취소 대상에서 뺀다 */
  conflicted: GitFile[]
}

/** "변경 사항" 목록에서 취소할 파일을 고른다. paths 가 null 이면 전부. 목록에 없는 경로는 무시한다. */
export function planDiscard(unstaged: readonly GitFile[], paths: readonly string[] | null): DiscardPlan {
  const want = paths === null ? null : new Set(paths)
  const plan: DiscardPlan = { tracked: [], untracked: [], conflicted: [] }
  for (const f of unstaged) {
    if (want !== null && !want.has(f.path)) continue
    if (f.code === 'U') plan.conflicted.push(f)
    else if (f.code === '?') plan.untracked.push(f)
    else plan.tracked.push(f)
  }
  return plan
}

/** 파일·폴더 이름 한 칸으로 쓸 수 있게 다듬는다(Windows 에서 못 쓰는 글자는 _ 로) */
export function safeFileSegment(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim()
  return cleaned === '' || /^\.+$/.test(cleaned) ? '_' : cleaned.slice(0, 80)
}

/** 변경 취소 백업 patch 의 파일 이름: "20261204-013045-저장소.patch"(시각은 이 컴퓨터의 시간대). seq 가 2 이상이면 "-2" 를 붙인다. */
export function discardPatchName(time: number, repo: string, seq = 1): string {
  const d = new Date(time)
  const p = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  return `${stamp}-${safeFileSegment(repo)}${seq > 1 ? `-${seq}` : ''}.patch`
}

/** 커밋 취소 범위를 계산한 것 */
export interface UndoPlan {
  /** 취소할 수 없으면 그 이유. 할 수 있으면 '' */
  reason: string
  /** 브랜치에서 빠지는 커밋(최근 것부터) */
  commits: GitCommitInfo[]
  /** 빠지는 커밋 가운데 머지 커밋이 있으면 true */
  hasMerge: boolean
  /** reset --soft 로 돌아갈 커밋(고른 커밋의 첫 부모). 취소할 수 없으면 '' */
  target: string
}

/**
 * 푸시 전 커밋 목록(최근 것부터)에서 hash 와 그 위의 커밋을 한꺼번에 취소하는 범위.
 * HEAD 에서 첫 부모를 따라 내려가는 줄 위의 커밋만 고를 수 있다(머지로 들어온 쪽의 커밋은 따로 뺄 수 없다).
 * 부모가 없는 첫 커밋은 돌아갈 곳이 없어 취소할 수 없다.
 */
export function planUndo(unpushed: readonly GitCommitInfo[], head: string, hash: string): UndoPlan {
  const fail = (reason: string): UndoPlan => ({ reason, commits: [], hasMerge: false, target: '' })
  const byHash = new Map(unpushed.map((c) => [c.hash, c]))
  const picked = byHash.get(hash)
  if (!picked) return fail('푸시 전 커밋이 아닙니다.')
  let onLine = false
  for (let c = byHash.get(head); c; c = c.parents.length > 0 ? byHash.get(c.parents[0]) : undefined) {
    if (c.hash === hash) {
      onLine = true
      break
    }
  }
  if (!onLine) return fail('머지로 들어온 커밋은 따로 취소할 수 없습니다. 머지 커밋에서 "여기까지 취소"를 써 주세요.')
  if (picked.parents.length === 0) return fail('첫 커밋(부모가 없는 커밋)은 취소할 수 없습니다.')
  const target = picked.parents[0]
  // 돌아갈 커밋에서 닿는 것은 남는다
  const keep = new Set<string>()
  const queue = [target]
  while (queue.length > 0) {
    const h = queue.pop()
    if (h === undefined || keep.has(h)) continue
    keep.add(h)
    for (const p of byHash.get(h)?.parents ?? []) queue.push(p)
  }
  const commits = unpushed.filter((c) => !keep.has(c.hash))
  return { reason: '', commits, hasMerge: commits.some((c) => c.parents.length > 1), target }
}

/** "3분 전" 같은 상대 시각 */
export function relativeTime(time: number, now: number): string {
  const sec = Math.max(0, Math.floor((now - time) / 1000))
  if (sec < 60) return '방금'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}분 전`
  const hour = Math.floor(min / 60)
  if (hour < 24) return `${hour}시간 전`
  const day = Math.floor(hour / 24)
  if (day < 30) return `${day}일 전`
  const month = Math.floor(day / 30)
  if (month < 12) return `${month}달 전`
  return `${Math.floor(day / 365)}년 전`
}
