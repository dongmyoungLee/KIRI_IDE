import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ClientProfile, ServiceConfig } from '../src/shared/client'
import { buildBand, type BuildSnapshot } from '../src/shared/build'
import type { ServiceId } from '../src/shared/server'
import { isPidAlive } from '../src/main/processTree'
import { BuildRunner, type BuildRunnerOptions } from '../src/main/buildRunner'

const temp = (): string => mkdtempSync(join(tmpdir(), 'siide-build-'))

/** dist 폴더에 파일 하나를 만드는 가짜 빌드 */
const MAKE_DIST = `node -e "const fs=require('fs');fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/index.html','ok');console.log('built')"`
const FAIL = `node -e "console.log('line one');console.error('boom');process.exit(3)"`
const HANG = `node -e "console.log('pid '+process.pid);setInterval(()=>{},1000)"`
const SLOW = `node -e "setTimeout(()=>{require('fs').mkdirSync('dist',{recursive:true})},400)"`

function config(buildCommand: string, over: Partial<ServiceConfig> = {}): ServiceConfig {
  return { path: temp(), branch: 'main', command: 'npm run dev', cwd: '.', url: '', buildCommand, ...over }
}

interface Rig {
  runner: BuildRunner
  dataDir: string
  opened: string[]
  logs: Record<ServiceId, { text: string; mark: boolean }[]>
  states: BuildSnapshot[]
}

function rig(dataDir: string | null = null, extra: Partial<BuildRunnerOptions> = {}): Rig {
  const out: Rig = {
    runner: new BuildRunner(), dataDir: dataDir ?? temp(), opened: [], logs: { frontend: [], backend: [] }, states: []
  }
  out.runner = new BuildRunner({
    onStatus: (s) => out.states.push(s),
    log: (id, text, _level, mark) => out.logs[id].push({ text, mark: mark === true }),
    dataDir: () => out.dataDir,
    openFolder: async (path) => { out.opened.push(path); return '' },
    ...extra
  })
  return out
}

async function until(cond: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (cond()) return
    await new Promise((r) => setTimeout(r, 40))
  }
  throw new Error('조건이 시간 안에 충족되지 않았습니다')
}

let current: BuildRunner | null = null
afterEach(async () => {
  if (current) await current.dispose()
  current = null
})
function make(dataDir: string | null = null, extra: Partial<BuildRunnerOptions> = {}): Rig {
  const r = rig(dataDir, extra)
  current = r.runner
  return r
}

describe('BuildRunner', () => {
  it('성공: 결과를 납품 폴더에 복사하고 그 폴더를 연다(원본은 그대로)', async () => {
    const r = make()
    const c = config(MAKE_DIST)
    const s = await r.runner.build('A업체', 'frontend', c)
    expect(s.state).toBe('done')
    expect(s.client).toBe('A업체')
    expect(s.sourceDir).toBe(join(c.path, 'dist'))
    expect(s.note).toBe('')
    expect(s.copying).toBe(false)
    expect(s.outDir.startsWith(join(r.dataDir, 'A업체', 'builds'))).toBe(true)
    expect(/\d{8}-\d{6}$/.test(s.outDir)).toBe(true)
    expect(readFileSync(join(s.outDir, 'index.html'), 'utf8')).toBe('ok')
    expect(existsSync(join(c.path, 'dist', 'index.html'))).toBe(true)
    expect(r.opened).toEqual([s.outDir])
    // 납품 폴더 옆에 같은 이름의 zip 도 생긴다
    expect(existsSync(`${s.outDir}.zip`)).toBe(true)
    const texts = r.logs.frontend.map((l) => l.text)
    expect(texts.some((t) => t.startsWith('── 빌드 시작 ') && t.includes(MAKE_DIST))).toBe(true)
    expect(texts).toContain('built')
    expect(texts.some((t) => t.startsWith('── 빌드 완료 '))).toBe(true)
    expect(r.logs.frontend.filter((l) => l.mark).length).toBe(4)
    expect(r.states.some((x) => x.frontend.state === 'building')).toBe(true)
    expect(r.logs.backend).toEqual([])
  })

  it('실행 위치(cwd)에서 명령을 돌리고, 결과 폴더는 저장소 폴더 기준으로 찾는다', async () => {
    const r = make()
    const c = config(`node -e "require('fs').mkdirSync('../out')"`, { buildPath: 'out' })
    const sub = join(c.path, 'app')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(sub)
    const s = await r.runner.build('A업체', 'backend', { ...c, cwd: 'app' })
    expect(s.state).toBe('done')
    expect(s.sourceDir).toBe(join(c.path, 'out'))
    expect(existsSync(s.outDir)).toBe(true)
    expect(existsSync(join(s.outDir, 'backend'))).toBe(false)
  })

  it('실패: 종료 코드와 마지막 출력을 남기고 폴더를 만들지도 열지도 않는다', async () => {
    const r = make()
    const s = await r.runner.build('A업체', 'backend', config(FAIL))
    expect(s.state).toBe('failed')
    expect(s.exitCode).toBe(3)
    expect(s.tail).toEqual(expect.arrayContaining(['line one', 'boom']))
    expect(s.outDir).toBe('')
    expect(r.opened).toEqual([])
    expect(existsSync(join(r.dataDir, 'A업체', 'builds'))).toBe(false)
    expect(r.logs.backend.some((l) => l.mark && l.text === '── 빌드 실패 · 코드 3 ──')).toBe(true)
  })

  it('결과 폴더가 없으면 알리기만 하고 복사하지 않는다', async () => {
    const r = make()
    const c = config(`node -e "0"`, { buildPath: 'dist' })
    const s = await r.runner.build('A업체', 'frontend', c)
    expect(s.state).toBe('done')
    expect(s.note).toBe(`빌드는 끝났지만 결과 폴더를 찾지 못했습니다: ${join(c.path, 'dist')}`)
    expect(s.outDir).toBe('')
    expect(r.opened).toEqual([])
    expect(existsSync(join(r.dataDir, 'A업체', 'builds'))).toBe(false)
  })

  it('buildPath 가 비어 있고 dist 도 없으면 완료만 표시한다', async () => {
    const r = make()
    const s = await r.runner.build('A업체', 'frontend', config(`node -e "0"`))
    expect(s.state).toBe('done')
    expect(s.note).toBe('')
    expect(s.outDir).toBe('')
    expect(r.opened).toEqual([])
  })

  it('데이터 폴더가 미설정이면 복사하지 않고 안내한다', async () => {
    const r = make('')
    const s = await r.runner.build('A업체', 'frontend', config(MAKE_DIST))
    expect(s.state).toBe('done')
    expect(s.outDir).toBe('')
    expect(s.note).toContain('데이터 폴더가 설정되지 않아')
    expect(r.opened).toEqual([])
  })

  it('폴더나 명령이 잘못되면 시작하지 못한 이유를 남긴다', async () => {
    const r = make()
    const missing = await r.runner.build('A업체', 'frontend', config(MAKE_DIST, { path: join(temp(), '없는폴더') }))
    expect(missing.state).toBe('failed')
    expect(missing.error).toContain('폴더를 찾지 못했습니다')
    const empty = await r.runner.build('A업체', 'frontend', config('   '))
    expect(empty.state).toBe('failed')
    expect(empty.error).toBe('빌드 명령어가 비어 있습니다.')
  })

  it('중지: 프로세스 트리를 끝내고 중지됨으로 남긴다', async () => {
    const r = make()
    const running = r.runner.build('A업체', 'frontend', config(HANG))
    await until(() => r.logs.frontend.some((l) => l.text.startsWith('pid ')))
    const pid = Number(/pid (\d+)/.exec(r.logs.frontend.find((l) => l.text.startsWith('pid '))?.text ?? '')?.[1])
    expect(isPidAlive(pid)).toBe(true)
    expect(r.runner.isBuilding('frontend')).toBe(true)
    expect(await r.runner.stop('frontend')).toEqual({ ok: true })
    const s = await running
    expect(s.state).toBe('stopped')
    expect(isPidAlive(pid)).toBe(false)
    expect(r.opened).toEqual([])
    expect(r.logs.frontend.some((l) => l.mark && l.text.startsWith('── 빌드 중지 '))).toBe(true)
    // 돌고 있는 것이 없을 때의 중지는 아무 일도 하지 않는다
    expect(await r.runner.stop('frontend')).toEqual({ ok: true })
  })

  it('같은 서비스는 중복으로 돌리지 않고, 다른 서비스는 함께 돌 수 있다', async () => {
    const r = make()
    const first = r.runner.build('A업체', 'frontend', config(HANG))
    await until(() => r.logs.frontend.some((l) => l.text.startsWith('pid ')))
    const again = await r.runner.build('A업체', 'frontend', config(MAKE_DIST))
    expect(again.state).toBe('building')
    expect(r.logs.frontend.filter((l) => l.text.startsWith('── 빌드 시작 ')).length).toBe(1)
    const other = await r.runner.build('A업체', 'backend', config(MAKE_DIST))
    expect(other.state).toBe('done')
    await r.runner.stop('frontend')
    expect((await first).state).toBe('stopped')
  })

  it('모두 빌드: 동시에 돌리고, 둘 다 끝난 뒤 납품 폴더 하나에 모아 그 폴더만 연다', async () => {
    const r = make()
    const profile: ClientProfile = { frontend: config(SLOW), backend: config(MAKE_DIST), favorite: false }
    const done = r.runner.buildAll('A업체', profile)
    await until(() => r.states.some((s) => s.frontend.state === 'building' && s.backend.state === 'building'))
    await until(() => r.runner.snapshot().backend.state === 'done')
    // 프론트엔드가 아직 돌고 있으면 폴더를 열지 않는다
    if (r.runner.snapshot().frontend.state === 'building') expect(r.opened).toEqual([])
    const snap = await done
    expect(snap.frontend.state).toBe('done')
    expect(snap.backend.state).toBe('done')
    expect(snap.frontend.outDir).toBe(snap.backend.outDir)
    expect(r.opened).toEqual([snap.frontend.outDir])
    expect(readdirSync(snap.frontend.outDir).sort()).toEqual(['index.html'])
    expect(existsSync(join(snap.backend.outDir, 'index.html'))).toBe(true)
    expect(readdirSync(join(r.dataDir, 'A업체', 'builds')).length).toBe(2)
  })

  it('모두 빌드: 하나가 실패하면 성공한 쪽만 넣고, 빌드 명령어가 없는 서비스는 건너뛴다', async () => {
    const r = make()
    const snap = await r.runner.buildAll('A업체', { frontend: config(FAIL), backend: config(MAKE_DIST), favorite: false })
    expect(snap.frontend.state).toBe('failed')
    expect(snap.frontend.outDir).toBe('')
    expect(snap.backend.state).toBe('done')
    expect(readdirSync(snap.backend.outDir)).toEqual(['index.html'])
    expect(r.opened).toEqual([snap.backend.outDir])

    const r2 = rig()
    const only = await r2.runner.buildAll('A업체', { frontend: config(''), backend: config(MAKE_DIST), favorite: false })
    expect(only.frontend.state).toBe('idle')
    expect(only.backend.state).toBe('done')
    expect(r2.logs.frontend).toEqual([])
  })

  it('모두 빌드: 둘 다 실패하면 폴더를 만들지 않는다', async () => {
    const r = make()
    const snap = await r.runner.buildAll('A업체', { frontend: config(FAIL), backend: config(FAIL), favorite: false })
    expect(snap.frontend.state).toBe('failed')
    expect(snap.backend.state).toBe('failed')
    expect(r.opened).toEqual([])
    expect(existsSync(join(r.dataDir, 'A업체', 'builds'))).toBe(false)
  })

  it('같은 초에 다시 빌드하면 다른 납품 폴더를 쓰고, 마지막 납품 폴더를 다시 열 수 있다', async () => {
    const r = make()
    const a = await r.runner.build('A업체', 'frontend', config(MAKE_DIST))
    const b = await r.runner.build('A업체', 'frontend', config(MAKE_DIST))
    expect(a.outDir).not.toBe(b.outDir)
    await r.runner.openDelivery('frontend')
    expect(r.opened).toEqual([a.outDir, b.outDir, b.outDir])
    await expect(r.runner.openDelivery('backend')).rejects.toThrow('납품 폴더가 없습니다.')
  })

  describe('모두 빌드의 DB 포함', () => {
    /** DbOps.dump 처럼 {dir}.tmp 에 받은 뒤 dir 로 바꿔치기하는 가짜. 실제 MySQL 에는 접속하지 않는다 */
    function fakeDump(calls: string[], seen: { dumping: boolean[] }, runner: () => BuildRunner): BuildRunnerOptions['dumpDb'] {
      return async (dir, onProgress) => {
        calls.push(dir)
        seen.dumping.push(runner().dumping)
        const tables = ['a', 'b']
        mkdirSync(`${dir}.tmp`, { recursive: true })
        onProgress(0, tables.length)
        tables.forEach((t, i) => {
          writeFileSync(join(`${dir}.tmp`, `${t}.sql`), `-- ${t}`)
          onProgress(i + 1, tables.length)
        })
        renameSync(`${dir}.tmp`, dir)
        return tables.length
      }
    }
    /** zip 안의 항목(앞의 ./ 를 떼고 / 로) */
    function zipEntries(zip: string): string[] {
      const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
      return execFileSync(tar, ['-t', '-f', zip], { encoding: 'utf8' })
        .split(/\r?\n/).map((l) => l.trim().replace(/\\/g, '/')).filter((l) => l !== '' && !l.endsWith('/')).map((l) => { if (l.startsWith('./')) throw new Error('zip 항목이 ./ 로 시작한다: ' + l); return l.replace(/^\d{8}-\d{6}(-\d+)?\//, '') })
    }
    const MAKE_DIST_WITH_DB = `node -e "const fs=require('fs');fs.mkdirSync('dist/db',{recursive:true});fs.writeFileSync('dist/db/keep.txt','mine');console.log('built')"`

    it('체크하지 않으면 DB 를 내보내지 않는다', async () => {
      const calls: string[] = []
      const seen = { dumping: [] as boolean[] }
      let r: Rig | null = null
      r = make(null, { dumpDb: fakeDump(calls, seen, () => (r as Rig).runner) })
      const snap = await r.runner.buildAll('A업체', { frontend: config(MAKE_DIST), backend: null, favorite: false })
      expect(snap.frontend.state).toBe('done')
      expect(calls).toEqual([])
      expect(readdirSync(snap.frontend.outDir)).toEqual(['index.html'])
      expect(zipEntries(`${snap.frontend.outDir}.zip`)).toEqual(['index.html'])
    })

    it('체크하면 zip 과 같은 자리의 {시각}-db 에 .sql 을 내보내고, zip 에는 빌드 폴더와 db 폴더가 함께 들어간다', async () => {
      const calls: string[] = []
      const seen = { dumping: [] as boolean[] }
      let r: Rig | null = null
      r = make(null, { dumpDb: fakeDump(calls, seen, () => (r as Rig).runner), dbBlocked: () => '' })
      const snap = await r.runner.buildAll('A업체', { frontend: config(MAKE_DIST), backend: config(MAKE_DIST), favorite: false }, true)
      const out = snap.frontend.outDir
      expect(calls).toEqual([`${out}-db`])
      // 내보내는 동안은 dumping 이 켜져 있고, 끝나면 꺼진다
      expect(seen.dumping).toEqual([true])
      expect(r.runner.dumping).toBe(false)
      expect(readdirSync(`${out}-db`).sort()).toEqual(['a.sql', 'b.sql'])
      expect(readdirSync(out)).toEqual(['index.html'])
      expect(zipEntries(`${out}.zip`).sort()).toEqual(['db/a.sql', 'db/b.sql', 'index.html'])
      expect(snap.frontend.note).toBe('')
      expect(snap.frontend.dbDump).toBeNull()
      expect(snap.frontend.copying).toBe(false)
      // 진행 중 상태와 진행 띠 글자
      expect(r.states.some((s) => s.backend.copying && s.backend.dbDump?.done === 1 && s.backend.dbDump.total === 2)).toBe(true)
      const mid = r.states.find((s) => s.backend.dbDump?.done === 1)
      expect(mid).toBeDefined()
      if (mid) {
        const band = buildBand([{ id: 'frontend', status: mid.frontend }, { id: 'backend', status: mid.backend }], 0, Date.now())
        expect(band?.phase).toBe('running')
        expect(band?.text.startsWith('DB 내보내는 중 1/2 · ')).toBe(true)
      }
      for (const id of ['frontend', 'backend'] as const) {
        const marks = r.logs[id].filter((l) => l.mark).map((l) => l.text)
        expect(marks.some((t) => t.startsWith('── DB 내보내기 시작 ') && t.includes(`${out}-db`))).toBe(true)
        expect(marks.some((t) => t.startsWith('── DB 내보내기 완료 ') && t.includes('파일 2개'))).toBe(true)
      }
    })

    it('내보내기가 실패해도 빌드 결과와 zip 은 만들고, 반쯤 만든 db 는 치운다', async () => {
      const r = make(null, {
        dbBlocked: () => '',
        dumpDb: async (dir, onProgress) => {
          mkdirSync(dir, { recursive: true })
          writeFileSync(join(dir, 'half.sql'), '-- half')
          mkdirSync(`${dir}.tmp`, { recursive: true })
          onProgress(1, 3)
          throw new Error('3개 중 2개 테이블을 저장하지 못했습니다: b, c\nmysqldump: Got error')
        }
      })
      const snap = await r.runner.buildAll('A업체', { frontend: config(MAKE_DIST), backend: null, favorite: false }, true)
      const out = snap.frontend.outDir
      expect(snap.frontend.state).toBe('done')
      expect(readdirSync(out)).toEqual(['index.html'])
      expect(existsSync(`${out}-db`)).toBe(false)
      expect(existsSync(`${out}-db.tmp`)).toBe(false)
      expect(existsSync(`${out}.zip`)).toBe(true)
      expect(zipEntries(`${out}.zip`)).toEqual(['index.html'])
      expect(snap.frontend.note).toContain('DB 를 내보내지 못했습니다')
      expect(snap.frontend.note).toContain('2개 테이블을 저장하지 못했습니다')
      expect(r.runner.dumping).toBe(false)
      expect(r.opened).toEqual([out])
      const fail = r.logs.frontend.find((l) => l.mark && l.text.startsWith('── DB 내보내기 실패 '))
      expect(fail?.text).toContain('mysqldump: Got error')
      expect(fail?.text.includes('\n')).toBe(false)
    })

    it('빌드 결과에 db 폴더가 있어도 건드리지 않는다', async () => {
      const calls: string[] = []
      const seen = { dumping: [] as boolean[] }
      let r: Rig | null = null
      r = make(null, { dumpDb: fakeDump(calls, seen, () => (r as Rig).runner), dbBlocked: () => '' })
      const snap = await r.runner.buildAll('A업체', { frontend: config(MAKE_DIST_WITH_DB), backend: null, favorite: false }, true)
      const out = snap.frontend.outDir
      expect(calls).toEqual([`${out}-db`])
      expect(readdirSync(join(out, 'db'))).toEqual(['keep.txt'])
      expect(readFileSync(join(out, 'db', 'keep.txt'), 'utf8')).toBe('mine')
      expect(readdirSync(`${out}-db`).sort()).toEqual(['a.sql', 'b.sql'])
      expect(zipEntries(`${out}.zip`).sort()).toEqual(['db/a.sql', 'db/b.sql', 'db/keep.txt'])
    })

    it('성공한 빌드가 없으면 납품 폴더도 DB 내보내기도 없다', async () => {
      const calls: string[] = []
      const seen = { dumping: [] as boolean[] }
      let r: Rig | null = null
      r = make(null, { dumpDb: fakeDump(calls, seen, () => (r as Rig).runner), dbBlocked: () => '' })
      const snap = await r.runner.buildAll('A업체', { frontend: config(FAIL), backend: config(FAIL), favorite: false }, true)
      expect(snap.frontend.state).toBe('failed')
      expect(calls).toEqual([])
      expect(existsSync(join(r.dataDir, 'A업체', 'builds'))).toBe(false)
    })

    it('막혀 있으면(전환 중 등) DB 만 건너뛰고 이유를 남긴다', async () => {
      const calls: string[] = []
      const seen = { dumping: [] as boolean[] }
      let r: Rig | null = null
      r = make(null, { dumpDb: fakeDump(calls, seen, () => (r as Rig).runner), dbBlocked: () => '업체 전환이 진행 중입니다.' })
      const snap = await r.runner.buildAll('A업체', { frontend: config(MAKE_DIST), backend: null, favorite: false }, true)
      expect(calls).toEqual([])
      expect(readdirSync(snap.frontend.outDir)).toEqual(['index.html'])
      expect(existsSync(`${snap.frontend.outDir}.zip`)).toBe(true)
      expect(snap.frontend.note).toBe('DB 는 내보내지 않았습니다: 업체 전환이 진행 중입니다.')
      expect(r.logs.frontend.some((l) => l.mark && l.text.startsWith('── DB 내보내기 건너뜀 ') && l.text.includes('업체 전환이 진행 중입니다.'))).toBe(true)
    })
  })

  it('dispose 는 돌고 있는 빌드를 정리한다', async () => {
    const r = make()
    const running = r.runner.build('A업체', 'backend', config(HANG))
    await until(() => r.logs.backend.some((l) => l.text.startsWith('pid ')))
    const pid = Number(/pid (\d+)/.exec(r.logs.backend.find((l) => l.text.startsWith('pid '))?.text ?? '')?.[1])
    await r.runner.dispose()
    expect((await running).state).toBe('stopped')
    expect(isPidAlive(pid)).toBe(false)
  })
})
