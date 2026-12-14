import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FileSearch, listDir, listEnvFiles, readFile, saveFile, statFile, walkFiles } from '../src/main/fileService'
import { decodeFile, encodeFile } from '../src/main/fileCodec'
import { FILE_MAX_BYTES, type FileSaveRequest } from '../src/shared/files'
import { OUTSIDE_ROOT } from '../src/main/filePaths'

const made: string[] = []
function tmp(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'kiri-fs-')))
  made.push(dir)
  return dir
}
function put(root: string, name: string, data: string | Uint8Array): void {
  mkdirSync(join(root, name, '..'), { recursive: true })
  writeFileSync(join(root, name), data)
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const BOM = [0xef, 0xbb, 0xbf]
const save = (text: string, over: Partial<FileSaveRequest> = {}): FileSaveRequest => ({ text, eol: 'lf', bom: false, expectedMtimeMs: null, force: false, ...over })

describe('decodeFile / encodeFile', () => {
  it('UTF-8 과 줄바꿈 종류를 알아낸다', () => {
    expect(decodeFile(Buffer.from('a=1\nb=2\n'))).toEqual({ kind: 'text', text: 'a=1\nb=2\n', eol: 'lf', mixedEol: false, encoding: 'utf8' })
    expect(decodeFile(Buffer.from('a=1\r\nb=2\r\n'))).toMatchObject({ eol: 'crlf', mixedEol: false, encoding: 'utf8' })
    expect(decodeFile(Buffer.from('a\r\nb\r\nc\n'))).toMatchObject({ eol: 'crlf', mixedEol: true })
    expect(decodeFile(Buffer.from(''))).toMatchObject({ kind: 'text', text: '', eol: 'lf' })
  })

  it('BOM 은 본문에서 떼고 기억한다', () => {
    const d = decodeFile(Buffer.from([...BOM, ...Buffer.from('키=값\r\n')]))
    expect(d).toEqual({ kind: 'text', text: '키=값\r\n', eol: 'crlf', mixedEol: false, encoding: 'utf8bom' })
  })

  it('NUL 이 있으면 바이너리, UTF-8 이 아니면 EUC-KR 로 읽어 본다', () => {
    expect(decodeFile(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]))).toEqual({ kind: 'binary' })
    // "한글" 의 EUC-KR 바이트
    expect(decodeFile(Buffer.from([0xc7, 0xd1, 0xb1, 0xdb, 0x0a]))).toMatchObject({ kind: 'text', text: '한글\n', encoding: 'euckr' })
    expect(decodeFile(Buffer.from([0xff, 0xfe, 0xfd, 0xff, 0xff]))).toEqual({ kind: 'binary' })
  })

  it('저장할 바이트에 줄바꿈과 BOM 을 되살린다', () => {
    expect([...encodeFile('a\nb\n', 'lf', false)]).toEqual([...Buffer.from('a\nb\n')])
    expect([...encodeFile('a\nb\n', 'crlf', false)]).toEqual([...Buffer.from('a\r\nb\r\n')])
    expect([...encodeFile('a\r\nb\n', 'crlf', true)]).toEqual([...BOM, ...Buffer.from('a\r\nb\r\n')])
    expect([...encodeFile('한\n', 'lf', true)]).toEqual([...BOM, ...Buffer.from('한\n')])
  })
})

describe('listDir', () => {
  it('폴더 먼저, 이름순으로 바로 아래 항목만 돌려준다', async () => {
    const root = tmp()
    put(root, 'src/a.js', '')
    put(root, 'src/깊은/b.js', '')
    put(root, 'node_modules/x/index.js', '')
    put(root, '.env', '')
    put(root, 'README.md', '')
    put(root, '파일 10.txt', '')
    put(root, '파일 2.txt', '')
    const top = await listDir(root, '')
    expect(top.map((e) => `${e.dir ? 'D' : 'F'}${e.heavy ? '*' : ''} ${e.name}`)).toEqual([
      'D* node_modules', 'D src', 'F .env', 'F 파일 2.txt', 'F 파일 10.txt', 'F README.md'
    ])
    expect((await listDir(root, 'src')).map((e) => e.path)).toEqual(['src/깊은', 'src/a.js'])
  })

  it('루트 밖으로 나가는 폴더와 없는 폴더는 실패한다', async () => {
    const root = tmp()
    const outside = tmp()
    symlinkSync(outside, join(root, 'link'), 'junction')
    await expect(listDir(root, '..')).rejects.toThrow(OUTSIDE_ROOT)
    await expect(listDir(root, 'link')).rejects.toThrow(OUTSIDE_ROOT)
    await expect(listDir(root, '없음')).rejects.toThrow('찾지 못했습니다')
    // 링크는 목록에 폴더로 보인다(들어가려 하면 거절된다)
    expect(await listDir(root, '')).toEqual([{ name: 'link', path: 'link', dir: true, heavy: false }])
  })
})

describe('listEnvFiles', () => {
  it('루트 바로 아래의 .env* 파일만 찾는다', async () => {
    const root = tmp()
    put(root, '.env', '')
    put(root, '.env.local', '')
    put(root, '.env.production', '')
    put(root, '.envrc', '')
    put(root, 'env.txt', '')
    put(root, 'sub/.env', '')
    mkdirSync(join(root, '.env.d'))
    expect(await listEnvFiles(root)).toEqual(['.env', '.env.local', '.env.production'])
    expect(await listEnvFiles(join(root, '없음'))).toEqual([])
  })
})

describe('walkFiles / FileSearch', () => {
  it('무거운 폴더와 링크된 폴더는 들어가지 않는다', async () => {
    const root = tmp()
    const outside = tmp()
    put(outside, 'secret.txt', '')
    put(root, 'src/주문 목록.vue', '')
    put(root, 'src/a/b/c.ts', '')
    put(root, 'node_modules/pkg/index.js', '')
    put(root, '.git/config', '')
    put(root, 'dist/app.js', '')
    put(root, '.env', '')
    symlinkSync(outside, join(root, 'link'), 'junction')
    expect((await walkFiles(root)).sort()).toEqual(['.env', 'src/a/b/c.ts', 'src/주문 목록.vue'])
    expect(await walkFiles(root, 2)).toHaveLength(2)
  })

  it('양쪽 루트에서 이름으로 찾는다', async () => {
    const be = tmp()
    const fe = tmp()
    put(be, 'src/주문.js', '')
    put(be, '.env', '')
    put(fe, 'src/pages/주문.vue', '')
    put(fe, '.env', '')
    put(fe, 'node_modules/주문/index.js', '')
    const search = new FileSearch()
    const roots = [{ id: 'backend' as const, path: be }, { id: 'frontend' as const, path: fe }]
    expect(await search.search(roots, '주문')).toEqual([
      { root: 'backend', path: 'src/주문.js' }, { root: 'frontend', path: 'src/pages/주문.vue' }
    ])
    expect(await search.search(roots, '.env')).toEqual([{ root: 'backend', path: '.env' }, { root: 'frontend', path: '.env' }])
    expect(await search.search(roots, '  ')).toEqual([])
    expect(await search.search([{ id: 'backend' as const, path: join(be, '없음') }], 'x')).toEqual([])
  })
})

describe('readFile', () => {
  it('글 파일은 본문과 줄바꿈·인코딩을, 그 밖에는 종류만 돌려준다', async () => {
    const root = tmp()
    put(root, '.env', 'A=1\r\nB=2\r\n')
    put(root, '한글 이름.txt', '가나다\n')
    put(root, 'bin.dat', Buffer.from([1, 2, 0, 3]))
    put(root, '로고.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]))
    put(root, 'big.log', Buffer.alloc(FILE_MAX_BYTES + 1, 0x61))
    expect(await readFile(root, '.env')).toMatchObject({ kind: 'text', text: 'A=1\r\nB=2\r\n', eol: 'crlf', encoding: 'utf8', size: 10 })
    expect(await readFile(root, '한글 이름.txt')).toMatchObject({ kind: 'text', text: '가나다\n', eol: 'lf' })
    expect(await readFile(root, 'bin.dat')).toMatchObject({ kind: 'binary', size: 4 })
    expect(await readFile(root, '로고.png')).toMatchObject({ kind: 'image', dataUrl: `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]).toString('base64')}` })
    expect(await readFile(root, 'big.log')).toMatchObject({ kind: 'tooLarge', size: FILE_MAX_BYTES + 1 })
  })

  it('없는 파일, 폴더, 루트 밖은 실패한다', async () => {
    const root = tmp()
    const outside = tmp()
    put(outside, 'secret.txt', '비밀')
    mkdirSync(join(root, 'src'))
    symlinkSync(outside, join(root, 'link'), 'junction')
    await expect(readFile(root, '없음.txt')).rejects.toThrow('찾지 못했습니다')
    await expect(readFile(root, 'src')).rejects.toThrow('폴더입니다')
    await expect(readFile(root, '../x')).rejects.toThrow(OUTSIDE_ROOT)
    await expect(readFile(root, 'link/secret.txt')).rejects.toThrow(OUTSIDE_ROOT)
    await expect(readFile(root, join(outside, 'secret.txt'))).rejects.toThrow(OUTSIDE_ROOT)
  })
})

describe('saveFile', () => {
  it('CRLF 와 BOM 을 그대로 두고 바뀐 줄만 달라진다', async () => {
    const root = tmp()
    const original = Buffer.from([...BOM, ...Buffer.from('DB_HOST=localhost\r\nDB_NAME=a업체\r\n')])
    put(root, '.env', original)
    const read = await readFile(root, '.env')
    if (read.kind !== 'text') throw new Error('글 파일이어야 한다')
    // 편집기는 LF 로 맞춘 본문을 보낸다
    const edited = read.text.replace(/\r\n/g, '\n').replace('a업체', 'b업체')
    const r = await saveFile(root, '.env', save(edited, { eol: read.eol, bom: read.encoding === 'utf8bom', expectedMtimeMs: read.mtimeMs }))
    expect(r.ok).toBe(true)
    expect([...readFileSync(join(root, '.env'))]).toEqual([...BOM, ...Buffer.from('DB_HOST=localhost\r\nDB_NAME=b업체\r\n')])
    // 임시 파일이 남지 않는다
    expect(readdirSync(root)).toEqual(['.env'])
  })

  it('고치지 않고 저장하면 바이트가 그대로다(LF, BOM 없음)', async () => {
    const root = tmp()
    const original = Buffer.from('A=1\nB=가\n\n# 끝에 줄바꿈 없음')
    put(root, 'a b/설정 파일.env', original)
    const read = await readFile(root, 'a b/설정 파일.env')
    if (read.kind !== 'text') throw new Error('글 파일이어야 한다')
    await saveFile(root, 'a b/설정 파일.env', save(read.text, { eol: read.eol, expectedMtimeMs: read.mtimeMs }))
    expect(readFileSync(join(root, 'a b', '설정 파일.env')).equals(original)).toBe(true)
  })

  it('디스크에서 바뀌었으면 저장하지 않고 알리고, force 면 덮어쓴다', async () => {
    const root = tmp()
    put(root, 'a.txt', '처음\n')
    const read = await readFile(root, 'a.txt')
    writeFileSync(join(root, 'a.txt'), '밖에서 고침\n')
    utimesSync(join(root, 'a.txt'), new Date(), new Date(Date.now() + 5000))
    const r = await saveFile(root, 'a.txt', save('내 수정\n', { expectedMtimeMs: read.mtimeMs }))
    expect(r).toMatchObject({ ok: false, reason: 'changed' })
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('밖에서 고침\n')
    const forced = await saveFile(root, 'a.txt', save('내 수정\n', { expectedMtimeMs: read.mtimeMs, force: true }))
    expect(forced.ok).toBe(true)
    expect(readFileSync(join(root, 'a.txt'), 'utf8')).toBe('내 수정\n')
    if (forced.ok) expect(await statFile(root, 'a.txt')).toEqual({ mtimeMs: forced.mtimeMs, size: forced.size })
  })

  it('디스크에서 사라졌으면 알리고, force 면 다시 만든다', async () => {
    const root = tmp()
    put(root, 'src/a.txt', 'x')
    const read = await readFile(root, 'src/a.txt')
    rmSync(join(root, 'src', 'a.txt'))
    expect(await statFile(root, 'src/a.txt')).toBeNull()
    expect(await saveFile(root, 'src/a.txt', save('y', { expectedMtimeMs: read.mtimeMs }))).toEqual({ ok: false, reason: 'deleted', mtimeMs: null })
    expect((await saveFile(root, 'src/a.txt', save('y', { force: true }))).ok).toBe(true)
    expect(readFileSync(join(root, 'src', 'a.txt'), 'utf8')).toBe('y')
  })

  it('루트 밖, 루트 자신, 폴더에는 쓰지 않는다', async () => {
    const root = tmp()
    const outside = tmp()
    put(outside, 'victim.txt', '원본')
    mkdirSync(join(root, 'src'))
    symlinkSync(outside, join(root, 'link'), 'junction')
    await expect(saveFile(root, '../victim.txt', save('x', { force: true }))).rejects.toThrow(OUTSIDE_ROOT)
    await expect(saveFile(root, 'link/victim.txt', save('x', { force: true }))).rejects.toThrow(OUTSIDE_ROOT)
    await expect(saveFile(root, 'link/new.txt', save('x', { force: true }))).rejects.toThrow(OUTSIDE_ROOT)
    await expect(saveFile(root, join(outside, 'victim.txt'), save('x', { force: true }))).rejects.toThrow(OUTSIDE_ROOT)
    await expect(saveFile(root, '', save('x', { force: true }))).rejects.toThrow()
    await expect(saveFile(root, 'src', save('x', { force: true }))).rejects.toThrow('폴더입니다')
    expect(readFileSync(join(outside, 'victim.txt'), 'utf8')).toBe('원본')
    expect(readdirSync(outside)).toEqual(['victim.txt'])
  })
})
