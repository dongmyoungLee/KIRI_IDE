import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BAD_FILE_PATH, OUTSIDE_ROOT, isInside, resolveInRoot, splitRel } from '../src/main/filePaths'

const made: string[] = []
function tmp(prefix: string): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)))
  made.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('splitRel', () => {
  it('상대 경로를 조각으로 나눈다(슬래시 방향은 가리지 않는다)', () => {
    expect(splitRel('')).toEqual([])
    expect(splitRel('.env')).toEqual(['.env'])
    expect(splitRel('src/routes/주문 목록.js')).toEqual(['src', 'routes', '주문 목록.js'])
    expect(splitRel('src\\util\\날짜.js')).toEqual(['src', 'util', '날짜.js'])
  })

  it('.. 로 올라가는 경로와 절대 경로는 루트 밖으로 본다', () => {
    for (const bad of ['..', '../x', 'a/../../x', 'a\\..\\b', '/etc/passwd', '\\\\server\\share\\x', 'C:\\Windows\\win.ini', '\\Windows']) {
      expect(() => splitRel(bad), bad).toThrow(OUTSIDE_ROOT)
    }
  })

  it('드라이브 문자, 대체 데이터 스트림, 장치 이름, 제어 문자, 빈 조각은 거절한다', () => {
    for (const bad of ['a:b', 'file.txt:stream', 'src/NUL', 'con', 'COM1.txt', 'a//b', 'a/./b', 'a/', 'a\u0000b', 'a\nb']) {
      expect(() => splitRel(bad), JSON.stringify(bad)).toThrow(BAD_FILE_PATH)
    }
  })

  it('문자열이 아니면 거절한다', () => {
    for (const bad of [null, undefined, 3, ['a'], { path: 'a' }]) expect(() => splitRel(bad)).toThrow(BAD_FILE_PATH)
  })
})

describe('isInside', () => {
  it('루트 자신과 그 아래만 안쪽이다', () => {
    const root = join('C:\\', 'work', 'be')
    expect(isInside(root, root)).toBe(true)
    expect(isInside(root, join(root, 'src', 'a.js'))).toBe(true)
    expect(isInside(root, join('C:\\', 'work'))).toBe(false)
    expect(isInside(root, join('C:\\', 'work', 'be2', 'a.js'))).toBe(false)
    expect(isInside(root, join('C:\\', 'work', 'fe', 'a.js'))).toBe(false)
    expect(isInside(root, join('D:\\', 'work', 'be', 'a.js'))).toBe(false)
  })

  it('이름이 .. 으로 시작하는 파일은 안쪽이다', () => {
    const root = join('C:\\', 'work', 'be')
    expect(isInside(root, join(root, '..env'))).toBe(true)
  })
})

describe('resolveInRoot', () => {
  it('루트 안의 파일은 실제 경로를 돌려준다(한글, 공백 이름 포함)', () => {
    const root = tmp('kiri-fp-')
    mkdirSync(join(root, 'src', '주문 화면'), { recursive: true })
    writeFileSync(join(root, 'src', '주문 화면', '목록 1.vue'), 'x')
    expect(resolveInRoot(root, '')).toBe(root)
    expect(resolveInRoot(root, 'src/주문 화면/목록 1.vue')).toBe(join(root, 'src', '주문 화면', '목록 1.vue'))
  })

  it('아직 없는 파일은 부모 폴더가 루트 안이면 받아들인다', () => {
    const root = tmp('kiri-fp-')
    mkdirSync(join(root, 'src'))
    expect(resolveInRoot(root, 'src/새 파일.txt')).toBe(join(root, 'src', '새 파일.txt'))
    // 부모 폴더도 없으면 확인할 수 없으므로 실패한다
    expect(() => resolveInRoot(root, '없는폴더/x/y.txt')).toThrow()
  })

  it('루트 밖을 가리키는 정션을 타고 나가는 경로는 거절한다', () => {
    const root = tmp('kiri-fp-')
    const outside = tmp('kiri-fp-out-')
    writeFileSync(join(outside, 'secret.txt'), '비밀')
    symlinkSync(outside, join(root, 'link'), 'junction')
    expect(() => resolveInRoot(root, 'link')).toThrow(OUTSIDE_ROOT)
    expect(() => resolveInRoot(root, 'link/secret.txt')).toThrow(OUTSIDE_ROOT)
    // 링크 너머의 아직 없는 파일(쓰기)도 막는다
    expect(() => resolveInRoot(root, 'link/new.txt')).toThrow(OUTSIDE_ROOT)
  })

  it('루트 안을 가리키는 정션은 실제 위치로 풀어서 받아들인다', () => {
    const root = tmp('kiri-fp-')
    mkdirSync(join(root, 'real'))
    writeFileSync(join(root, 'real', 'a.txt'), 'a')
    symlinkSync(join(root, 'real'), join(root, 'alias'), 'junction')
    expect(resolveInRoot(root, 'alias/a.txt')).toBe(join(root, 'real', 'a.txt'))
  })

  it('루트가 정션이어도 그 실제 폴더를 기준으로 판단한다', () => {
    const real = tmp('kiri-fp-real-')
    const holder = tmp('kiri-fp-holder-')
    writeFileSync(join(real, 'a.txt'), 'a')
    symlinkSync(real, join(holder, 'root'), 'junction')
    expect(resolveInRoot(join(holder, 'root'), 'a.txt')).toBe(join(real, 'a.txt'))
  })

  it('이름이 비슷한 옆 폴더는 루트 밖이다', () => {
    const base = tmp('kiri-fp-')
    mkdirSync(join(base, 'be'))
    mkdirSync(join(base, 'be2'))
    writeFileSync(join(base, 'be2', 'x.txt'), 'x')
    expect(() => resolveInRoot(join(base, 'be'), '../be2/x.txt')).toThrow(OUTSIDE_ROOT)
  })

  it('realpath 가 루트 밖을 돌려주면 거절한다(가짜 realpath)', () => {
    const root = join('C:\\', 'repo')
    const real = (p: string): string => (p === join(root, 'evil') ? join('C:\\', 'Windows') : p)
    expect(() => resolveInRoot(root, 'evil', real)).toThrow(OUTSIDE_ROOT)
    expect(resolveInRoot(root, 'ok/a.txt', real)).toBe(join(root, 'ok', 'a.txt'))
  })

  it('루트가 비었거나 상대 경로면 거절한다', () => {
    expect(() => resolveInRoot('', 'a.txt')).toThrow(BAD_FILE_PATH)
    expect(() => resolveInRoot('relative/root', 'a.txt')).toThrow(BAD_FILE_PATH)
  })
})
