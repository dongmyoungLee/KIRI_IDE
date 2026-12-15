import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { win32 } from 'node:path'
import { ENV_NATIVE_DIR } from '@shared/claudeInstall'
import { splitCommand } from '@shared/todo'
import { findCommand } from './todoExec'

/**
 * Claude Code 공식 네이티브 설치 폴더(%USERPROFILE%\.local\bin). 설치 프로그램은 이 폴더를 "사용자" PATH 에 넣으므로,
 * 설치 전부터 떠 있던 앱의 PATH 에는 없다. KIRI_CLAUDE_NATIVE_DIR 은 테스트·검증 전용 재정의다.
 */
export function nativeBinDir(env: Record<string, string | undefined>, home: string = homedir()): string {
  const override = (env[ENV_NATIVE_DIR] ?? '').trim()
  return override !== '' ? win32.resolve(override) : win32.join(home, '.local', 'bin')
}

/** 환경에서 PATH 의 실제 키 이름(Windows 는 보통 "Path") */
export function pathKey(env: Record<string, string | undefined>): string {
  return Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
}

export function pathDirsOf(env: Record<string, string | undefined>): string[] {
  return (env[pathKey(env)] ?? '').split(';').map((d) => d.trim()).filter((d) => d !== '')
}

export function pathExtsOf(env: Record<string, string | undefined>): string[] {
  const raw = Object.entries(env).find(([k]) => k.toUpperCase() === 'PATHEXT')?.[1] ?? '.COM;.EXE;.BAT;.CMD'
  return raw.split(';').map((e) => e.trim()).filter((e) => e !== '')
}

function sameDir(a: string, b: string): boolean {
  const norm = (p: string): string => p.replace(/[\\/]+$/, '').toLowerCase()
  return norm(a) === norm(b)
}

/** 폴더를 PATH 맨 앞에 덧붙인다(이미 있으면 그대로). 바꿨으면 true */
export function prependPath(env: Record<string, string | undefined>, dir: string): boolean {
  const key = pathKey(env)
  const dirs = pathDirsOf(env)
  if (dir === '' || dirs.some((d) => sameDir(d, dir))) return false
  env[key] = [dir, ...dirs].join(';')
  return true
}

export interface ClaudeLocation {
  /** 찾은 실행 파일(못 찾았으면 '') */
  path: string
  /** PATH 에는 없고 네이티브 설치 폴더에서 찾았을 때 그 폴더(PATH 에 덧붙일 것). 아니면 '' */
  addDir: string
}

export interface LocateOptions {
  pathDirs: string[]
  exts: string[]
  /** 네이티브 설치 폴더. 보지 않으려면 '' */
  nativeDir: string
  exists: (p: string) => boolean
}

/**
 * 설정의 Claude 실행 명령어가 가리키는 실행 파일을 찾는다: 먼저 PATH, 없으면(이름만 적은 명령일 때) 네이티브 설치 폴더.
 * 파일이 있는지만 본다(실행하지 않는다).
 */
export function locateClaude(command: string, opt: LocateOptions): ClaudeLocation {
  const first = splitCommand(command)[0] ?? ''
  if (first === '') return { path: '', addDir: '' }
  const hit = findCommand(first, { pathDirs: opt.pathDirs, exts: opt.exts, exists: opt.exists })
  if (hit !== '') return { path: hit, addDir: '' }
  // 경로를 직접 적은 명령은 그 자리만 본다
  if (opt.nativeDir === '' || /[\\/]/.test(first) || /^[A-Za-z]:/.test(first)) return { path: '', addDir: '' }
  const native = findCommand(first, { pathDirs: [opt.nativeDir], exts: opt.exts, exists: opt.exists })
  return native !== '' ? { path: native, addDir: opt.nativeDir } : { path: '', addDir: '' }
}

/** 지금 환경에서 찾는다 */
export function locateIn(env: Record<string, string | undefined>, command: string): ClaudeLocation {
  return locateClaude(command, { pathDirs: pathDirsOf(env), exts: pathExtsOf(env), nativeDir: nativeBinDir(env), exists: existsSync })
}

/** Git for Windows 가 있는지: 설정에 적힌 git, PATH, 기본 설치 위치 */
export function gitPresent(env: Record<string, string | undefined>, configured: string, exists: (p: string) => boolean = existsSync): boolean {
  if (configured.trim() !== '' && exists(configured.trim())) return true
  if (findCommand('git', { pathDirs: pathDirsOf(env), exts: pathExtsOf(env), exists }) !== '') return true
  const programFiles = Object.entries(env).find(([k]) => k.toUpperCase() === 'PROGRAMFILES')?.[1] ?? 'C:\\Program Files'
  return exists(win32.join(programFiles, 'Git', 'cmd', 'git.exe'))
}
