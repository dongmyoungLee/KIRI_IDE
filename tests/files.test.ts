import { describe, expect, it } from 'vitest'
import {
  absolutePath, applyEol, baseName, detectEol, dirName, formatBytes, imageMime, isEnvName, isHeavyDir, joinRel, languageOf, rankFiles, sortEntries, toLf
} from '../src/shared/files'

describe('이름 규칙', () => {
  it('무거운 폴더를 알아본다', () => {
    for (const name of ['node_modules', '.git', 'dist', 'out', 'build', 'target', 'Node_Modules']) expect(isHeavyDir(name), name).toBe(true)
    for (const name of ['src', 'builds', 'output', '.github']) expect(isHeavyDir(name), name).toBe(false)
  })

  it('.env 계열 파일을 알아본다', () => {
    for (const name of ['.env', '.env.local', '.env.production', '.ENV', '.env.a업체']) expect(isEnvName(name), name).toBe(true)
    for (const name of ['.envrc', 'env', 'a.env', '.environment']) expect(isEnvName(name), name).toBe(false)
  })

  it('확장자로 언어를 고른다', () => {
    expect(languageOf('.env.local')).toBe('dotenv')
    expect(languageOf('App.vue')).toBe('html')
    expect(languageOf('main.TS')).toBe('typescript')
    expect(languageOf('package.json')).toBe('json')
    expect(languageOf('application.properties')).toBe('ini')
    expect(languageOf('Dockerfile')).toBe('dockerfile')
    expect(languageOf('메모')).toBe('plaintext')
    expect(languageOf('a.unknown')).toBe('plaintext')
  })

  it('미리 볼 수 있는 이미지의 MIME', () => {
    expect(imageMime('로고.PNG')).toBe('image/png')
    expect(imageMime('a.jpeg')).toBe('image/jpeg')
    expect(imageMime('a.svg')).toBe('')
    expect(imageMime('png')).toBe('')
  })
})

describe('경로 다루기', () => {
  it('상대 경로를 나누고 잇는다', () => {
    expect(baseName('src/a/b.ts')).toBe('b.ts')
    expect(baseName('b.ts')).toBe('b.ts')
    expect(dirName('src/a/b.ts')).toBe('src/a')
    expect(dirName('b.ts')).toBe('')
    expect(joinRel('', 'a')).toBe('a')
    expect(joinRel('src', 'a')).toBe('src/a')
  })

  it('복사할 절대 경로는 윈도우 구분자로 만든다', () => {
    expect(absolutePath('C:\\work\\be', 'src/주문 목록.js')).toBe('C:\\work\\be\\src\\주문 목록.js')
    expect(absolutePath('C:/work/be/', '')).toBe('C:/work/be')
  })

  it('폴더 먼저, 한글 이름순(한글이 영문보다 앞), 숫자는 크기순으로 정렬한다', () => {
    const e = (name: string, dir = false): { name: string; dir: boolean } => ({ name, dir })
    expect(sortEntries([e('b.txt'), e('src', true), e('파일10'), e('파일2'), e('A.txt'), e('.git', true)]).map((x) => x.name))
      .toEqual(['.git', 'src', '파일2', '파일10', 'A.txt', 'b.txt'])
  })
})

describe('rankFiles', () => {
  const files = ['src/routes/order.js', 'src/order.js', 'src/pages/OrderList.vue', 'docs/reorder.md', 'src/order/index.js', 'odr.txt', '.env', '.env.local']
    .map((path) => ({ path }))
  const rank = (q: string, limit = 50): string[] => rankFiles(files, q, limit).map((f) => f.path)

  it('이름이 같은 것, 시작하는 것, 포함하는 것, 경로에 있는 것 순이다', () => {
    expect(rank('order.js')).toEqual(['src/order.js', 'src/routes/order.js'])
    expect(rank('order')).toEqual(['src/order.js', 'src/routes/order.js', 'src/pages/OrderList.vue', 'docs/reorder.md', 'src/order/index.js'])
  })

  it('띄엄띄엄 맞는 이름도 마지막에 넣는다', () => {
    expect(rank('odr')).toEqual(['odr.txt', 'src/order.js', 'docs/reorder.md', 'src/routes/order.js', 'src/pages/OrderList.vue'])
  })

  it('/ 가 있으면 경로에서 찾는다', () => {
    expect(rank('routes/order')).toEqual(['src/routes/order.js'])
    expect(rank('order\\index.js')).toEqual(['src/order/index.js'])
  })

  it('빈 말은 아무것도 찾지 않고, 상한을 지킨다', () => {
    expect(rank('')).toEqual([])
    expect(rank('   ')).toEqual([])
    expect(rank('order', 2)).toHaveLength(2)
    expect(rank('.env')).toEqual(['.env', '.env.local'])
  })
})

describe('줄바꿈', () => {
  it('종류와 섞임을 알아낸다', () => {
    expect(detectEol('a\nb\n')).toEqual({ eol: 'lf', mixed: false })
    expect(detectEol('a\r\nb\r\n')).toEqual({ eol: 'crlf', mixed: false })
    expect(detectEol('a\r\nb\nc\n')).toEqual({ eol: 'lf', mixed: true })
    expect(detectEol('a\r\nb\n')).toEqual({ eol: 'lf', mixed: true })
    expect(detectEol('줄바꿈 없음')).toEqual({ eol: 'lf', mixed: false })
    expect(detectEol('\n')).toEqual({ eol: 'lf', mixed: false })
  })

  it('LF 로 맞췄다가 원래 줄바꿈으로 되돌리면 같다', () => {
    const crlf = 'A=1\r\n\r\nB=2\r\n'
    expect(toLf(crlf)).toBe('A=1\n\nB=2\n')
    expect(applyEol(toLf(crlf), 'crlf')).toBe(crlf)
    expect(applyEol('a\r\nb\n', 'lf')).toBe('a\nb\n')
    expect(applyEol('a\r\nb\n', 'crlf')).toBe('a\r\nb\r\n')
  })
})

describe('formatBytes', () => {
  it('크기를 읽기 좋게 쓴다', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB')
  })
})
