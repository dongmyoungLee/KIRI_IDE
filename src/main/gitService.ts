import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { BRANCH_REF_FORMAT, parseBranchRefs, type BranchOption } from '@shared/branchList'
import { GitMissingError, runGit } from './gitExec'

function run(gitExe: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(gitExe, args, { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => {
      if (err) reject(err)
      else resolve(stdout)
    })
  })
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * 업체 등록 창의 브랜치 후보(읽기 전용). 로컬에 있는 정보만 읽고 fetch 는 하지 않는다.
 * 등록 전이라 프로필에 없는 경로가 넘어오므로, 있는 폴더인지 먼저 확인하고 for-each-ref 만 실행한다.
 */
export async function listBranches(gitExe: string, repoPath: string): Promise<BranchOption[]> {
  if (gitExe.trim() === '') throw new GitMissingError('')
  const folder = repoPath.trim()
  if (folder === '' || !isDir(folder)) throw new Error(`폴더를 찾지 못했습니다: ${repoPath}`)
  const r = await runGit(gitExe, folder, ['for-each-ref', `--format=${BRANCH_REF_FORMAT}`, 'refs/heads', 'refs/remotes'], { timeoutMs: 15000 })
  if (r.code !== 0) {
    console.error('git for-each-ref 실패', r.stderr)
    throw new Error(`git 저장소가 아닙니다: ${repoPath}`)
  }
  return parseBranchRefs(r.stdout)
}

/** 저장소의 실제 현재 브랜치. 분리된 HEAD 면 '', 읽을 수 없으면(저장소 아님, git 미설정 등) null */
export async function currentBranch(gitExe: string, repoPath: string): Promise<string | null> {
  if (gitExe.trim() === '' || repoPath.trim() === '' || !existsSync(repoPath)) return null
  try {
    return (await run(gitExe, ['-C', repoPath, 'branch', '--show-current'])).trim()
  } catch (e: unknown) {
    console.error(`현재 브랜치를 읽지 못했습니다: ${repoPath}`, e)
    return null
  }
}
