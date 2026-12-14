import { createHash } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import {
  GIT_FILES_MAX, GIT_LOG_FORMAT, GIT_LOG_MAX, GIT_PROBLEM_TEXT, discardPatchName, isCommitHash, isSafeRepoPath,
  parseLog, parseNameStatus, parseNumstat, parseStatus, planDiscard, withNumstat,
  type GitAction, type GitActionResult, type GitCommitDetail, type GitCommitInfo, type GitDiffTarget, type GitFile,
  type GitLogData, type GitProblem, type GitRepoView
} from '@shared/git'
import { DIFF_MAX_BYTES, addedFileDiff, countLines, looksBinary, parseDiff, type FileDiff } from '@shared/gitDiff'
import { summarizeStderr } from '@shared/switch'
import { GitMissingError, runGit, type GitRun, type GitRunOptions } from './gitExec'

/** Git 탭이 쓰는 읽기·쓰기 동작. path 는 프로필에 적힌 저장소 폴더(저장소 안의 하위 폴더여도 된다). */
export interface GitView {
  status(path: string): Promise<GitRepoView>
  log(path: string, limit: number): Promise<GitLogData>
  commit(path: string, hash: string): Promise<GitCommitDetail>
  diff(path: string, target: GitDiffTarget): Promise<FileDiff>
  act(path: string, action: GitAction, ctx?: GitActContext): Promise<GitActionResult>
}

/** 변경 취소에 필요한 바깥 일(백업 폴더, 휴지통). 주지 않으면 변경 취소를 거절한다. */
export interface GitActContext {
  /** 되돌리기 전의 diff 를 patch 로 저장할 폴더 */
  backupDir: string
  /** 파일을 휴지통으로 보낸다(영구 삭제하지 않는다) */
  trash(file: string): Promise<void>
  now?: () => number
}

/** 한 번의 git 명령에 넘기는 경로 글자 수 상한(Windows 명령줄 길이 제한) */
const PATH_CHUNK_CHARS = 6000

/** 경로 목록을 명령줄 길이에 맞게 나눈다 */
export function chunkPaths(paths: readonly string[], maxChars = PATH_CHUNK_CHARS): string[][] {
  const out: string[][] = []
  let cur: string[] = []
  let size = 0
  for (const p of paths) {
    if (cur.length > 0 && size + p.length + 3 > maxChars) {
      out.push(cur)
      cur = []
      size = 0
    }
    cur.push(p)
    size += p.length + 3
  }
  if (cur.length > 0) out.push(cur)
  return out
}

const SIDE_COMMITS = 100
const PUSHED_COMMITS = 30
const HASH_LIST_MAX = 5000
const UNTRACKED_COUNT_MAX = 300
const UNTRACKED_COUNT_BYTES = 1024 * 1024
/** 원격과 통신하거나 훅이 도는 명령은 오래 걸릴 수 있다 */
const SLOW_TIMEOUT_MS = 120000
const DIFF_BASE = ['--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', '-M']

type Resolved = { ok: true; root: string } | { ok: false; problem: GitProblem; message: string }

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** 파일 앞부분을 읽는다. 상한보다 크면 truncated */
function readHead(file: string, maxBytes: number): { text: string; truncated: boolean } {
  const size = statSync(file).size
  const buf = Buffer.alloc(Math.min(size, maxBytes))
  const fd = openSync(file, 'r')
  try {
    readSync(fd, buf, 0, buf.length, 0)
  } finally {
    closeSync(fd)
  }
  return { text: buf.toString('utf8'), truncated: size > maxBytes }
}

export function createGitView(getGitExe: () => string): GitView {
  const run = (root: string, args: string[], opt?: GitRunOptions): Promise<GitRun> => runGit(getGitExe(), root, args, opt)
  /** 실패하면 오류 출력을 붙여 던진다 */
  const must = async (root: string, args: string[], what: string, opt?: GitRunOptions): Promise<string> => {
    const r = await run(root, args, opt)
    if (r.code !== 0) throw new Error(`${what}\n${summarizeStderr(r.stderr || r.stdout)}`.trim())
    return r.stdout
  }
  const lines = (stdout: string): string[] => stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '')

  async function resolve(path: string): Promise<Resolved> {
    const fail = (problem: GitProblem, detail = ''): Resolved => ({ ok: false, problem, message: detail === '' ? GIT_PROBLEM_TEXT[problem] : detail })
    if (path.trim() === '') return fail('unregistered')
    if (getGitExe().trim() === '') return fail('noGit', 'git 실행 파일 경로가 설정되지 않았습니다. 설정에서 지정해 주세요.')
    if (!isDirectory(path)) return fail('noFolder', `폴더를 찾지 못했습니다: ${path}`)
    try {
      const r = await run(path, ['rev-parse', '--show-toplevel'])
      const root = r.stdout.trim()
      if (r.code !== 0 || root === '') return fail('notRepo', `git 저장소가 아닙니다: ${path}\n${summarizeStderr(r.stderr, 3)}`.trim())
      return { ok: true, root }
    } catch (e: unknown) {
      if (e instanceof GitMissingError) return fail('noGit', e.message)
      console.error(`저장소를 확인하지 못했습니다: ${path}`, e)
      return fail('error', e instanceof Error ? e.message : String(e))
    }
  }

  async function rootOf(path: string): Promise<string> {
    const r = await resolve(path)
    if (!r.ok) throw new Error(r.message)
    return r.root
  }

  const logArgs = (count: number, revs: string[]): string[] =>
    ['log', '-z', '--decorate=full', `--format=${GIT_LOG_FORMAT}`, '-n', String(count), ...revs, '--']

  async function remotes(root: string): Promise<string[]> {
    const r = await run(root, ['remote'])
    return r.code === 0 ? lines(r.stdout) : []
  }

  /** 추적 안 되는 파일의 줄 수를 센다(너무 많거나 큰 것은 건너뛴다) */
  function countUntracked(root: string, files: GitFile[]): void {
    let left = UNTRACKED_COUNT_MAX
    for (const f of files) {
      if (f.code !== '?' || f.path.endsWith('/')) continue
      if (left-- <= 0) break
      try {
        const head = readHead(join(root, f.path), UNTRACKED_COUNT_BYTES)
        if (looksBinary(head.text)) f.binary = true
        else if (!head.truncated) {
          f.added = countLines(head.text)
          f.deleted = 0
        }
      } catch (e: unknown) {
        console.error(`파일을 읽지 못했습니다: ${f.path}`, e)
      }
    }
  }

  async function status(path: string): Promise<GitRepoView> {
    const res = await resolve(path)
    if (!res.ok) return { ok: false, path, problem: res.problem, message: res.message }
    const root = res.root
    try {
      const [st, work, index, refs, remoteList] = await Promise.all([
        must(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'], `변경 사항을 읽지 못했습니다: ${root}`),
        run(root, ['diff', '--numstat', '-z']),
        run(root, ['diff', '--cached', '--numstat', '-z', '-M']),
        run(root, ['for-each-ref', '--format=%(objectname) %(refname)']),
        remotes(root)
      ])
      const s = parseStatus(st)
      const total = s.staged.length + s.unstaged.length
      const staged = withNumstat(s.staged.slice(0, GIT_FILES_MAX), parseNumstat(index.stdout))
      const unstaged = withNumstat(s.unstaged.slice(0, GIT_FILES_MAX), parseNumstat(work.stdout))
      countUntracked(root, unstaged)

      const hasRemote = remoteList.length > 0
      const upstreamOk = s.upstream !== '' && !s.upstreamGone && s.head !== ''
      const range = s.head === '' ? null : upstreamOk ? ['@{upstream}..HEAD'] : hasRemote ? ['HEAD', '--not', '--remotes'] : null
      let unpushed: GitCommitInfo[] = []
      let unpushedCount = 0
      let pushed: GitCommitInfo[] = []
      if (range) {
        unpushed = parseLog(await must(root, logArgs(SIDE_COMMITS, range), `푸시 안 된 커밋을 읽지 못했습니다: ${root}`))
        unpushedCount = upstreamOk ? s.ahead
          : Number((await must(root, ['rev-list', '--count', ...range, '--'], `푸시 안 된 커밋 수를 읽지 못했습니다: ${root}`)).trim()) || 0
        if (upstreamOk) {
          pushed = parseLog(await must(root, logArgs(PUSHED_COMMITS, ['@{upstream}']), `푸시된 커밋을 읽지 못했습니다: ${root}`))
        } else if (unpushedCount <= unpushed.length) {
          // 추적 브랜치가 없으면 HEAD 의 커밋 가운데 어느 원격에든 올라가 있는 것을 보여 준다
          const skip = new Set(unpushed.map((c) => c.hash))
          const all = parseLog(await must(root, logArgs(PUSHED_COMMITS + unpushed.length, ['HEAD']), `커밋을 읽지 못했습니다: ${root}`))
          pushed = all.filter((c) => !skip.has(c.hash)).slice(0, PUSHED_COMMITS)
        }
      }
      const refsKey = createHash('sha1').update(`${s.head}\n${s.branch}\n${s.upstream}\n${refs.stdout}`).digest('hex')
      return {
        ok: true, path,
        repo: {
          ...s, staged, unstaged, root, hasRemote,
          pushRemote: remoteList.includes('origin') ? 'origin' : remoteList.length === 1 ? remoteList[0] : '',
          unpushed, unpushedCount, pushed, refsKey, filesTruncated: total > staged.length + unstaged.length
        }
      }
    } catch (e: unknown) {
      if (e instanceof GitMissingError) return { ok: false, path, problem: 'noGit', message: e.message }
      console.error(`저장소 상태를 읽지 못했습니다: ${root}`, e)
      return { ok: false, path, problem: 'error', message: e instanceof Error ? e.message : String(e) }
    }
  }

  async function hashList(root: string, revs: string[]): Promise<string[]> {
    const r = await run(root, ['rev-list', '-n', String(HASH_LIST_MAX), ...revs, '--'])
    return r.code === 0 ? lines(r.stdout) : []
  }

  async function log(path: string, limit: number): Promise<GitLogData> {
    const root = await rootOf(path)
    const count = Math.min(Math.max(1, Math.floor(Number(limit)) || 1), GIT_LOG_MAX)
    const [headRun, upRun, remoteList] = await Promise.all([
      run(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']),
      run(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']),
      remotes(root)
    ])
    const head = headRun.code === 0 ? headRun.stdout.trim() : ''
    const upstream = upRun.code === 0 ? upRun.stdout.trim() : ''
    const hasRemote = remoteList.length > 0
    const empty: GitLogData = { commits: [], hasMore: false, unpushed: [], incoming: [], localOnly: [], head, upstream, hasRemote }
    if (head === '') return empty
    const [out, unpushed, incoming, localOnly] = await Promise.all([
      must(root, ['log', '-z', '--date-order', '--decorate=full', `--format=${GIT_LOG_FORMAT}`, '-n', String(count + 1), 'HEAD', '--branches', '--remotes', '--tags', '--'],
        `커밋 기록을 읽지 못했습니다: ${root}`, { maxBytes: 32 * 1024 * 1024 }),
      upstream !== '' ? hashList(root, ['@{upstream}..HEAD']) : hasRemote ? hashList(root, ['HEAD', '--not', '--remotes']) : Promise.resolve([]),
      upstream !== '' ? hashList(root, ['HEAD..@{upstream}']) : Promise.resolve([]),
      hasRemote ? hashList(root, ['HEAD', '--branches', '--not', '--remotes']) : Promise.resolve([])
    ])
    const commits = parseLog(out)
    return { ...empty, commits: commits.slice(0, count), hasMore: commits.length > count, unpushed, incoming, localOnly }
  }

  /** 그 커밋의 부모들. 커밋이 아니면 던진다 */
  async function parentsOf(root: string, hash: string): Promise<string[]> {
    const out = await must(root, ['rev-list', '--parents', '-n', '1', `${hash}^{commit}`, '--'], `커밋을 찾지 못했습니다: ${hash.slice(0, 8)}`)
    return out.trim().split(' ').slice(1)
  }

  async function commit(path: string, hash: string): Promise<GitCommitDetail> {
    if (!isCommitHash(hash)) throw new Error('잘못된 커밋입니다.')
    const root = await rootOf(path)
    const meta = (await must(root, ['log', '-1', '--format=%H%x1f%P%x1f%an%x1f%ae%x1f%ct%x1f%B', `${hash}^{commit}`, '--'], `커밋을 찾지 못했습니다: ${hash.slice(0, 8)}`))
      .split('\u001f')
    const parents = meta[1] === '' ? [] : meta[1].split(' ')
    // 머지 커밋은 첫 부모와 비교한다(이 브랜치에 무엇이 들어왔는지)
    const base = parents.length > 0
      ? (kind: string): string[] => ['diff', kind, '-z', '-M', parents[0], meta[0], '--']
      : (kind: string): string[] => ['diff-tree', '--root', '--no-commit-id', '-r', kind, '-z', '-M', meta[0], '--']
    const [names, stats] = await Promise.all([
      must(root, base('--name-status'), `바뀐 파일을 읽지 못했습니다: ${hash.slice(0, 8)}`),
      run(root, base('--numstat'))
    ])
    const all = parseNameStatus(names)
    return {
      hash: meta[0], parents, author: meta[2], email: meta[3], time: Number(meta[4]) * 1000,
      message: meta.slice(5).join('\u001f').replace(/\s+$/, ''),
      files: withNumstat(all.slice(0, GIT_FILES_MAX), parseNumstat(stats.stdout)),
      filesTruncated: all.length > GIT_FILES_MAX
    }
  }

  function assertPaths(paths: unknown[]): asserts paths is string[] {
    if (paths.length === 0 || !paths.every(isSafeRepoPath)) throw new Error('잘못된 파일 경로입니다.')
  }

  async function diff(path: string, target: GitDiffTarget): Promise<FileDiff> {
    if (typeof target !== 'object' || target === null) throw new Error('잘못된 요청입니다.')
    const root = await rootOf(path)
    const opt: GitRunOptions = { maxBytes: DIFF_MAX_BYTES, allowTruncate: true }
    const read = async (args: string[]): Promise<FileDiff> => {
      const r = await run(root, ['--literal-pathspecs', ...args], opt)
      if (r.code !== 0) throw new Error(`변경 내용을 읽지 못했습니다.\n${summarizeStderr(r.stderr || r.stdout)}`.trim())
      return parseDiff(r.stdout, r.truncated)
    }
    if (target.kind === 'untracked') {
      assertPaths([target.path])
      const file = join(root, target.path)
      if (target.path.endsWith('/') || isDirectory(file)) {
        return { binary: false, lines: [{ kind: 'meta', text: '폴더입니다(안에 다른 git 저장소가 있을 수 있습니다).', oldNo: null, newNo: null }], added: 0, deleted: 0, truncated: false }
      }
      const head = readHead(file, DIFF_MAX_BYTES)
      return addedFileDiff(head.text, head.truncated)
    }
    if (target.kind === 'unstaged') {
      assertPaths([target.path])
      return read(['diff', ...DIFF_BASE, '--', target.path])
    }
    const paths = target.oldPath === '' ? [target.path] : [target.oldPath, target.path]
    assertPaths(paths)
    if (target.kind === 'staged') return read(['diff', ...DIFF_BASE, '--cached', '--', ...paths])
    if (target.kind !== 'commit' || !isCommitHash(target.hash)) throw new Error('잘못된 요청입니다.')
    const parents = await parentsOf(root, target.hash)
    return parents.length > 0
      ? read(['diff', ...DIFF_BASE, parents[0], target.hash, '--', ...paths])
      : read(['diff-tree', '-p', '--root', '--no-commit-id', ...DIFF_BASE, target.hash, '--', ...paths])
  }

  /** 같은 저장소에서 쓰기 동작이 겹치지 않게 한다 */
  const acting = new Set<string>()

  /** git 을 돌리지 않고 만든 결과 문구 */
  const said = (text: string): GitRun => ({ code: 0, stdout: text, stderr: '', truncated: false })

  /**
   * "변경 사항"의 파일을 되돌린다. 되돌릴 수 없는 동작이라 먼저 백업한다.
   *   추적되는 파일: 지금의 diff 를 patch 로 저장한 뒤 git restore --worktree(스테이지해 둔 내용은 그대로 둔다)
   *   추적 안 되는 새 파일: 휴지통으로 보낸다
   *   충돌 상태의 파일: 건드리지 않는다
   * 화면이 보낸 종류는 믿지 않고 상태를 다시 읽어 나눈다.
   */
  async function discard(root: string, paths: string[] | null, ctx: GitActContext | undefined): Promise<GitRun> {
    if (!ctx || ctx.backupDir.trim() === '') throw new Error('백업 폴더를 정할 수 없어 변경을 취소하지 않았습니다.')
    const st = parseStatus(await must(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'], `변경 사항을 읽지 못했습니다: ${root}`))
    const plan = planDiscard(st.unstaged, paths)
    const skipped = plan.conflicted.length > 0 ? `충돌 상태의 파일 ${plan.conflicted.length}개는 취소하지 않았습니다.` : ''
    if (plan.tracked.length === 0 && plan.untracked.length === 0) throw new Error(`취소할 변경 사항이 없습니다. ${skipped}`.trim())
    const out: string[] = []

    if (plan.tracked.length > 0) {
      const tracked = plan.tracked.map((f) => f.path)
      assertPaths(tracked)
      const chunks = chunkPaths(tracked)
      // 1) 백업: git 이 patch 를 직접 파일로 쓴다(글자 인코딩과 바이너리를 그대로 살린다)
      mkdirSync(ctx.backupDir, { recursive: true })
      const time = (ctx.now ?? Date.now)()
      let seq = 1
      let patch = join(ctx.backupDir, discardPatchName(time, basename(root), seq))
      while (existsSync(patch)) patch = join(ctx.backupDir, discardPatchName(time, basename(root), ++seq))
      const parts: string[] = []
      try {
        for (let i = 0; i < chunks.length; i++) {
          const part = chunks.length === 1 ? patch : `${patch}.part${i + 1}`
          parts.push(part)
          const r = await run(root, ['--literal-pathspecs', 'diff', '--binary', '--no-color', '--no-ext-diff', `--output=${part}`, '--', ...chunks[i]])
          if (r.code !== 0 || !existsSync(part)) throw new Error(`백업 patch 를 만들지 못해 변경을 취소하지 않았습니다.\n${summarizeStderr(r.stderr || r.stdout)}`.trim())
        }
        if (chunks.length > 1) {
          writeFileSync(patch, '')
          for (const part of parts) appendFileSync(patch, readFileSync(part))
        }
      } finally {
        if (chunks.length > 1) for (const part of parts) rmSync(part, { force: true })
      }
      // 2) 되돌리기
      for (const chunk of chunks) {
        const r = await run(root, ['--literal-pathspecs', 'restore', '--worktree', '--', ...chunk], { write: true })
        if (r.code !== 0) throw new Error(`변경을 취소하지 못했습니다(일부만 취소됐을 수 있습니다). 백업: ${patch}\n${summarizeStderr(r.stderr || r.stdout)}`.trim())
      }
      out.push(`파일 ${tracked.length}개의 변경을 취소했습니다.`, `백업: ${patch}`)
    }

    if (plan.untracked.length > 0) {
      const failed: string[] = []
      let moved = 0
      for (const f of plan.untracked) {
        try {
          if (!isSafeRepoPath(f.path)) throw new Error('잘못된 파일 경로입니다.')
          await ctx.trash(join(root, f.path))
          moved++
        } catch (e: unknown) {
          console.error(`휴지통으로 보내지 못했습니다: ${f.path}`, e)
          failed.push(f.path)
        }
      }
      if (moved > 0) out.push(`새 파일 ${moved}개를 휴지통으로 보냈습니다.`)
      if (failed.length > 0) {
        throw new Error([...out, `휴지통으로 보내지 못한 파일 ${failed.length}개: ${failed.slice(0, 5).join(', ')}${failed.length > 5 ? ' …' : ''}`, skipped].filter((t) => t !== '').join('\n'))
      }
    }
    if (skipped !== '') out.push(skipped)
    return said(out.join('\n'))
  }

  /** 푸시 전 커밋의 범위(상태 화면과 같은 기준). 구분할 수 없으면 null */
  async function unpushedRange(root: string): Promise<string[] | null> {
    const up = await run(root, ['rev-parse', '--verify', '--quiet', '@{upstream}^{commit}'])
    if (up.code === 0) return ['@{upstream}..HEAD']
    return (await remotes(root)).length > 0 ? ['HEAD', '--not', '--remotes'] : null
  }

  /** target 으로 --soft 되돌린다(작업 폴더와 인덱스는 그대로라 취소한 커밋의 변경 내용이 스테이지에 남는다) */
  async function softReset(root: string, target: string): Promise<GitRun> {
    const count = Number((await must(root, ['rev-list', '--count', `${target}..HEAD`, '--'], '취소할 커밋 수를 세지 못했습니다.')).trim()) || 0
    if (count === 0) throw new Error('취소할 커밋이 없습니다.')
    if (!isCommitHash(target)) throw new Error('잘못된 커밋입니다.')
    const r = await run(root, ['reset', '--soft', target], { write: true })
    if (r.code !== 0) return r
    return said(`커밋 ${count}개를 취소했습니다. 변경 내용은 스테이지된 변경 사항에 남아 있습니다.`)
  }

  /** hash 와 그 위의 푸시 전 커밋을 한꺼번에 취소한다. 이미 푸시된 커밋, 머지로 들어온 쪽의 커밋, 첫 커밋은 거절한다. */
  async function undoCommits(root: string, hash: unknown): Promise<GitRun> {
    if (!isCommitHash(hash)) throw new Error('잘못된 커밋입니다.')
    const full = (await must(root, ['rev-parse', '--verify', '--quiet', `${hash}^{commit}`], `커밋을 찾지 못했습니다: ${hash.slice(0, 8)}`)).trim()
    const range = await unpushedRange(root)
    if (range === null) throw new Error('원격 저장소가 없어 푸시 전 커밋을 구분할 수 없습니다.')
    // HEAD 에서 첫 부모를 따라 내려가는 줄 위의, 아직 푸시 안 된 커밋만 고를 수 있다
    const line = lines((await run(root, ['rev-list', '--first-parent', '-n', String(HASH_LIST_MAX), ...range, '--'])).stdout)
    if (!line.includes(full)) throw new Error('푸시 전 커밋이 아니거나 머지로 들어온 커밋이라 취소할 수 없습니다. 이미 푸시된 커밋은 취소하지 않습니다.')
    const parents = await parentsOf(root, full)
    if (parents.length === 0) throw new Error('첫 커밋(부모가 없는 커밋)은 취소할 수 없습니다.')
    return softReset(root, parents[0])
  }

  /** 푸시 전 커밋을 모두 취소한다: 추적 브랜치와 갈라진 지점까지 --soft */
  async function undoAllCommits(root: string): Promise<GitRun> {
    const up = await run(root, ['rev-parse', '--verify', '--quiet', '@{upstream}^{commit}'])
    if (up.code !== 0) throw new Error('추적 브랜치가 없어 어디까지 취소할지 정할 수 없습니다. 커밋을 골라 "여기까지 취소"를 써 주세요.')
    // 원격보다 뒤처져 있을 때 추적 브랜치의 끝으로 가면 받을 커밋까지 끌려오므로, 갈라진 지점으로 돌아간다
    const base = (await must(root, ['merge-base', 'HEAD', '@{upstream}'], '추적 브랜치와 갈라진 지점을 찾지 못했습니다.')).trim()
    if (!isCommitHash(base)) throw new Error('추적 브랜치와 갈라진 지점을 찾지 못했습니다.')
    return softReset(root, base)
  }

  async function runAction(root: string, action: GitAction, ctx?: GitActContext): Promise<GitRun> {
    const write = (args: string[], opt: GitRunOptions = {}): Promise<GitRun> => run(root, args, { write: true, ...opt })
    const hasHead = async (): Promise<boolean> => (await run(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])).code === 0
    switch (action.type) {
      case 'discard':
        if (!Array.isArray(action.paths)) throw new Error('잘못된 요청입니다.')
        assertPaths(action.paths)
        return discard(root, action.paths, ctx)
      case 'discardAll':
        return discard(root, null, ctx)
      case 'undoCommits':
        return undoCommits(root, action.hash)
      case 'undoAllCommits':
        return undoAllCommits(root)
      case 'stage':
        assertPaths(action.paths)
        return write(['--literal-pathspecs', 'add', '-A', '--', ...action.paths])
      case 'stageAll':
        return write(['add', '-A'])
      case 'unstage':
        assertPaths(action.paths)
        // 인덱스만 되돌린다(작업 폴더의 파일은 건드리지 않는다). 첫 커밋 전에는 HEAD 가 없어 인덱스에서 빼는 것으로 대신한다.
        return (await hasHead())
          ? write(['--literal-pathspecs', 'reset', '-q', 'HEAD', '--', ...action.paths])
          : write(['--literal-pathspecs', 'rm', '--cached', '-r', '-q', '--ignore-unmatch', '--', ...action.paths])
      case 'unstageAll':
        return (await hasHead())
          ? write(['reset', '-q', 'HEAD', '--', '.'])
          : write(['rm', '--cached', '-r', '-q', '--ignore-unmatch', '--', '.'])
      case 'commit': {
        const message = typeof action.message === 'string' ? action.message.trim() : ''
        if (message === '') throw new Error('커밋 메시지를 입력해 주세요.')
        return write(['commit', '-F', '-'], { input: `${message}\n`, timeoutMs: SLOW_TIMEOUT_MS })
      }
      case 'fetch':
        return write(['fetch'], { timeoutMs: SLOW_TIMEOUT_MS })
      case 'pull':
        return write(['pull', '--ff-only'], { timeoutMs: SLOW_TIMEOUT_MS })
      case 'push': {
        const up = await run(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'])
        if (up.code === 0) return write(['push'], { timeoutMs: SLOW_TIMEOUT_MS })
        // 추적 브랜치가 없으면 같은 이름으로 처음 올리고 추적을 건다
        const branch = (await run(root, ['branch', '--show-current'])).stdout.trim()
        if (branch === '') throw new Error('분리된 HEAD 에서는 푸시할 수 없습니다. 브랜치로 전환해 주세요.')
        const list = await remotes(root)
        const remote = list.includes('origin') ? 'origin' : list.length === 1 ? list[0] : ''
        if (remote === '') throw new Error(list.length === 0 ? '원격 저장소가 없습니다.' : '어느 원격으로 올릴지 정할 수 없습니다(origin 이 없습니다). 터미널에서 추적 브랜치를 지정해 주세요.')
        return write(['push', '--set-upstream', remote, `refs/heads/${branch}:refs/heads/${branch}`], { timeoutMs: SLOW_TIMEOUT_MS })
      }
      default:
        throw new Error('알 수 없는 동작입니다.')
    }
  }

  async function act(path: string, action: GitAction, ctx?: GitActContext): Promise<GitActionResult> {
    try {
      if (typeof action !== 'object' || action === null) throw new Error('잘못된 요청입니다.')
      const root = await rootOf(path)
      const key = root.toLowerCase()
      if (acting.has(key)) return { ok: false, error: '이 저장소에서 다른 git 동작이 진행 중입니다. 끝난 뒤에 다시 시도해 주세요.' }
      acting.add(key)
      try {
        const r = await runAction(root, action, ctx)
        // git 은 진행 상황과 결과 요약을 오류 출력으로도 내보낸다
        const text = summarizeStderr(`${r.stdout}\n${r.stderr}`, 12)
        return r.code === 0 ? { ok: true, output: text } : { ok: false, error: text === '' ? `git 이 코드 ${r.code} 로 끝났습니다.` : text }
      } finally {
        acting.delete(key)
      }
    } catch (e: unknown) {
      console.error('git 동작에 실패했습니다', e)
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }

  return { status, log, commit, diff, act }
}
