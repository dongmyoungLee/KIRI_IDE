import { existsSync } from 'node:fs'
import { win32 } from 'node:path'
import type { ShellKind } from '@shared/terminal'
import { findTool } from './toolPaths'

export interface ShellFindOptions {
  pathDirs: string[]
  programFiles: string
  systemRoot: string
  comSpec: string
  exists: (p: string) => boolean
}

/** 셸 실행 파일 경로. PowerShell 은 pwsh.exe(7 이상)가 있으면 그것을, 없으면 Windows PowerShell 을 쓴다. */
export function findShellExe(shell: ShellKind, opt: ShellFindOptions): string {
  if (shell === 'cmd') return opt.comSpec !== '' ? opt.comSpec : win32.join(opt.systemRoot, 'System32', 'cmd.exe')
  const pwsh = findTool('pwsh', {
    pathDirs: opt.pathDirs,
    extraDirs: [win32.join(opt.programFiles, 'PowerShell', '7')],
    exists: opt.exists
  })
  return pwsh !== '' ? pwsh : win32.join(opt.systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

export function detectShellExe(shell: ShellKind): string {
  return findShellExe(shell, {
    pathDirs: (process.env.PATH ?? '').split(';').filter(Boolean),
    programFiles: process.env.ProgramFiles ?? 'C:\\Program Files',
    systemRoot: process.env.SystemRoot ?? 'C:\\Windows',
    comSpec: process.env.ComSpec ?? '',
    exists: existsSync
  })
}
