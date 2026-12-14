import { describe, expect, it } from 'vitest'
import { findShellExe, type ShellFindOptions } from '../src/main/shellPaths'

function opt(files: string[], over: Partial<ShellFindOptions> = {}): ShellFindOptions {
  return {
    pathDirs: ['C:\\tools'],
    programFiles: 'C:\\Program Files',
    systemRoot: 'C:\\Windows',
    comSpec: 'C:\\Windows\\System32\\cmd.exe',
    exists: (p) => files.includes(p),
    ...over
  }
}

describe('findShellExe', () => {
  it('PATH 에 pwsh.exe 가 있으면 그것을 쓴다', () => {
    expect(findShellExe('powershell', opt(['C:\\tools\\pwsh.exe']))).toBe('C:\\tools\\pwsh.exe')
  })
  it('PATH 에 없어도 기본 설치 위치의 pwsh.exe 를 찾는다', () => {
    const pwsh = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'
    expect(findShellExe('powershell', opt([pwsh]))).toBe(pwsh)
  })
  it('pwsh.exe 가 없으면 Windows PowerShell 을 쓴다', () => {
    expect(findShellExe('powershell', opt([]))).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  })
  it('cmd 는 ComSpec, 없으면 시스템 폴더의 cmd.exe', () => {
    expect(findShellExe('cmd', opt([], { comSpec: 'D:\\x\\cmd.exe' }))).toBe('D:\\x\\cmd.exe')
    expect(findShellExe('cmd', opt([], { comSpec: '' }))).toBe('C:\\Windows\\System32\\cmd.exe')
  })
})
