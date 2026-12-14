import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { IMPORT_META_FILE, defaultDumpDir, dumpFolderInfo, pathsOverlap, readImportRecord, resolveDumpDir, scanSqlFiles } from '../src/main/dbPaths'
import type { ClientProfile } from '../src/shared/client'
import type { DumpImportRecord } from '../src/shared/dumpImport'

const fe = { path: 'a', branch: 'b', command: 'c', cwd: '.', url: '' }
const plain: ClientProfile = { frontend: fe, backend: null, favorite: false }
const withSource = (path: string): ClientProfile => ({ ...plain, db: { path } })

describe('resolveDumpDir (항상 로컬)', () => {
  it('원본 폴더를 지정해도 로컬 {dataDir}/{업체}/db 를 쓴다', () => {
    expect(resolveDumpDir('C:\\data', 'A업체', withSource(' D:\\dumps\\a '))).toBe(join('C:\\data', 'A업체', 'db'))
  })
  it('지정하지 않아도 {dataDir}/{업체}/db', () => {
    expect(resolveDumpDir('C:\\data', 'A업체', plain)).toBe(join('C:\\data', 'A업체', 'db'))
    expect(resolveDumpDir('C:\\data', 'A업체', null)).toBe(join('C:\\data', 'A업체', 'db'))
    expect(resolveDumpDir('C:\\data', 'A업체', withSource('  '))).toBe(join('C:\\data', 'A업체', 'db'))
    expect(defaultDumpDir('C:\\data', 'A업체')).toBe(join('C:\\data', 'A업체', 'db'))
  })
  it('데이터 폴더가 미설정이면 원본이 있어도 빈 문자열(원본을 직접 읽지 않는다)', () => {
    expect(resolveDumpDir('', 'A업체', plain)).toBe('')
    expect(resolveDumpDir('', 'A업체', withSource('D:\\dumps\\a'))).toBe('')
    expect(defaultDumpDir('', 'A업체')).toBe('')
  })
  it('원본이 로컬 폴더와 겹치면(같음·안·밖) 원본을 그대로 쓴다', () => {
    const local = join('C:\\data', 'A업체', 'db')
    expect(resolveDumpDir('C:\\data', 'A업체', withSource(local))).toBe(resolve(local))
    expect(resolveDumpDir('C:\\data', 'A업체', withSource(join(local, 'sub')))).toBe(resolve(local, 'sub'))
    expect(resolveDumpDir('C:\\data', 'A업체', withSource(join('C:\\data', 'A업체')))).toBe(resolve('C:\\data', 'A업체'))
  })
})

describe('pathsOverlap', () => {
  it('같은 경로·포함 관계면 true, 이웃·빈 값이면 false', () => {
    expect(pathsOverlap('C:\\data\\a', 'C:\\data\\a\\')).toBe(true)
    expect(pathsOverlap('C:\\data', 'C:\\data\\a')).toBe(true)
    expect(pathsOverlap('C:\\data\\a\\x', 'C:\\data\\a')).toBe(true)
    expect(pathsOverlap('C:\\data\\a', 'C:\\data\\ab')).toBe(false)
    expect(pathsOverlap('', 'C:\\data')).toBe(false)
  })
})

function makeDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'kiri-db-'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}

describe('scanSqlFiles', () => {
  it('바로 아래 .sql 만 이름·크기와 함께 센다(하위 폴더·다른 확장자 제외)', async () => {
    const dir = makeDir({ 'b.SQL': 'xx', 'a.sql': 'x', 'readme.txt': '' })
    mkdirSync(join(dir, 'old.sql'))
    mkdirSync(join(dir, 'sub'))
    writeFileSync(join(dir, 'sub', 'c.sql'), '')
    const files = await scanSqlFiles(dir)
    expect(files.map((f) => [f.name, f.size])).toEqual([['a.sql', 1], ['b.SQL', 2]])
  })
})

describe('dumpFolderInfo', () => {
  it('원본 미지정: 로컬 .sql 수만', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kiri-data-'))
    mkdirSync(join(root, 'A업체', 'db'), { recursive: true })
    writeFileSync(join(root, 'A업체', 'db', 'a.sql'), '')
    const info = await dumpFolderInfo(root, 'A업체', plain)
    expect(info).toMatchObject({ path: join(root, 'A업체', 'db'), custom: false, exists: true, sqlCount: 1, sourceState: 'none', needsImport: false })
  })
  it('로컬 폴더가 없으면 exists false, 데이터 폴더가 없으면 빈 경로', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kiri-data-'))
    expect(await dumpFolderInfo(root, 'A업체', plain)).toMatchObject({ path: join(root, 'A업체', 'db'), exists: false, sqlCount: 0 })
    expect(await dumpFolderInfo('', 'A업체', withSource('D:\\dumps\\a'))).toMatchObject({ path: '', custom: true, exists: false, needsImport: false })
  })
  it('원본을 지정했고 가져온 기록이 없으면 needsImport, 원본은 직접 읽지 않는다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kiri-data-'))
    const src = makeDir({ 'a.sql': 'x', 'b.sql': 'y' })
    const info = await dumpFolderInfo(root, 'A업체', withSource(src))
    expect(info).toMatchObject({ path: join(root, 'A업체', 'db'), custom: true, source: src, exists: false, sqlCount: 0, sourceState: 'ok', sourceCount: 2, needsImport: true })
  })
  it('원본에 접근할 수 없으면 unreachable, 로컬 사본은 그대로 보인다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kiri-data-'))
    const local = join(root, 'A업체', 'db')
    mkdirSync(local, { recursive: true })
    writeFileSync(join(local, 'a.sql'), 'x')
    const record: DumpImportRecord = { source: join(root, 'usb'), importedAt: 1234, fileCount: 1, totalBytes: 1, files: [{ name: 'a.sql', size: 1, mtimeMs: 1 }] }
    writeFileSync(join(local, IMPORT_META_FILE), JSON.stringify(record))
    const info = await dumpFolderInfo(root, 'A업체', withSource(join(root, 'usb')))
    expect(info).toMatchObject({ sqlCount: 1, sourceState: 'unreachable', importedAt: 1234, needsImport: false })
    expect(readImportRecord(local)?.source).toBe(join(root, 'usb'))
  })
  it('원본이 로컬 폴더와 같으면 same', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kiri-data-'))
    const local = join(root, 'A업체', 'db')
    mkdirSync(local, { recursive: true })
    writeFileSync(join(local, 'a.sql'), '')
    expect(await dumpFolderInfo(root, 'A업체', withSource(local))).toMatchObject({ sourceState: 'same', sqlCount: 1, needsImport: false })
  })
})
