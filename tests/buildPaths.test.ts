import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceConfig } from '../src/shared/client'
import { deliveryDir, deliveryStamp, freeDeliveryDir, resolveBuildDir } from '../src/main/buildPaths'
import { buildBand, buildCommandOf, buildLabel, buildTargets, formatElapsed, idleBuild, type BuildStatus } from '../src/shared/build'

function repo(): string {
  return mkdtempSync(join(tmpdir(), 'siide-bp-'))
}
function config(path: string, over: Partial<ServiceConfig> = {}): ServiceConfig {
  return { path, branch: 'main', command: 'npm run dev', cwd: '.', url: '', ...over }
}

describe('resolveBuildDir', () => {
  it('buildPath 를 저장소 폴더 기준으로 푼다', () => {
    const dir = repo()
    mkdirSync(join(dir, 'out', 'web'), { recursive: true })
    expect(resolveBuildDir(config(dir, { buildPath: 'out/web' }))).toEqual({ dir: join(dir, 'out', 'web'), missing: '' })
  })
  it('실행 위치(cwd)가 아니라 저장소 폴더가 기준이다', () => {
    const dir = repo()
    mkdirSync(join(dir, 'app'))
    mkdirSync(join(dir, 'dist'))
    expect(resolveBuildDir(config(dir, { cwd: 'app', buildPath: 'dist' })).dir).toBe(join(dir, 'dist'))
  })
  it('절대 경로는 그대로 쓴다', () => {
    const out = repo()
    expect(resolveBuildDir(config(repo(), { buildPath: out })).dir).toBe(out)
  })
  it('적어 둔 폴더가 없으면 그 경로를 missing 으로 돌려준다', () => {
    const dir = repo()
    expect(resolveBuildDir(config(dir, { buildPath: 'dist' }))).toEqual({ dir: '', missing: join(dir, 'dist') })
  })
  it('폴더가 아니라 파일이면 없는 것으로 본다', () => {
    const dir = repo()
    writeFileSync(join(dir, 'dist'), '')
    expect(resolveBuildDir(config(dir, { buildPath: 'dist' })).missing).toBe(join(dir, 'dist'))
  })
  it('비워 뒀으면 저장소의 dist 가 있을 때만 그것을 쓴다', () => {
    const dir = repo()
    expect(resolveBuildDir(config(dir))).toEqual({ dir: '', missing: '' })
    expect(resolveBuildDir(config(dir, { buildPath: '  ' }))).toEqual({ dir: '', missing: '' })
    mkdirSync(join(dir, 'dist'))
    expect(resolveBuildDir(config(dir))).toEqual({ dir: join(dir, 'dist'), missing: '' })
  })
})

describe('납품 폴더 경로', () => {
  const at = new Date(2026, 11, 4, 9, 5, 7)
  it('시각은 YYYYMMDD-HHmmss', () => {
    expect(deliveryStamp(at)).toBe('20261204-090507')
    expect(deliveryStamp(new Date(2027, 0, 1, 23, 59, 59))).toBe('20270101-235959')
  })
  it('{데이터 폴더}/{업체}/builds/{시각}', () => {
    expect(deliveryDir('D:\\data', 'A업체', at)).toBe(join('D:\\data', 'A업체', 'builds', '20261204-090507'))
  })
  it('데이터 폴더가 미설정이면 빈 문자열', () => {
    expect(deliveryDir('', 'A업체', at)).toBe('')
    expect(deliveryDir('   ', 'A업체', at)).toBe('')
  })
  it('업체 폴더 이름은 DB 덤프 폴더와 같은 규칙(경로를 벗어나는 글자만 _ 로)', () => {
    expect(deliveryDir('D:\\data', '가나다(동탄)', at)).toBe(join('D:\\data', '가나다(동탄)', 'builds', '20261204-090507'))
    expect(deliveryDir('D:\\data', '..\\밖', at)).toBe(join('D:\\data', '.._밖', 'builds', '20261204-090507'))
    expect(deliveryDir('D:\\data', '..', at)).toBe(join('D:\\data', '_', 'builds', '20261204-090507'))
  })
  it('같은 초의 폴더가 이미 있으면 번호를 붙인다', () => {
    const taken = new Set(['x', 'x-2'])
    expect(freeDeliveryDir('y', (p) => taken.has(p))).toBe('y')
    expect(freeDeliveryDir('x', (p) => taken.has(p))).toBe('x-3')
  })
})

describe('빌드 상태 문구와 대상', () => {
  it('빌드 명령어가 있는 서비스만 대상이다', () => {
    const fe = config('a', { buildCommand: ' npm run build ' })
    const be = config('b')
    expect(buildCommandOf(fe)).toBe('npm run build')
    expect(buildCommandOf(be)).toBe('')
    expect(buildCommandOf(null)).toBe('')
    expect(buildTargets({ frontend: fe, backend: be, favorite: false })).toEqual(['frontend'])
    expect(buildTargets({ frontend: null, backend: { ...be, buildCommand: '  ' }, favorite: false })).toEqual([])
  })
  it('상태별 한 줄', () => {
    expect(buildLabel(idleBuild())).toBe('')
    expect(buildLabel({ ...idleBuild(), state: 'building' })).toBe('빌드 중…')
    expect(buildLabel({ ...idleBuild(), state: 'done', startedAt: 1000, endedAt: 13000 })).toBe('빌드 완료 · 12초')
    expect(buildLabel({ ...idleBuild(), state: 'done', copying: true })).toBe('빌드 결과 복사 중…')
    expect(buildLabel({ ...idleBuild(), state: 'failed', exitCode: 1 })).toBe('빌드 실패 · 코드 1')
    expect(buildLabel({ ...idleBuild(), state: 'failed' })).toBe('빌드 실패')
    expect(buildLabel({ ...idleBuild(), state: 'stopped' })).toBe('빌드 중지됨')
  })
  it('지금 시각을 주면 빌드 중에 경과 시간을 붙인다', () => {
    expect(buildLabel({ ...idleBuild(), state: 'building', startedAt: 1000 }, 13500)).toBe('빌드 중… · 12초')
    expect(buildLabel({ ...idleBuild(), state: 'building', startedAt: 0 }, 13500)).toBe('빌드 중…')
  })
})

describe('formatElapsed', () => {
  it('1초 단위로 적는다', () => {
    expect(formatElapsed(0)).toBe('0초')
    expect(formatElapsed(999)).toBe('0초')
    expect(formatElapsed(12_400)).toBe('12초')
    expect(formatElapsed(63_000)).toBe('1분 3초')
    expect(formatElapsed(3_725_000)).toBe('1시간 2분')
    expect(formatElapsed(-500)).toBe('0초')
  })
})

describe('buildBand', () => {
  const SINCE = 100_000
  const st = (over: Partial<BuildStatus>): BuildStatus => ({ ...idleBuild(), client: 'A업체', startedAt: SINCE + 10, ...over })

  it('묶음이 비면 null', () => {
    expect(buildBand([], SINCE, SINCE)).toBeNull()
  })
  it('하나만 빌드 중: 서비스 이름과 경과 시간', () => {
    const b = buildBand([{ id: 'frontend', status: st({ state: 'building' }) }], SINCE, SINCE + 12_010)
    expect(b).toMatchObject({ phase: 'running', text: '프론트엔드 빌드 중 · 12초', finished: 0, total: 1 })
  })
  it('끝난 것을 먼저, 도는 것을 뒤에 적는다', () => {
    const b = buildBand([
      { id: 'frontend', status: st({ state: 'building' }) },
      { id: 'backend', status: st({ state: 'done', endedAt: SINCE + 20_000 }) }
    ], SINCE, SINCE + 34_010)
    expect(b).toMatchObject({ phase: 'running', text: '백엔드 완료, 프론트엔드 빌드 중 · 34초', finished: 1, total: 2 })
  })
  it('복사 단계는 따로 적고 아직 끝나지 않은 것으로 센다', () => {
    const b = buildBand([{ id: 'backend', status: st({ state: 'done', copying: true, endedAt: SINCE + 5000 }) }], SINCE, SINCE + 6010)
    expect(b).toMatchObject({ phase: 'running', text: '백엔드 빌드 결과 복사 중 · 6초', finished: 0 })
  })
  it('묶음보다 먼저 시작한 상태(지난 빌드)는 대기 중으로 본다', () => {
    const b = buildBand([{ id: 'frontend', status: st({ state: 'done', startedAt: SINCE - 50_000, endedAt: SINCE - 1000 }) }], SINCE, SINCE + 2000)
    expect(b).toMatchObject({ phase: 'running', text: '프론트엔드 대기 중 · 2초' })
  })
  it('모두 성공하면 걸린 시간과 납품 폴더', () => {
    const b = buildBand([
      { id: 'frontend', status: st({ state: 'done', endedAt: SINCE + 40_010, outDir: 'D:/out/1' }) },
      { id: 'backend', status: st({ state: 'done', endedAt: SINCE + 52_010, outDir: 'D:/out/1' }) }
    ], SINCE, SINCE + 60_000)
    expect(b).toEqual({ phase: 'done', text: '빌드 완료 · 52초', finished: 2, total: 2, outDir: 'D:/out/1', note: '' })
  })
  it('실패가 있으면 어느 쪽이 실패했는지 적는다', () => {
    const b = buildBand([
      { id: 'frontend', status: st({ state: 'failed', exitCode: 1, endedAt: SINCE + 40_010 }) },
      { id: 'backend', status: st({ state: 'done', endedAt: SINCE + 30_010, outDir: 'D:/out/1' }) }
    ], SINCE, SINCE + 60_000)
    expect(b).toMatchObject({ phase: 'failed', text: '빌드 실패 — 프론트엔드 실패(코드 1), 백엔드 완료 · 40초', outDir: '' })
  })
  it('시작하지 못한 이유나 복사 실패 안내를 note 로 넘긴다', () => {
    const b = buildBand([{ id: 'backend', status: st({ state: 'failed', error: '폴더를 찾지 못했습니다: X', endedAt: SINCE + 10 }) }], SINCE, SINCE + 100)
    expect(b).toMatchObject({ phase: 'failed', text: '빌드 실패 — 백엔드 실패 · 0초', note: '폴더를 찾지 못했습니다: X' })
  })
  it('실패 없이 중지가 있으면 중지됨', () => {
    const b = buildBand([{ id: 'frontend', status: st({ state: 'stopped', endedAt: SINCE + 5010 }) }], SINCE, SINCE + 9000)
    expect(b).toMatchObject({ phase: 'stopped', text: '빌드 중지됨 — 프론트엔드 중지됨 · 5초' })
  })
})
