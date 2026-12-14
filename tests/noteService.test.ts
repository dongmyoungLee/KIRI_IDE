import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, utimesSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NoteService } from '../src/main/noteService'

let root: string
let dir: string
let svc: NoteService
const FILE = '가나다_수정및피드백.md'

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'siide-ns-'))
  dir = join(root, 'clients')
  mkdirSync(join(dir, '가나다(동탄)'), { recursive: true })
  svc = new NoteService(() => dir)
})

function path(): string { return join(dir, '가나다(동탄)', FILE) }

describe('NoteService.read/write', () => {
  it('읽는다', () => {
    writeFileSync(path(), '# 제목\n한글 내용\n')
    const n = svc.read('가나다(동탄)', FILE)
    expect(n.text).toBe('# 제목\n한글 내용\n')
    expect(n.client).toBe('가나다(동탄)')
    expect(n.file).toBe(FILE)
    expect(n.mtimeMs).toBeGreaterThan(0)
  })
  it('쓴 뒤 내용이 일치하고 임시 파일이 남지 않는다', () => {
    writeFileSync(path(), 'old')
    const before = svc.read('가나다(동탄)', FILE)
    const after = svc.write('가나다(동탄)', FILE, '새 내용', before.mtimeMs)
    expect(after.text).toBe('새 내용')
    expect(readFileSync(path(), 'utf8')).toBe('새 내용')
    expect(readdirSync(join(dir, '가나다(동탄)')).some(f => f.endsWith('.tmp'))).toBe(false)
  })
  it('expectedMtimeMs 가 null 이면 검사 없이 쓴다', () => {
    writeFileSync(path(), 'old')
    expect(svc.write('가나다(동탄)', FILE, 'x', null).text).toBe('x')
  })
  it('mtime 이 다르면 오류이고 파일은 그대로', () => {
    writeFileSync(path(), 'old')
    const before = svc.read('가나다(동탄)', FILE)
    const t = new Date(before.mtimeMs + 5000)
    utimesSync(path(), t, t)
    expect(() => svc.write('가나다(동탄)', FILE, 'new', before.mtimeMs))
      .toThrow('다른 곳에서 파일이 수정되었습니다. 다시 불러온 뒤 저장해 주세요.')
    expect(readFileSync(path(), 'utf8')).toBe('old')
  })
})

describe('NoteService.toggleCheckbox', () => {
  const body = ['# 제목', '- [ ] 하나 [긴급]', '- [x] 둘', '일반 줄', ''].join('\n')
  it('LF 문서에서 해당 줄만 바꾼다', () => {
    writeFileSync(path(), body)
    const n = svc.toggleCheckbox('가나다(동탄)', FILE, 1, '- [ ] 하나 [긴급]', true)
    expect(n.text).toBe(['# 제목', '- [x] 하나 [긴급]', '- [x] 둘', '일반 줄', ''].join('\n'))
    expect(readFileSync(path(), 'utf8')).toBe(n.text)
  })
  it('CRLF 문서에서 줄바꿈을 보존한다', () => {
    const crlf = body.replace(/\n/g, '\r\n')
    writeFileSync(path(), crlf)
    svc.toggleCheckbox('가나다(동탄)', FILE, 2, '- [x] 둘', false)
    expect(readFileSync(path(), 'utf8')).toBe(['# 제목', '- [ ] 하나 [긴급]', '- [ ] 둘', '일반 줄', ''].join('\r\n'))
  })
  it('섞인 줄바꿈도 그대로 둔다', () => {
    writeFileSync(path(), '- [ ] a\r\n- [ ] b\n- [ ] c\r\n')
    svc.toggleCheckbox('가나다(동탄)', FILE, 1, '- [ ] b', true)
    expect(readFileSync(path(), 'utf8')).toBe('- [ ] a\r\n- [x] b\n- [ ] c\r\n')
  })
  it('expectedLine 이 다르면 오류이고 파일은 그대로', () => {
    writeFileSync(path(), body)
    expect(() => svc.toggleCheckbox('가나다(동탄)', FILE, 1, '- [ ] 다른 글', true))
      .toThrow('파일 내용이 바뀌어 체크하지 못했습니다. 화면을 새로 고칩니다.')
    expect(() => svc.toggleCheckbox('가나다(동탄)', FILE, 99, '', true)).toThrow('파일 내용이 바뀌어')
    expect(readFileSync(path(), 'utf8')).toBe(body)
  })
  it('체크박스 줄이 아니면 오류', () => {
    writeFileSync(path(), body)
    expect(() => svc.toggleCheckbox('가나다(동탄)', FILE, 3, '일반 줄', true)).toThrow('파일 내용이 바뀌어')
  })
})

describe('NoteService 경로 안전', () => {
  it('잘못된 경로는 오류', () => {
    writeFileSync(path(), 'x')
    writeFileSync(join(dir, 'x.md'), 'secret')
    const bad = '잘못된 파일 경로입니다.'
    expect(() => svc.read('가나다(동탄)', '..\\x.md')).toThrow(bad)
    expect(() => svc.read('가나다(동탄)', '../x.md')).toThrow(bad)
    expect(() => svc.read('가나다(동탄)', 'a/b.md')).toThrow(bad)
    expect(() => svc.read('가나다(동탄)', 'x.txt')).toThrow(bad)
    expect(() => svc.read('..', 'x.md')).toThrow(bad)
    expect(() => svc.read('', 'x.md')).toThrow(bad)
    expect(() => svc.write('가나다(동탄)', '..\\x.md', 'hack', null)).toThrow(bad)
    expect(() => svc.toggleCheckbox('가나다(동탄)', 'x.txt', 0, '', true)).toThrow(bad)
    expect(readFileSync(join(dir, 'x.md'), 'utf8')).toBe('secret')
  })
})

describe('NoteService.watch', () => {
  it('업체 폴더가 없으면 아무 일도 하지 않는 해제 함수를 돌려준다', () => {
    const off = new NoteService(() => join(root, 'nope')).watch(() => { throw new Error('호출되면 안 됨') })
    expect(() => off()).not.toThrow()
    expect(() => new NoteService(() => '').watch(() => undefined)()).not.toThrow()
  })
  it('파일이 바뀌면 디바운스 후 한 번 알린다', async () => {
    let count = 0
    const off = svc.watch(() => { count++ })
    try {
      writeFileSync(path(), 'a')
      writeFileSync(path(), 'b')
      for (let i = 0; i < 30 && count === 0; i++) await new Promise(r => setTimeout(r, 100))
      expect(count).toBeGreaterThanOrEqual(1)
      await new Promise(r => setTimeout(r, 400))
      expect(count).toBeLessThanOrEqual(2)
    } finally {
      off()
    }
  })
  it('콜백이 던져도 프로세스가 죽지 않는다', async () => {
    let called = 0
    const off = svc.watch(() => { called++; throw new Error('콜백 오류') })
    try {
      writeFileSync(path(), 'a')
      for (let i = 0; i < 30 && called === 0; i++) await new Promise(r => setTimeout(r, 100))
      expect(called).toBeGreaterThanOrEqual(1)
    } finally {
      off()
    }
  })
  it('점으로 시작하는 폴더(.obsidian) 변경은 무시한다', async () => {
    mkdirSync(join(dir, '.obsidian'))
    await new Promise(r => setTimeout(r, 100))
    let count = 0
    const off = svc.watch(() => { count++ })
    try {
      writeFileSync(join(dir, '.obsidian', 'workspace.json'), '{}')
      await new Promise(r => setTimeout(r, 600))
      expect(count).toBe(0)
    } finally {
      off()
    }
  })
})
