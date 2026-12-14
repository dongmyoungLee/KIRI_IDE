import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { migrateClientData } from '../src/main/migrateClientData'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kiri-move-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, 'utf8')
}

const noTrash = async (): Promise<void> => { throw new Error('휴지통을 쓰면 안 된다') }

describe('migrateClientData', () => {
  it('예전 builds·discarded·claude-context 를 업체 폴더로 옮기고 빈 예전 폴더를 정리한다', async () => {
    const data = tempDir()
    const ud = tempDir()
    put(join(data, 'builds', 'A업체', '20261204-090507', 'frontend', 'index.html'), 'fe')
    put(join(data, 'builds', 'A업체', '20261204-090507-2', 'backend', 'app.js'), 'be')
    put(join(data, 'discarded', 'A업체', '20261204-013045-fe.patch'), 'patch')
    put(join(data, 'A업체', 'db', 'users.sql'), 'sql')
    put(join(ud, 'claude-context', 'A업체.md'), 'tab')
    put(join(ud, 'claude-context', 'A업체.todo.md'), 'todo')

    const r = await migrateClientData(data, ud, { trash: noTrash })
    expect(r.failed).toEqual([])
    expect(r.moved).toHaveLength(5)
    expect(readFileSync(join(data, 'A업체', 'builds', '20261204-090507', 'frontend', 'index.html'), 'utf8')).toBe('fe')
    expect(readFileSync(join(data, 'A업체', 'builds', '20261204-090507-2', 'backend', 'app.js'), 'utf8')).toBe('be')
    expect(readFileSync(join(data, 'A업체', 'discarded', '20261204-013045-fe.patch'), 'utf8')).toBe('patch')
    expect(readFileSync(join(data, 'A업체', 'claude', 'context.md'), 'utf8')).toBe('tab')
    expect(readFileSync(join(data, 'A업체', 'claude', 'todo-context.md'), 'utf8')).toBe('todo')
    // 기존 db 는 그대로, 비게 된 예전 폴더는 없어진다
    expect(readFileSync(join(data, 'A업체', 'db', 'users.sql'), 'utf8')).toBe('sql')
    expect(existsSync(join(data, 'builds'))).toBe(false)
    expect(existsSync(join(data, 'discarded'))).toBe(false)
    expect(existsSync(join(ud, 'claude-context'))).toBe(false)
    // 두 번째 실행은 할 일이 없다
    expect(await migrateClientData(data, ud, { trash: noTrash })).toEqual({ moved: [], skipped: [], failed: [] })
  })

  it('새 위치에 같은 이름이 있으면 덮어쓰지 않고 예전 것도 그대로 둔다', async () => {
    const data = tempDir()
    const ud = tempDir()
    put(join(data, 'builds', 'A업체', '20261204-090507', 'a.txt'), 'old')
    put(join(data, 'A업체', 'builds', '20261204-090507', 'a.txt'), 'new')
    put(join(data, 'discarded', 'A업체', 'x.patch'), 'old patch')
    put(join(data, 'A업체', 'discarded', 'x.patch'), 'new patch')

    const r = await migrateClientData(data, ud, { trash: noTrash })
    expect(r.skipped).toHaveLength(2)
    expect(readFileSync(join(data, 'A업체', 'builds', '20261204-090507', 'a.txt'), 'utf8')).toBe('new')
    expect(readFileSync(join(data, 'builds', 'A업체', '20261204-090507', 'a.txt'), 'utf8')).toBe('old')
    expect(readFileSync(join(data, 'A업체', 'discarded', 'x.patch'), 'utf8')).toBe('new patch')
    expect(readFileSync(join(data, 'discarded', 'A업체', 'x.patch'), 'utf8')).toBe('old patch')
  })

  it('예전 배치가 아닌 것(납품 폴더 이름이 아닌 폴더, patch 가 아닌 파일)은 건드리지 않는다', async () => {
    const data = tempDir()
    put(join(data, 'builds', 'A업체', 'memo', 'a.txt'), 'x')
    put(join(data, 'discarded', 'A업체', 'note.txt'), 'y')
    const r = await migrateClientData(data, tempDir(), { trash: noTrash })
    expect(r.moved).toEqual([])
    expect(existsSync(join(data, 'builds', 'A업체', 'memo', 'a.txt'))).toBe(true)
    expect(existsSync(join(data, 'discarded', 'A업체', 'note.txt'))).toBe(true)
    expect(existsSync(join(data, 'A업체'))).toBe(false)
  })

  it('다른 드라이브(EXDEV)면 복사한 뒤 원본을 휴지통으로 보낸다', async () => {
    const data = tempDir()
    const ud = tempDir()
    put(join(ud, 'claude-context', 'A업체.md'), 'tab')
    const trashed: string[] = []
    const exdev = async (): Promise<void> => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }) }
    const r = await migrateClientData(data, ud, { trash: async (p) => { trashed.push(p) }, rename: exdev })
    expect(r.moved).toEqual([join(ud, 'claude-context', 'A업체.md')])
    expect(readFileSync(join(data, 'A업체', 'claude', 'context.md'), 'utf8')).toBe('tab')
    expect(trashed).toEqual([join(ud, 'claude-context', 'A업체.md')])
  })

  it('옮기지 못하면 그대로 두고 실패로 알린다(앱은 계속 뜬다)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const data = tempDir()
    put(join(data, 'discarded', 'A업체', 'x.patch'), 'p')
    const locked = async (): Promise<void> => { throw Object.assign(new Error('busy'), { code: 'EPERM' }) }
    const r = await migrateClientData(data, tempDir(), { trash: noTrash, rename: locked })
    expect(r.failed).toEqual([join(data, 'discarded', 'A업체', 'x.patch')])
    expect(readFileSync(join(data, 'discarded', 'A업체', 'x.patch'), 'utf8')).toBe('p')
  })

  it('데이터 폴더가 미설정이면 아무것도 하지 않는다', async () => {
    const ud = tempDir()
    put(join(ud, 'claude-context', 'A업체.md'), 'tab')
    expect(await migrateClientData('', ud, { trash: noTrash })).toEqual({ moved: [], skipped: [], failed: [] })
    expect(readdirSync(join(ud, 'claude-context'))).toEqual(['A업체.md'])
  })
})
