import { describe, it, expect } from 'vitest'
import { findTool } from '../src/main/toolPaths'

const exists = (set: string[]) => (p: string) => set.includes(p)

describe('findTool', () => {
  it('PATH 에 있으면 그 경로', () => {
    const r = findTool('git', { pathDirs: ['C:\\Git\\cmd'], extraDirs: [], exists: exists(['C:\\Git\\cmd\\git.exe']) })
    expect(r).toBe('C:\\Git\\cmd\\git.exe')
  })
  it('PATH 에 없으면 추가 폴더에서 찾는다', () => {
    const dir = 'C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin'
    const r = findTool('mysql', { pathDirs: ['C:\\x'], extraDirs: [dir], exists: exists([dir + '\\mysql.exe']) })
    expect(r).toBe(dir + '\\mysql.exe')
  })
  it('어디에도 없으면 빈 문자열', () => {
    expect(findTool('mysqldump', { pathDirs: [], extraDirs: [], exists: () => false })).toBe('')
  })
})
