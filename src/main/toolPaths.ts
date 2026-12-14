import { existsSync, readdirSync } from 'node:fs'
import { win32 } from 'node:path'

export interface FindOptions { pathDirs: string[]; extraDirs: string[]; exists: (p: string) => boolean }

export function findTool(name: string, opt: FindOptions): string {
  for (const dir of [...opt.pathDirs, ...opt.extraDirs]) {
    const candidate = win32.join(dir, `${name}.exe`)
    if (opt.exists(candidate)) return candidate
  }
  return ''
}

/** C:\Program Files\MySQL 아래의 "MySQL Server x.y\bin" 폴더들 */
export function mysqlInstallDirs(root = 'C:\\Program Files\\MySQL'): string[] {
  try {
    return readdirSync(root).filter((n) => n.startsWith('MySQL Server')).sort().reverse().map((n) => win32.join(root, n, 'bin'))
  } catch {
    return []
  }
}

export function detectTools(): { mysql: string; mysqldump: string; git: string } {
  const pathDirs = (process.env.PATH ?? '').split(';').filter(Boolean)
  const opt: FindOptions = { pathDirs, extraDirs: mysqlInstallDirs(), exists: existsSync }
  return { mysql: findTool('mysql', opt), mysqldump: findTool('mysqldump', opt), git: findTool('git', opt) }
}
