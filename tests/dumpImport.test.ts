import { describe, it, expect } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dumpFolderInfo, readImportRecord } from '../src/main/dbPaths'
import { DumpImporter, IMPORTING_SUFFIX, ImportCancelled, PREV_SUFFIX, importDumps, type TrashFn } from '../src/main/dumpImport'
import type { ClientProfile } from '../src/shared/client'
import { sameStamps, type DumpImportProgress } from '../src/shared/dumpImport'

const fe = { path: 'a', branch: 'b', command: 'c', cwd: '.', url: '' }
const withSource = (path: string): ClientProfile => ({ frontend: fe, backend: null, favorite: false, db: { path } })

function tmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix))
}
function makeSource(files: Record<string, string>): string {
  const dir = tmp('kiri-src-')
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}
function localWith(files: Record<string, string>): string {
  const root = tmp('kiri-data-')
  const dest = join(root, 'A업체', 'db')
  mkdirSync(dest, { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dest, name), text)
  return dest
}
/** 휴지통 대신 지운 경로를 기록만 하는 가짜(실제로는 지우지 않는다) */
function fakeTrash(): { trash: TrashFn; trashed: string[] } {
  const trashed: string[] = []
  return { trashed, trash: async (p) => { trashed.push(p) } }
}
const sqlNames = (dir: string): string[] => readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()

describe('importDumps', () => {
  it('원본의 .sql 을 임시 폴더로 복사한 뒤 교체하고 기록을 남긴다(원본은 그대로)', async () => {
    const src = makeSource({ 'a.sql': 'AAA', 'b.sql': 'BB', 'note.txt': 'x' })
    mkdirSync(join(src, 'sub'))
    writeFileSync(join(src, 'sub', 'c.sql'), 'C')
    const dest = join(tmp('kiri-data-'), 'A업체', 'db')
    mkdirSync(join(dest, '..'), { recursive: true })
    const { trash, trashed } = fakeTrash()
    const steps: number[] = []
    const r = await importDumps(src, dest, { trash, now: () => 42, onProgress: (s) => steps.push(s.bytesDone) })
    expect(sqlNames(dest)).toEqual(['a.sql', 'b.sql'])
    expect(readFileSync(join(dest, 'a.sql'), 'utf8')).toBe('AAA')
    expect(existsSync(`${dest}${IMPORTING_SUFFIX}`)).toBe(false)
    expect(r.record).toMatchObject({ source: src, importedAt: 42, fileCount: 2, totalBytes: 5 })
    expect(r.record.files.map((f) => f.name)).toEqual(['a.sql', 'b.sql'])
    expect(readImportRecord(dest)).toEqual(r.record)
    expect(steps[steps.length - 1]).toBe(5)
    expect(trashed).toEqual([])
    expect(readdirSync(src).sort()).toEqual(['a.sql', 'b.sql', 'note.txt', 'sub'])
  })

  it('밀려난 이전 로컬 덤프는 .prev 로 옮긴 뒤 휴지통으로 보낸다', async () => {
    const src = makeSource({ 'new.sql': 'N' })
    const dest = localWith({ 'old.sql': 'O' })
    const { trash, trashed } = fakeTrash()
    const r = await importDumps(src, dest, { trash })
    expect(sqlNames(dest)).toEqual(['new.sql'])
    expect(trashed).toEqual([`${dest}${PREV_SUFFIX}`])
    expect(r.note).toBe('')
  })

  it('휴지통으로 옮기지 못하면 .prev 로 한 세대 남기고 알린다. 다음 가져오기는 .prev-2 를 쓴다', async () => {
    const src = makeSource({ 'new.sql': 'N' })
    const dest = localWith({ 'old.sql': 'O' })
    const failing: TrashFn = async () => { throw new Error('잠김') }
    const r = await importDumps(src, dest, { trash: failing })
    expect(r.note).toContain(`${dest}${PREV_SUFFIX}`)
    expect(sqlNames(`${dest}${PREV_SUFFIX}`)).toEqual(['old.sql'])
    const r2 = await importDumps(src, dest, { trash: failing })
    expect(r2.note).toContain(`${dest}${PREV_SUFFIX}-2`)
    expect(sqlNames(`${dest}${PREV_SUFFIX}`)).toEqual(['old.sql'])
  })

  it('빈 로컬 폴더(등록 때 만든 것)는 휴지통에 보내지 않는다', async () => {
    const src = makeSource({ 'a.sql': 'A' })
    const dest = localWith({})
    const { trash, trashed } = fakeTrash()
    await importDumps(src, dest, { trash })
    expect(trashed).toEqual([])
    expect(sqlNames(dest)).toEqual(['a.sql'])
  })

  it('복사 도중 원본이 사라지면(USB 뽑힘) 실패하고 기존 로컬 덤프와 원본은 그대로', async () => {
    const src = makeSource({ 'a.sql': 'A', 'b.sql': 'B' })
    const dest = localWith({ 'old.sql': 'O' })
    const { trash, trashed } = fakeTrash()
    await expect(importDumps(src, dest, {
      trash,
      onProgress: (s) => { if (s.currentFile === 'a.sql') rmSync(join(src, 'b.sql'), { force: true }) }
    })).rejects.toThrow('원본 파일을 읽지 못했습니다')
    expect(sqlNames(dest)).toEqual(['old.sql'])
    expect(existsSync(`${dest}${IMPORTING_SUFFIX}`)).toBe(false)
    expect(trashed).toEqual([])
  })

  it('취소하면 ImportCancelled, 임시 폴더를 지우고 기존 로컬 덤프는 그대로', async () => {
    const src = makeSource({ 'a.sql': 'A', 'b.sql': 'B' })
    const dest = localWith({ 'old.sql': 'O' })
    const ctrl = new AbortController()
    const { trash } = fakeTrash()
    await expect(importDumps(src, dest, {
      trash, signal: ctrl.signal,
      onProgress: (s) => { if (s.currentFile === 'b.sql') ctrl.abort() }
    })).rejects.toBeInstanceOf(ImportCancelled)
    expect(sqlNames(dest)).toEqual(['old.sql'])
    expect(existsSync(`${dest}${IMPORTING_SUFFIX}`)).toBe(false)
  })

  it('원본에 접근할 수 없거나 .sql 이 없으면 시작하지 않는다', async () => {
    const dest = localWith({ 'old.sql': 'O' })
    const { trash } = fakeTrash()
    await expect(importDumps(join(tmp('kiri-x-'), 'none'), dest, { trash })).rejects.toThrow('원본 폴더에 연결할 수 없습니다')
    await expect(importDumps(makeSource({ 'x.txt': '' }), dest, { trash })).rejects.toThrow('.sql 파일이 없습니다')
    expect(sqlNames(dest)).toEqual(['old.sql'])
  })

  it('원본이 로컬 폴더와 겹치면 복사하지 않는다', async () => {
    const dest = localWith({ 'a.sql': 'A' })
    const { trash } = fakeTrash()
    await expect(importDumps(dest, dest, { trash })).rejects.toThrow('겹쳐')
    await expect(importDumps(join(dest, '..'), dest, { trash })).rejects.toThrow('겹쳐')
    expect(sqlNames(dest)).toEqual(['a.sql'])
  })
})

describe('변경 감지', () => {
  it('sameStamps: 이름(대소문자 무시)·크기·수정 시각이 모두 같아야 같다', () => {
    const a = [{ name: 'A.sql', size: 1, mtimeMs: 1000.4 }]
    expect(sameStamps(a, [{ name: 'a.sql', size: 1, mtimeMs: 1000 }])).toBe(true)
    expect(sameStamps(a, [{ name: 'a.sql', size: 2, mtimeMs: 1000 }])).toBe(false)
    expect(sameStamps(a, [{ name: 'a.sql', size: 1, mtimeMs: 2000 }])).toBe(false)
    expect(sameStamps(a, [])).toBe(false)
  })

  it('가져온 뒤 원본 파일이 바뀌거나 늘면 changed, 그대로면 ok', async () => {
    const src = makeSource({ 'a.sql': 'A' })
    const dest = localWith({})
    const dataDir = join(dest, '..', '..')
    await importDumps(src, dest, fakeTrash())
    expect(await dumpFolderInfo(dataDir, 'A업체', withSource(src))).toMatchObject({ sourceState: 'ok', needsImport: false, sqlCount: 1 })
    const later = new Date(Date.now() + 60_000)
    utimesSync(join(src, 'a.sql'), later, later)
    expect((await dumpFolderInfo(dataDir, 'A업체', withSource(src))).sourceState).toBe('changed')
    await importDumps(src, dest, fakeTrash())
    writeFileSync(join(src, 'b.sql'), 'B')
    expect((await dumpFolderInfo(dataDir, 'A업체', withSource(src))).sourceState).toBe('changed')
  })

  it('원본 경로를 바꾸면(예전 원본에서 가져온 기록) changed', async () => {
    const src = makeSource({ 'a.sql': 'A' })
    const other = makeSource({ 'a.sql': 'A' })
    const dest = localWith({})
    await importDumps(src, dest, fakeTrash())
    expect((await dumpFolderInfo(join(dest, '..', '..'), 'A업체', withSource(other))).sourceState).toBe('changed')
  })
})

describe('DumpImporter', () => {
  function setup(source: string, opts: { dataDir?: string } = {}): { importer: DumpImporter; events: DumpImportProgress[]; dataDir: string; profiles: Map<string, ClientProfile> } {
    const dataDir = opts.dataDir ?? tmp('kiri-data-')
    const events: DumpImportProgress[] = []
    const profiles = new Map<string, ClientProfile>([['A업체', withSource(source)]])
    const importer = new DumpImporter({
      dataDir: () => dataDir,
      profileOf: (c) => profiles.get(c) ?? null,
      clients: () => [...profiles.keys()],
      trash: async () => undefined,
      onChange: (p) => events.push(p),
      progressMs: 0
    })
    return { importer, events, dataDir, profiles }
  }

  it('start → wait: 진행을 알리고 done 으로 끝난다', async () => {
    const src = makeSource({ 'a.sql': 'AAAA', 'b.sql': 'BB' })
    const { importer, events, dataDir } = setup(src)
    const first = importer.start('A업체')
    expect(first.phase).toBe('running')
    expect(importer.busy('A업체')).toBe(true)
    expect(importer.start('A업체').startedAt).toBe(first.startedAt)
    const last = await importer.wait('A업체')
    expect(last).toMatchObject({ phase: 'done', fileCount: 2, bytesTotal: 6, bytesDone: 6, error: '' })
    expect(events[events.length - 1].phase).toBe('done')
    expect(sqlNames(join(dataDir, 'A업체', 'db'))).toEqual(['a.sql', 'b.sql'])
    expect(importer.busy('A업체')).toBe(false)
  })

  it('데이터 폴더가 없거나 원본이 겹치거나 막혀 있으면 시작하지 않는다', () => {
    const src = makeSource({ 'a.sql': 'A' })
    expect(() => setup(src, { dataDir: '' }).importer.start('A업체')).toThrow('데이터 폴더')
    const s = setup('')
    expect(() => s.importer.start('A업체')).toThrow('원본 폴더가 지정되지 않았습니다')
    const same = setup('')
    same.profiles.set('A업체', withSource(join(same.dataDir, 'A업체', 'db')))
    expect(() => same.importer.start('A업체')).toThrow('겹쳐')
    const blocked = new DumpImporter({
      dataDir: () => tmp('kiri-data-'), profileOf: () => withSource(src), clients: () => ['A업체'],
      trash: async () => undefined, onChange: () => undefined, blocked: () => '전환 중'
    })
    expect(() => blocked.start('A업체')).toThrow('전환 중')
  })

  it('원본이 없으면 failed 로 끝나고 로컬 사본은 그대로', async () => {
    const { importer, dataDir } = setup(join(tmp('kiri-x-'), 'usb'))
    const local = join(dataDir, 'A업체', 'db')
    mkdirSync(local, { recursive: true })
    writeFileSync(join(local, 'old.sql'), 'O')
    importer.start('A업체')
    const last = await importer.wait('A업체')
    expect(last?.phase).toBe('failed')
    expect(last?.error).toContain('원본 폴더에 연결할 수 없습니다')
    expect(sqlNames(local)).toEqual(['old.sql'])
  })

  it('cancel: cancelled 로 끝나고 임시 폴더를 남기지 않는다', async () => {
    const src = makeSource({ 'a.sql': 'A'.repeat(1024), 'b.sql': 'B' })
    const { importer, dataDir } = setup(src)
    importer.start('A업체')
    expect(importer.cancel('A업체')).toBe(true)
    const last = await importer.wait('A업체')
    expect(last?.phase).toBe('cancelled')
    expect(existsSync(join(dataDir, 'A업체', `db${IMPORTING_SUFFIX}`))).toBe(false)
    expect(importer.cancel('A업체')).toBe(false)
  })

  it('기존 업체 이행: 원본 지정·기록 없음·로컬 비어 있음이면 migrate 가 한 번 가져오고, 다시 부르면 하지 않는다', async () => {
    const src = makeSource({ 'a.sql': 'A' })
    const { importer, events, dataDir } = setup(src)
    expect(await importer.needsAutoImport('A업체')).toBe(true)
    await importer.migrate()
    expect(sqlNames(join(dataDir, 'A업체', 'db'))).toEqual(['a.sql'])
    expect(readImportRecord(join(dataDir, 'A업체', 'db'))?.source).toBe(src)
    const count = events.length
    await importer.migrate()
    expect(events.length).toBe(count)
    expect(await importer.needsAutoImport('A업체')).toBe(false)
  })

  it('이행하지 않는 경우: 원본 접근 불가, 로컬에 이미 .sql 이 있음(기록 없음)', async () => {
    const gone = setup(join(tmp('kiri-x-'), 'usb'))
    expect(await gone.importer.needsAutoImport('A업체')).toBe(false)
    await gone.importer.migrate()
    expect(gone.events).toEqual([])

    const src = makeSource({ 'a.sql': 'A' })
    const manual = setup(src)
    const local = join(manual.dataDir, 'A업체', 'db')
    mkdirSync(local, { recursive: true })
    writeFileSync(join(local, 'mine.sql'), 'M')
    expect(await manual.importer.needsAutoImport('A업체')).toBe(false)
    expect((await manual.importer.info('A업체'))).toMatchObject({ needsImport: true, sqlCount: 1 })
  })

  it('ensureImported: 이행이 필요하면 가져오고 기다린다', async () => {
    const src = makeSource({ 'a.sql': 'A' })
    const { importer, dataDir } = setup(src)
    const r = await importer.ensureImported('A업체')
    expect(r?.phase).toBe('done')
    expect(sqlNames(join(dataDir, 'A업체', 'db'))).toEqual(['a.sql'])
    expect(await importer.ensureImported('A업체')).toBeNull()
  })

  it('afterSave: 원본을 새로 지정·변경하면 시작, 그대로면 시작하지 않는다', async () => {
    const src = makeSource({ 'a.sql': 'A' })
    const { importer, profiles } = setup(src)
    expect(importer.afterSave('A업체', '')).toBe(true)
    await importer.wait('A업체')
    expect(importer.afterSave('A업체', src)).toBe(false)
    const other = makeSource({ 'b.sql': 'B' })
    profiles.set('A업체', withSource(other))
    expect(importer.afterSave('A업체', src)).toBe(true)
    const last = await importer.wait('A업체')
    expect(last?.phase).toBe('done')
    expect((await importer.info('A업체')).importing?.phase).toBe('done')
  })

  it('afterSave: 데이터 폴더가 없으면 시작하지 않는다', () => {
    const src = makeSource({ 'a.sql': 'A' })
    expect(setup(src, { dataDir: '' }).importer.afterSave('A업체', '')).toBe(false)
  })

  it('dispose: 진행 중인 가져오기를 취소하고 끝나기를 기다린다', async () => {
    const src = makeSource({ 'a.sql': 'A'.repeat(4096) })
    const { importer } = setup(src)
    importer.start('A업체')
    await importer.dispose()
    expect(importer.busy('A업체')).toBe(false)
    expect(['cancelled', 'done']).toContain(importer.progressOf('A업체')?.phase)
  })
})
