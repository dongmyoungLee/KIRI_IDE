import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { clientDataDir, clientSubdir, defaultClientsDir, defaultDataDir, defaultDirsPatch } from '../src/main/clientData'
import { defaultDumpDir, workDir } from '../src/main/dbPaths'
import { clientFolderName, validateClientName } from '../src/shared/clientName'

describe('업체 폴더', () => {
  it('업체 자료는 모두 {데이터 폴더}\\{업체} 아래에 모인다', () => {
    expect(clientDataDir('D:\\data', 'A업체')).toBe(join('D:\\data', 'A업체'))
    expect(defaultDumpDir('D:\\data', 'A업체')).toBe(join('D:\\data', 'A업체', 'db'))
    expect(workDir('D:\\data', 'A업체')).toBe(join('D:\\data', 'A업체', 'db-work'))
    expect(clientSubdir('D:\\data', 'A업체', 'builds')).toBe(join('D:\\data', 'A업체', 'builds'))
    expect(clientSubdir('D:\\data', 'A업체', 'discarded')).toBe(join('D:\\data', 'A업체', 'discarded'))
    expect(clientSubdir('D:\\data', 'A업체', 'claude')).toBe(join('D:\\data', 'A업체', 'claude'))
  })
  it('데이터 폴더가 미설정이면 빈 문자열', () => {
    expect(clientDataDir('', 'A업체')).toBe('')
    expect(clientSubdir('  ', 'A업체', 'builds')).toBe('')
    expect(defaultDumpDir('', 'A업체')).toBe('')
  })
  it('폴더 이름 규칙: 쓸 수 있는 이름은 그대로, 경로를 벗어나는 글자만 _ 로', () => {
    expect(clientFolderName('A업체')).toBe('A업체')
    expect(clientFolderName('가나다(동탄) 2')).toBe('가나다(동탄) 2')
    expect(clientFolderName('a/b\\c:d*e?f"g<h>i|j')).toBe('a_b_c_d_e_f_g_h_i_j')
    expect(clientFolderName('..')).toBe('_')
    expect(clientFolderName('')).toBe('_')
  })
  it('앱이 데이터 폴더에 쓰는 이름은 업체 이름으로 쓸 수 없다', () => {
    expect(validateClientName('clients')).not.toBe('')
    expect(validateClientName('Builds')).not.toBe('')
    expect(validateClientName('todo-logs')).not.toBe('')
    expect(validateClientName('A업체')).toBe('')
  })
})

describe('기본 폴더', () => {
  const docs = 'C:\\Users\\me\\Documents'
  it('비어 있으면 문서\\KIRI IDE 와 그 아래 clients', () => {
    expect(defaultDataDir(docs)).toBe(join(docs, 'KIRI IDE'))
    expect(defaultDirsPatch({ dataDir: '', obsidianClientsDir: '' }, docs))
      .toEqual({ dataDir: join(docs, 'KIRI IDE'), obsidianClientsDir: join(docs, 'KIRI IDE', 'clients') })
  })
  it('이미 적힌 값은 건드리지 않는다', () => {
    expect(defaultDirsPatch({ dataDir: 'D:\\data', obsidianClientsDir: 'D:\\vault\\업체' }, docs)).toBeNull()
    expect(defaultDirsPatch({ dataDir: 'D:\\data', obsidianClientsDir: '' }, docs)).toEqual({ obsidianClientsDir: defaultClientsDir('D:\\data') })
    expect(defaultDirsPatch({ dataDir: '', obsidianClientsDir: 'D:\\vault\\업체' }, docs)).toEqual({ dataDir: join(docs, 'KIRI IDE') })
  })
  it('문서 폴더를 모르면 채우지 않는다', () => {
    expect(defaultDirsPatch({ dataDir: '', obsidianClientsDir: '' }, '')).toBeNull()
  })
})
