import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProfileStore, validateClientName } from '../src/main/profileStore'
import type { ClientProfile } from '../src/shared/client'

let clientsDir: string
let dataDir: string
let store: ProfileStore

const profile: ClientProfile = {
  frontend: { path: 'C:\\작업\\가나다(동탄)_fe', branch: 'dev', command: 'npm run serve', cwd: '.', url: 'http://localhost:8080' },
  backend: { path: 'C:\\작업\\가나다(동탄)_be', branch: 'dev', command: 'npm run dev', cwd: '.', url: 'http://localhost:3000' },
  favorite: false
}
const VALID_FILE = '---\nfrontend:\n  path: C:\\a\n  branch: b\n  command: npm run serve\nfavorite: false\n---\n## 메모\n\n기존 메모\n'

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'siide-ps-'))
  clientsDir = join(root, 'clients')
  dataDir = join(root, 'data')
  mkdirSync(clientsDir)
  store = new ProfileStore(() => ({ clientsDir, dataDir }))
})

describe('ProfileStore.list', () => {
  it('설정이 비어 있거나 폴더가 없으면 빈 목록', () => {
    expect(new ProfileStore(() => ({ clientsDir: '', dataDir: '' })).list()).toEqual([])
    expect(new ProfileStore(() => ({ clientsDir: join(clientsDir, 'nope'), dataDir: '' })).list()).toEqual([])
  })
  it('등록됨/미등록/머리말 깨짐을 구분한다', () => {
    mkdirSync(join(clientsDir, 'A업체'))
    writeFileSync(join(clientsDir, 'A업체', 'A업체_개발환경.md'), VALID_FILE)
    mkdirSync(join(clientsDir, 'B업체'))
    mkdirSync(join(clientsDir, 'C업체'))
    writeFileSync(join(clientsDir, 'C업체', 'C업체_개발환경.md'), '머리말 없음')
    const list = store.list()
    expect(list.map(c => [c.name, c.status])).toEqual([['A업체', 'registered'], ['B업체', 'unregistered'], ['C업체', 'invalid']])
    expect(list[0].profile?.frontend?.branch).toBe('b')
    expect(list[0].error).toBe('')
    expect(list[1].profile).toBeNull()
    expect(list[2].error).toBe('개발환경.md 에 머리말(---)이 없습니다.')
    expect(list[0].lastViewed).toBe(0)
  })
  it('점 폴더와 파일은 제외한다', () => {
    mkdirSync(join(clientsDir, '.obsidian'))
    mkdirSync(join(clientsDir, 'A업체'))
    writeFileSync(join(clientsDir, 'README.md'), '# x')
    expect(store.list().map(c => c.name)).toEqual(['A업체'])
  })
  it('notes 에 폴더 안 md 가 정렬돼 들어간다', () => {
    const dir = join(clientsDir, '가나다(동탄)')
    mkdirSync(dir)
    writeFileSync(join(dir, '가나다_수정및피드백.md'), '')
    writeFileSync(join(dir, '가나다_기획및요구사항.md'), '')
    writeFileSync(join(dir, 'memo.txt'), '')
    expect(store.list()[0].notes).toEqual(['가나다_기획및요구사항.md', '가나다_수정및피드백.md'])
  })
  it('접두사가 폴더명과 달라도 *_개발환경.md 를 프로필로 인식한다', () => {
    const dir = join(clientsDir, '가나다(동탄)')
    mkdirSync(dir)
    writeFileSync(join(dir, 'xx_개발환경.md'), VALID_FILE)
    expect(store.list()[0].status).toBe('registered')
  })
  it('이름순(한글)으로 정렬한다', () => {
    for (const n of ['다업체', '가업체', '나업체']) mkdirSync(join(clientsDir, n))
    expect(store.list().map(c => c.name)).toEqual(['가업체', '나업체', '다업체'])
  })
})

describe('ProfileStore.register', () => {
  it('프로필 파일과 db 폴더를 만들고 재조회하면 registered', () => {
    mkdirSync(join(clientsDir, '가나다(동탄)'))
    const s = store.register('가나다(동탄)', profile)
    expect(s.status).toBe('registered')
    expect(existsSync(join(clientsDir, '가나다(동탄)', '가나다(동탄)_개발환경.md'))).toBe(true)
    expect(existsSync(join(dataDir, '가나다(동탄)', 'db'))).toBe(true)
    const again = store.list()[0]
    expect(again.status).toBe('registered')
    expect(again.profile).toEqual(profile)
    expect(readdirSync(join(clientsDir, '가나다(동탄)')).some(f => f.endsWith('.tmp'))).toBe(false)
  })
  it('기존 본문 메모를 보존한다', () => {
    mkdirSync(join(clientsDir, 'A업체'))
    const file = join(clientsDir, 'A업체', 'A업체_개발환경.md')
    writeFileSync(file, VALID_FILE)
    store.register('A업체', profile)
    const text = readFileSync(file, 'utf8')
    expect(text.endsWith('## 메모\n\n기존 메모\n')).toBe(true)
    expect(store.list()[0].profile?.frontend?.path).toBe(profile.frontend?.path)
  })
  it('폴더가 없으면 오류', () => {
    expect(() => store.register('없는업체', profile)).toThrow('업체 폴더를 찾지 못했습니다.')
  })
  it('dataDir 이 비어 있으면 db 폴더를 만들지 않는다', () => {
    mkdirSync(join(clientsDir, 'A업체'))
    new ProfileStore(() => ({ clientsDir, dataDir: '' })).register('A업체', profile)
    expect(existsSync(dataDir)).toBe(false)
  })
  it('경로 구분자가 든 이름은 거부한다', () => {
    expect(() => store.register('..\\x', profile)).toThrow('업체 이름에 쓸 수 없는 문자가 있습니다.')
  })
})

describe('ProfileStore.create', () => {
  it('폴더와 설정 파일만 만든다(빈 노트 틀은 만들지 않는다)', () => {
    const s = store.create('A업체', profile)
    expect(s.status).toBe('registered')
    expect(readdirSync(join(clientsDir, 'A업체'))).toEqual(['A업체_개발환경.md'])
    expect(existsSync(join(dataDir, 'A업체', 'db'))).toBe(true)
    expect(s.notes).toHaveLength(1)
  })
  it('같은 이름 폴더가 있으면 오류', () => {
    mkdirSync(join(clientsDir, 'A업체'))
    expect(() => store.create('A업체', profile)).toThrow('같은 이름의 업체 폴더가 이미 있습니다.')
  })
  it('잘못된 이름이면 검증 문구로 오류', () => {
    expect(() => store.create('a:b', profile)).toThrow('업체 이름에 쓸 수 없는 문자가 있습니다.')
  })
})

describe('validateClientName', () => {
  it('빈 이름', () => expect(validateClientName('   ')).toBe('업체 이름을 입력해 주세요.'))
  it('쓸 수 없는 문자', () => {
    for (const n of ['a\\b', 'a/b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'abc.']) {
      expect(validateClientName(n)).toBe('업체 이름에 쓸 수 없는 문자가 있습니다.')
    }
  })
  it('64자 초과', () => expect(validateClientName('가'.repeat(65))).toBe('업체 이름은 64자 이하여야 합니다.'))
  it('정상', () => {
    expect(validateClientName('가나다(동탄)')).toBe('')
    expect(validateClientName('가'.repeat(64))).toBe('')
  })
})

describe('ProfileStore.setFavorite', () => {
  it('즐겨찾기를 켜면 재조회 시 true 이고 본문이 보존된다', () => {
    mkdirSync(join(clientsDir, 'A업체'))
    const file = join(clientsDir, 'A업체', 'A업체_개발환경.md')
    writeFileSync(file, VALID_FILE)
    const s = store.setFavorite('A업체', true)
    expect(s.profile?.favorite).toBe(true)
    expect(store.list()[0].profile?.favorite).toBe(true)
    expect(readFileSync(file, 'utf8').endsWith('## 메모\n\n기존 메모\n')).toBe(true)
  })
  it('등록되지 않은 업체는 오류', () => {
    mkdirSync(join(clientsDir, 'B업체'))
    expect(() => store.setFavorite('B업체', true)).toThrow('등록된 업체가 아닙니다.')
  })
})

describe('DB 덤프 폴더', () => {
  const withExtra = '---\nfrontend:\n  path: C:\\a\n  branch: b\n  command: npm run serve\nfavorite: false\ndb:\n  path: D:\\dumps\\a\n담당자: 홍길동\n---\n## 메모\n\n기존 메모\n'
  it('즐겨찾기를 바꿔도 db 와 모르는 항목, 본문이 남는다', () => {
    mkdirSync(join(clientsDir, 'A업체'))
    const file = join(clientsDir, 'A업체', 'A업체_개발환경.md')
    writeFileSync(file, withExtra)
    const s = store.setFavorite('A업체', true)
    expect(s.profile?.db).toEqual({ path: 'D:\\dumps\\a' })
    expect(s.profile?.favorite).toBe(true)
    const text = readFileSync(file, 'utf8')
    expect(text).toContain('담당자: 홍길동')
    expect(text).toContain('기존 메모')
  })
  it('편집 저장(register)도 모르는 항목을 남기고, db 를 비우면 키가 사라진다', () => {
    mkdirSync(join(clientsDir, 'A업체'))
    const file = join(clientsDir, 'A업체', 'A업체_개발환경.md')
    writeFileSync(file, withExtra)
    const s = store.register('A업체', { ...profile, db: { path: 'E:\\new' } })
    expect(s.profile?.db).toEqual({ path: 'E:\\new' })
    expect(readFileSync(file, 'utf8')).toContain('담당자: 홍길동')
    store.register('A업체', profile)
    const text = readFileSync(file, 'utf8')
    expect(text).not.toContain('db:')
    expect(text).toContain('담당자: 홍길동')
  })
  it('원본 폴더를 지정해도 로컬 덤프 폴더를 만든다(원본은 건드리지 않는다)', () => {
    mkdirSync(join(clientsDir, 'A업체'))
    store.register('A업체', { ...profile, db: { path: join(dataDir, '..', 'custom') } })
    expect(existsSync(join(dataDir, 'A업체', 'db'))).toBe(true)
    expect(existsSync(join(dataDir, '..', 'custom'))).toBe(false)
  })
})

describe('등록 해제 / 업체 삭제(휴지통)', () => {
  let trashed: string[]
  let ts: ProfileStore
  const setup = (): void => {
    trashed = []
    ts = new ProfileStore(() => ({ clientsDir, dataDir }), async (path) => { trashed.push(path) })
    mkdirSync(join(clientsDir, 'A업체'))
    writeFileSync(join(clientsDir, 'A업체', 'A업체_개발환경.md'), VALID_FILE)
    writeFileSync(join(clientsDir, 'A업체', 'A업체_수정및피드백.md'), '# 노트\n')
    writeFileSync(join(clientsDir, 'A업체', 'A업체_기획및요구사항.md'), '# 노트\n')
    mkdirSync(join(dataDir, 'A업체', 'db'), { recursive: true })
  }

  it('등록 해제는 개발환경 파일만 휴지통으로 보낸다', async () => {
    setup()
    await ts.unregister('A업체')
    expect(trashed).toEqual([join(clientsDir, 'A업체', 'A업체_개발환경.md')])
  })
  it('접두사가 폴더 이름과 달라도 *_개발환경.md 를 모두 대상으로 한다', async () => {
    setup()
    writeFileSync(join(clientsDir, 'A업체', '다른이름_개발환경.md'), VALID_FILE)
    mkdirSync(join(clientsDir, 'A업체', '하위_개발환경.md'))
    await ts.unregister('A업체')
    expect(trashed.sort()).toEqual([join(clientsDir, 'A업체', 'A업체_개발환경.md'), join(clientsDir, 'A업체', '다른이름_개발환경.md')].sort())
  })
  it('등록 해제 뒤(파일이 실제로 사라지면) 미등록으로 보인다', async () => {
    setup()
    const real = new ProfileStore(() => ({ clientsDir, dataDir }), async (path) => { rmSync(path, { recursive: true }) })
    const s = await real.unregister('A업체')
    expect(s.status).toBe('unregistered')
    expect(s.notes).toEqual(['A업체_기획및요구사항.md', 'A업체_수정및피드백.md'])
    expect(existsSync(join(dataDir, 'A업체', 'db'))).toBe(true)
  })
  it('미등록 업체를 등록 해제하면 오류', async () => {
    setup()
    mkdirSync(join(clientsDir, 'B업체'))
    await expect(ts.unregister('B업체')).rejects.toThrow('등록된 업체가 아닙니다.')
    expect(trashed).toEqual([])
  })
  it('업체 삭제는 업체 폴더 하나만 휴지통으로 보내고 DB 덤프 폴더는 건드리지 않는다', async () => {
    setup()
    await ts.remove('A업체')
    expect(trashed).toEqual([join(clientsDir, 'A업체')])
  })
  it('업체 폴더 밖을 가리키는 이름은 거부한다', async () => {
    setup()
    for (const bad of ['', '.', '..', '..\\data', '../data', 'A업체\\..\\..', 'A업체/sub', 'C:', 'C:\\Windows', 'a..b']) {
      await expect(ts.remove(bad)).rejects.toThrow()
      await expect(ts.unregister(bad)).rejects.toThrow()
    }
    expect(trashed).toEqual([])
  })
  it('없는 폴더나 폴더가 아닌 것은 삭제하지 않는다', async () => {
    setup()
    writeFileSync(join(clientsDir, '파일.md'), '')
    await expect(ts.remove('없는업체')).rejects.toThrow('업체 폴더를 찾지 못했습니다.')
    await expect(ts.remove('파일.md')).rejects.toThrow('업체 폴더를 찾지 못했습니다.')
    expect(trashed).toEqual([])
  })
  it('휴지통 함수를 주지 않으면 지우지 않고 오류', async () => {
    setup()
    await expect(store.remove('A업체')).rejects.toThrow('휴지통을 사용할 수 없습니다.')
    expect(existsSync(join(clientsDir, 'A업체'))).toBe(true)
  })
  it('휴지통 이동이 실패하면 사용자 문구로 알린다', async () => {
    setup()
    const failing = new ProfileStore(() => ({ clientsDir, dataDir }), async () => { throw new Error('EBUSY') })
    await expect(failing.remove('A업체')).rejects.toThrow('휴지통으로 옮기지 못했습니다')
  })
})
