import { copyFileSync, constants, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { isSessionId, planAccountHome, type PathKind } from '@shared/claudeAccount'

/**
 * Claude Code 의 기본 설정 폴더(~/.claude). 앱은 이 폴더를 읽기만 한다(계정 폴더의 정션이 가리키는 곳).
 * KIRI_CLAUDE_HOME 은 테스트·검증 전용 재정의다: 실제 ~/.claude 를 건드리지 않고 가짜 폴더로 확인할 때만 쓴다.
 * 재정의가 있으면 기본 계정도 그 폴더를 CLAUDE_CONFIG_DIR 로 받는다.
 */
export function claudeBaseDir(env: Record<string, string | undefined> = process.env, home: string = homedir()): { dir: string; overridden: boolean } {
  const override = (env.KIRI_CLAUDE_HOME ?? '').trim()
  return override !== '' ? { dir: resolve(override), overridden: true } : { dir: join(home, '.claude'), overridden: false }
}

/** 그 경로에 무엇이 있는지(링크는 따라가지 않는다. 정션은 폴더로 본다) */
export function pathKind(path: string): PathKind {
  try {
    const st = lstatSync(path)
    return st.isDirectory() || st.isSymbolicLink() ? 'dir' : 'file'
  } catch {
    return 'none'
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child))
  return rel === '' || (!rel.startsWith('..') && !/^[A-Za-z]:/.test(rel))
}

export interface HomeReport {
  /** 만든 항목 */
  made: string[]
  /** 만들지 못한 항목과 사유(그 항목 없이 진행한다) */
  failed: { name: string; error: string }[]
  /** 기본 폴더에 없어 건너뛴 항목 */
  missing: string[]
  /** 대화 기록(projects)을 기본 폴더와 함께 쓰게 됐는지 */
  projectsShared: boolean
}

/**
 * 계정 폴더(home)를 준비한다: 공유 폴더는 기본 폴더(baseDir)를 가리키는 정션, history.jsonl 은 하드 링크, 설정 파일은 복사.
 * 기본 폴더 안에는 아무것도 만들거나 고치지 않는다. 자격 증명 파일(.credentials.json, .claude.json)은 다루지 않는다:
 * 로그인은 사용자가 이 폴더를 CLAUDE_CONFIG_DIR 로 받은 Claude Code 에 직접 한다.
 */
export function prepareAccountHome(baseDir: string, home: string): HomeReport {
  if (isInside(baseDir, home)) throw new Error('계정 폴더를 기본 폴더 안에 만들 수 없습니다.')
  mkdirSync(home, { recursive: true })
  const plan = planAccountHome(baseDir, home, pathKind)
  const report: HomeReport = { made: [], failed: [], missing: plan.missing, projectsShared: plan.projectsShared }
  for (const step of plan.steps) {
    try {
      if (step.op === 'junction') symlinkSync(step.from, step.to, 'junction')
      else if (step.op === 'hardlink') linkSync(step.from, step.to)
      else copyFileSync(step.from, step.to, constants.COPYFILE_EXCL)
      report.made.push(step.name)
    } catch (e: unknown) {
      console.error(`계정 폴더 항목을 만들지 못했습니다(${step.op} ${step.name})`, e)
      report.failed.push({ name: step.name, error: message(e) })
      if (step.name === 'projects') report.projectsShared = false
    }
  }
  return report
}

/**
 * 그 설정 폴더의 settings.json 에 적힌 사용자의 상태 표시줄 명령. 읽기만 한다(없거나 읽을 수 없으면 '').
 * settings.json 은 자격 증명이 아니다. 자격 증명 파일은 어디서도 읽지 않는다.
 */
export function readStatusLineCommand(configDir: string): string {
  try {
    const data: unknown = JSON.parse(readFileSync(join(configDir, 'settings.json'), 'utf8'))
    if (typeof data !== 'object' || data === null) return ''
    const line = (data as { statusLine?: unknown }).statusLine
    if (typeof line !== 'object' || line === null) return ''
    const command = (line as { command?: unknown }).command
    return typeof command === 'string' ? command.trim() : ''
  } catch {
    return ''
  }
}

/**
 * 그 세션의 대화 파일이 이미 있는지(파일 이름만 본다. 내용은 읽지 않는다).
 * Claude Code 는 첫 메시지를 보낸 뒤에야 대화 파일을 만들므로, 없으면 --resume 대신 같은 ID 로 새로 연다.
 */
export function sessionExists(configDir: string, sessionId: string): boolean {
  if (!isSessionId(sessionId)) return false
  try {
    const projects = join(configDir, 'projects')
    for (const entry of readdirSync(projects, { withFileTypes: true })) {
      if (!entry.isFile() && existsSync(join(projects, entry.name, `${sessionId}.jsonl`))) return true
    }
  } catch {
    return false
  }
  return false
}
