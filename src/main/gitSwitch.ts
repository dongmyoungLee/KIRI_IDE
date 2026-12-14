import { execFile } from 'node:child_process'
import { lstatSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { parseStashLabel, parseStashList, summarizeStderr, type StashEntry } from '@shared/switch'
import { literalDir, matchesRuntime, normalizePatterns, parseAlreadyExists } from '@shared/runtimeFiles'

/**
 * 보관분을 꺼낸 결과. 충돌이 나면 보관분은 지워지지 않고 남는다.
 * cleaned: 함께 치운 런타임 파일 수, recovered: 런타임 파일 충돌을 풀고 꺼냈으면 true
 */
export type PopResult = { ok: true; cleaned?: number; recovered?: boolean } | { ok: false; conflicts: string[]; message: string }

/** 런타임 파일을 치운 결과(저장소 루트 기준 경로). failed: 휴지통으로 옮기지 못해 건너뛴 파일 */
export interface CleanResult { removed: string[]; failed: string[] }

/** 예전에 꺼내다 막혀 남은 그 업체의 보관분을 정리한 결과 */
export interface SettleResult {
  /** 이미 반영돼 있어 남은 새 파일만 되살리고 지운 보관분 수 */
  settled: number
  /** 정리하지 못하고 남겨 둔 보관분 제목 */
  left: string[]
  cleaned: number
}

/** 파일을 휴지통으로 보내는 함수(Electron 의 shell.trashItem). 테스트에서는 가짜를 넣는다 */
export type TrashFn = (path: string) => Promise<void>

/** 전환할 때 버리는 파일의 패턴과 치우는 방법 */
export interface RuntimeCleanup {
  patterns(): string[]
  trash: TrashFn
}

/** 전환에 쓰는 git 동작. 지휘자는 이 인터페이스만 알고, 테스트에서는 가짜를 넣는다. */
export interface GitOps {
  /** 현재 브랜치. 분리된 HEAD 면 '' */
  currentBranch(repo: string): Promise<string>
  headHash(repo: string): Promise<string>
  /** 커밋 안 된 변경(새 파일 포함) 수 */
  dirtyCount(repo: string): Promise<number>
  /** 새 파일까지 보관하고 그 보관분의 해시를 돌려준다. 보관할 것이 없으면 null */
  stashPush(repo: string, label: string): Promise<string | null>
  stashList(repo: string): Promise<StashEntry[]>
  /**
   * 보관분을 꺼낸다. 꺼내기 전에 보관분에 든 런타임 파일과 같은 이름의 (추적 안 되는) 파일이 작업 폴더에 있으면 치우고,
   * 꺼낸 뒤에는 보관분에서 되살아난 낡은 런타임 파일을 치운다. "already exists, no checkout" 으로 막혔고 막은 파일이
   * 모두 런타임 파일이면 그 파일을 치우고 한 번 더 시도한다.
   */
  stashPop(repo: string, hash: string): Promise<PopResult>
  /** 저장소 루트 기준 패턴에 맞고 Git 이 추적하지 않는 파일(untracked·ignored)을 휴지통으로 보낸다. 추적 중인 파일과 폴더는 건드리지 않는다 */
  cleanRuntime(repo: string): Promise<CleanResult>
  /**
   * 그 업체 이름표가 붙은 보관분 중, 추적 파일 변경이 이미 작업 폴더에 반영돼 있는 것(예전에 꺼내다 새 파일에서 막힌 것)을 정리한다:
   * 작업 폴더에 없는 새 파일만 되살리고(런타임 파일 제외) 보관분을 지운다. 반영됐는지 확인할 수 없으면 그대로 남긴다.
   */
  settleStale(repo: string, client: string): Promise<SettleResult>
  /** 브랜치로 전환한다. 로컬에 없고 origin 에 있으면 추적 브랜치를 만든다(tracked). */
  checkout(repo: string, branch: string): Promise<'switched' | 'tracked'>
  /** 되돌리기용: 브랜치 이름이나 커밋으로 돌아간다 */
  checkoutRef(repo: string, ref: string, detached: boolean): Promise<void>
}

const GIT_TIMEOUT_MS = 120000

interface GitResult { code: number; stdout: string; stderr: string }

/** git 을 실행한다. 종료 코드가 0 이 아니어도 던지지 않는다(실행 자체를 못 하면 던진다). */
function git(gitExe: string, repo: string, args: string[]): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    try {
      execFile(
        gitExe,
        ['-C', repo, '-c', 'core.quotepath=false', ...args],
        { windowsHide: true, timeout: GIT_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
        (err, stdout, stderr) => {
          if (!err) return resolve({ code: 0, stdout, stderr })
          const e = err as NodeJS.ErrnoException & { killed?: boolean }
          if (e.code === 'ENOENT') return reject(new Error(`git 을 실행하지 못했습니다: ${gitExe}`))
          if (e.killed === true) return reject(new Error(`git ${args[0]} 이 ${GIT_TIMEOUT_MS / 1000}초 안에 끝나지 않았습니다.`))
          resolve({ code: typeof e.code === 'number' ? e.code : 1, stdout, stderr })
        }
      )
    } catch (e: unknown) {
      reject(e instanceof Error ? e : new Error(String(e)))
    }
  })
}

const EMPTY_CLEAN: CleanResult = { removed: [], failed: [] }
/** 경로를 한 번에 너무 많이 넘기지 않는다(명령줄 길이) */
const PATH_CHUNK = 100

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}
const splitZ = (s: string): string[] => s.split('\u0000').filter((p) => p !== '')
/** 파일 이름의 * ? [ 같은 글자를 pathspec 무늬로 읽지 않게 한다 */
const lit = (p: string): string => `:(literal)${p}`

/** 저장소 안의 보통 파일인지(폴더·링크·저장소 밖은 아니다) */
function isRepoFile(repo: string, rel: string): boolean {
  const root = resolve(repo)
  const abs = resolve(root, rel)
  const r = relative(root, abs)
  if (r === '' || r.startsWith('..') || isAbsolute(r)) return false
  try {
    return lstatSync(abs).isFile()
  } catch {
    return false
  }
}

/**
 * 실제 git 실행 파일을 부르는 구현.
 * cleanup 을 주면 전환에서 런타임 파일(설정의 "전환할 때 버리는 파일")을 치운다. 주지 않으면 치우지 않는다.
 */
export function createGitOps(getGitExe: () => string, cleanup?: RuntimeCleanup): GitOps {
  const run = (repo: string, args: string[]): Promise<GitResult> => {
    const exe = getGitExe().trim()
    if (exe === '') return Promise.reject(new Error('git 실행 파일 경로가 설정되지 않았습니다. 설정에서 지정해 주세요.'))
    return git(exe, repo, args)
  }
  /** 실패하면 오류 출력을 붙여 던진다 */
  const must = async (repo: string, args: string[], what: string): Promise<string> => {
    const r = await run(repo, args)
    if (r.code !== 0) throw new Error(`${what}\n${summarizeStderr(r.stderr || r.stdout)}`.trim())
    return r.stdout
  }
  const hasRef = async (repo: string, ref: string): Promise<boolean> =>
    (await run(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).code === 0

  const patterns = (): string[] => {
    if (!cleanup) return []
    try {
      return normalizePatterns(cleanup.patterns())
    } catch (e: unknown) {
      console.error('전환할 때 버리는 파일 목록을 읽지 못했습니다', e)
      return []
    }
  }

  /** 그 경로들 중 Git 이 추적하는 것 */
  async function trackedOf(repo: string, paths: string[]): Promise<Set<string>> {
    const out = new Set<string>()
    for (const part of chunks(paths, PATH_CHUNK)) {
      const listed = await must(repo, ['ls-files', '-z', '--', ...part.map(lit)], `추적 중인 파일을 확인하지 못했습니다: ${repo}`)
      for (const p of splitZ(listed)) out.add(p)
    }
    return out
  }

  /** 후보 중 패턴에 맞고, Git 이 추적하지 않고, 실제로 있는 보통 파일만 휴지통으로 보낸다. 실패한 파일은 건너뛴다 */
  async function cleanPaths(repo: string, candidates: string[]): Promise<CleanResult> {
    const pats = patterns()
    if (!cleanup || pats.length === 0) return EMPTY_CLEAN
    const matched = [...new Set(candidates)].filter((p) => matchesRuntime(p, pats) && isRepoFile(repo, p))
    if (matched.length === 0) return EMPTY_CLEAN
    const tracked = await trackedOf(repo, matched)
    const removed: string[] = []
    const failed: string[] = []
    for (const p of matched) {
      if (tracked.has(p)) continue
      try {
        await cleanup.trash(resolve(repo, p))
        removed.push(p)
      } catch (e: unknown) {
        console.error(`런타임 파일을 휴지통으로 옮기지 못했습니다: ${join(repo, p)}`, e)
        failed.push(p)
      }
    }
    return { removed, failed }
  }

  /** 보관분에 든 추적 안 되던 파일(세 번째 부모)과 그 내용의 해시. 없으면 [] */
  async function untrackedBlobs(repo: string, hash: string): Promise<{ path: string; blob: string }[]> {
    if (!(await hasRef(repo, `${hash}^3`))) return []
    const out: { path: string; blob: string }[] = []
    for (const line of splitZ(await must(repo, ['ls-tree', '-r', '-z', `${hash}^3`], `보관분의 새 파일 목록을 읽지 못했습니다: ${repo}`))) {
      const m = /^\d+ \w+ ([0-9a-f]+)\t(.+)$/s.exec(line)
      if (m) out.push({ path: m[2], blob: m[1] })
    }
    return out
  }
  async function untrackedOf(repo: string, hash: string): Promise<string[]> {
    return (await untrackedBlobs(repo, hash)).map((b) => b.path)
  }
  /** 작업 폴더 파일들의 내용 해시(git 이 저장할 때와 같은 변환을 거친다) */
  async function worktreeBlobs(repo: string, paths: string[]): Promise<string[]> {
    const out: string[] = []
    for (const part of chunks(paths, PATH_CHUNK)) {
      const listed = await must(repo, ['hash-object', '--', ...part], `파일 내용을 확인하지 못했습니다: ${repo}`)
      out.push(...listed.split(/\r?\n/).filter((l) => l !== ''))
    }
    return out
  }

  /**
   * 보관분의 추적 파일 변경이 이미 작업 폴더에 들어 있는지. 내용이 같거나, 그 뒤 더 고쳤어도 보관분의 변경을 거꾸로 적용할 수 있으면 들어 있는 것.
   * 확인하지 못하면 false(손대지 않는다).
   */
  async function trackedApplied(repo: string, hash: string): Promise<boolean> {
    const names = splitZ(await must(repo, ['diff', '--name-only', '-z', `${hash}^1`, hash], `보관분을 읽지 못했습니다: ${repo}`))
    if (names.length === 0) return true
    let same = true
    for (const part of chunks(names, PATH_CHUNK)) {
      if ((await run(repo, ['diff', '--quiet', hash, '--', ...part.map(lit)])).code !== 0) same = false
    }
    if (same) return true
    const patch = await run(repo, ['diff', '--binary', `${hash}^1`, hash])
    if (patch.code !== 0 || patch.stdout === '') return false
    const dir = mkdtempSync(join(tmpdir(), 'kiri-stash-'))
    try {
      const file = join(dir, 'stash.diff')
      writeFileSync(file, patch.stdout, 'utf8')
      return (await run(repo, ['apply', '-R', '--check', file])).code === 0
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch (e: unknown) {
        console.error(`임시 파일을 지우지 못했습니다: ${dir}`, e)
      }
    }
  }

  /**
   * 추적 파일 변경이 이미 반영된 보관분을 마무리한다: 작업 폴더에 없는 새 파일만 되살리고(런타임 파일은 되살리지 않는다) 보관분을 지운다.
   * 되살릴 새 파일이 이미 작업 폴더에 있으면 내용이 같을 때만 그대로 두고, 다르면 어느 쪽이 맞는지 알 수 없으므로 손대지 않는다.
   */
  async function settleOne(repo: string, hash: string): Promise<{ ok: boolean; skipped: number }> {
    if (!(await trackedApplied(repo, hash))) return { ok: false, skipped: 0 }
    const pats = patterns()
    const files = await untrackedBlobs(repo, hash)
    const keep = files.filter((f) => !matchesRuntime(f.path, pats))
    const present = keep.filter((f) => isRepoFile(repo, f.path))
    if (present.length > 0) {
      const now = await worktreeBlobs(repo, present.map((f) => f.path))
      if (present.some((f, i) => now[i] !== f.blob)) return { ok: false, skipped: 0 }
    }
    const want = keep.filter((f) => !present.includes(f)).map((f) => f.path)
    for (const part of chunks(want, PATH_CHUNK)) {
      await must(repo, ['restore', `--source=${hash}^3`, '--worktree', '--', ...part.map(lit)], `보관분의 새 파일을 되살리지 못했습니다: ${repo}`)
    }
    const entry = (await ops.stashList(repo)).find((e) => e.hash === hash)
    if (entry) await must(repo, ['stash', 'drop', `stash@{${entry.index}}`], `보관분을 지우지 못했습니다: ${repo}`)
    return { ok: true, skipped: files.length - keep.length }
  }

  async function popFailure(repo: string, r: GitResult): Promise<{ ok: false; conflicts: string[]; message: string }> {
    const unmerged = await run(repo, ['diff', '--name-only', '--diff-filter=U', '-z'])
    const conflicts = unmerged.code === 0 ? splitZ(unmerged.stdout) : []
    return { ok: false, conflicts, message: summarizeStderr(r.stderr || r.stdout) }
  }

  const ops: GitOps = {
    async currentBranch(repo) {
      return (await must(repo, ['branch', '--show-current'], `git 저장소를 읽지 못했습니다: ${repo}`)).trim()
    },

    async headHash(repo) {
      return (await must(repo, ['rev-parse', 'HEAD'], `현재 커밋을 읽지 못했습니다: ${repo}`)).trim()
    },

    async dirtyCount(repo) {
      const out = await must(repo, ['status', '--porcelain=v1', '-z'], `변경 사항을 읽지 못했습니다: ${repo}`)
      const parts = out.split('\u0000').filter((p) => p !== '')
      let count = 0
      for (let i = 0; i < parts.length; i++) {
        count++
        // 이름 바꿈·복사는 원래 경로가 한 칸 더 따라온다
        if (parts[i][0] === 'R' || parts[i][0] === 'C') i++
      }
      return count
    },

    async stashPush(repo, label) {
      if ((await ops.dirtyCount(repo)) === 0) return null
      await must(repo, ['stash', 'push', '--include-untracked', '-m', label], `수정사항을 보관하지 못했습니다: ${repo}`)
      const top = (await ops.stashList(repo))[0]
      if (!top || !top.subject.endsWith(label)) throw new Error(`수정사항을 보관했는지 확인하지 못했습니다: ${repo}`)
      return top.hash
    },

    async stashList(repo) {
      return parseStashList(await must(repo, ['stash', 'list', '--format=%gd%x09%H%x09%gs'], `보관 목록을 읽지 못했습니다: ${repo}`))
    },

    async stashPop(repo, hash) {
      const entry = (await ops.stashList(repo)).find((e) => e.hash === hash)
      if (!entry) return { ok: false, conflicts: [], message: '보관분을 찾지 못했습니다.' }
      // 보관분에 든 런타임 파일과 같은 이름의 파일을 서버가 다시 만들어 두었으면 먼저 치운다(꺼내기가 막히지 않게)
      const stashed = cleanup ? (await untrackedOf(repo, hash)).filter((p) => matchesRuntime(p, patterns())) : []
      let cleaned = (await cleanPaths(repo, stashed)).removed.length
      const r = await run(repo, ['stash', 'pop', `stash@{${entry.index}}`])
      if (r.code === 0) {
        // 보관분에서 되살아난 것은 보관 시점의 낡은 버퍼이므로 치운다
        cleaned += (await cleanPaths(repo, stashed)).removed.length
        return cleaned > 0 ? { ok: true, cleaned } : { ok: true }
      }
      const failure = await popFailure(repo, r)
      // 실패한 꺼내기도 새 파일을 먼저 되살렸을 수 있다(낡은 버퍼): 마무리한 뒤 다시 치운다. 되살리지 않은 런타임 파일도 치운 것으로 센다
      const afterSettle = async (skipped: number): Promise<number> => Math.max(skipped, (await cleanPaths(repo, stashed)).removed.length)
      // 병합 충돌(되돌릴 것이 작업 폴더에 남는다)은 손대지 않는다
      if (failure.conflicts.length > 0 || !cleanup) return failure

      // 런타임 파일 때문에 새 파일을 되살리지 못했으면: 그 파일을 치우고 한 번 더 시도한다
      const blocked = parseAlreadyExists(`${r.stderr}\n${r.stdout}`)
      if (blocked.length > 0) {
        if (!blocked.every((p) => matchesRuntime(p, patterns()))) return failure
        const c = await cleanPaths(repo, blocked)
        cleaned += c.removed.length
        if (c.removed.length < blocked.length) return failure
        // git 은 추적 파일 변경을 먼저 반영하고 새 파일에서 멈춘다: 반영돼 있으면 남은 새 파일만 되살리고 보관분을 지운다
        const settled = await settleOne(repo, hash)
        if (settled.ok) return { ok: true, cleaned: cleaned + (await afterSettle(settled.skipped)), recovered: true }
        const again = (await ops.stashList(repo)).find((e) => e.hash === hash)
        if (!again) return failure
        const r2 = await run(repo, ['stash', 'pop', `stash@{${again.index}}`])
        if (r2.code !== 0) return popFailure(repo, r2)
        cleaned += (await cleanPaths(repo, stashed)).removed.length
        return { ok: true, cleaned, recovered: true }
      }
      // 예전에 꺼내다 막힌 보관분: 추적 파일 변경은 이미 작업 폴더에 있어 다시 꺼낼 수 없다. 반영돼 있으면 새 파일만 되살리고 지운다
      try {
        const settled = await settleOne(repo, hash)
        if (settled.ok) return { ok: true, cleaned: cleaned + (await afterSettle(settled.skipped)), recovered: true }
      } catch (e: unknown) {
        console.error(`남은 보관분을 정리하지 못했습니다: ${repo}`, e)
      }
      return failure
    },

    async cleanRuntime(repo) {
      const pats = patterns()
      if (!cleanup || pats.length === 0) return EMPTY_CLEAN
      // 와일드카드 앞의 폴더로 찾을 범위를 좁힌다. --exclude-standard 를 주지 않아 무시(.gitignore)된 파일도 나온다
      const dirs = [...new Set(pats.map(literalDir))]
      const spec = dirs.includes('') ? [] : dirs.map(lit)
      const listed = await must(repo, ['ls-files', '--others', '-z', '--', ...spec], `추적 안 되는 파일을 읽지 못했습니다: ${repo}`)
      return cleanPaths(repo, splitZ(listed))
    },

    async settleStale(repo, client) {
      const out: SettleResult = { settled: 0, left: [], cleaned: 0 }
      if (client === '') return out
      const mine = (await ops.stashList(repo)).filter((e) => parseStashLabel(e.subject)?.client === client)
      for (const e of mine) {
        try {
          const r = await settleOne(repo, e.hash)
          if (r.ok) {
            out.settled++
            out.cleaned += r.skipped
          } else {
            out.left.push(e.subject)
          }
        } catch (err: unknown) {
          console.error(`남은 보관분을 정리하지 못했습니다: ${repo}`, err)
          out.left.push(e.subject)
        }
      }
      return out
    },

    async checkout(repo, branch) {
      if (branch.trim() === '' || branch.startsWith('-')) throw new Error(`브랜치 이름이 올바르지 않습니다: ${branch}`)
      if (await hasRef(repo, `refs/heads/${branch}`)) {
        await must(repo, ['checkout', branch, '--'], `${branch} 브랜치로 전환하지 못했습니다: ${repo}`)
        return 'switched'
      }
      if (await hasRef(repo, `refs/remotes/origin/${branch}`)) {
        await must(repo, ['checkout', '-b', branch, '--track', `origin/${branch}`], `${branch} 추적 브랜치를 만들지 못했습니다: ${repo}`)
        return 'tracked'
      }
      throw new Error(`${branch} 브랜치를 찾지 못했습니다(로컬과 origin 모두 없음): ${repo}`)
    },

    async checkoutRef(repo, ref, detached) {
      const args = detached ? ['checkout', '--detach', ref] : ['checkout', ref, '--']
      await must(repo, args, `${detached ? ref.slice(0, 8) : ref} (으)로 되돌리지 못했습니다: ${repo}`)
    }
  }
  return ops
}
