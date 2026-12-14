import { describe, expect, it } from 'vitest'
import {
  STEP_IDS, STEP_LABELS, serverFailureText, serverOfStep, stepLabel, dbPillText, dropStatements, findStash, formatMs, isCancellable, overallFraction, packageChanged, parseStashLabel,
  parseStashList, parseTableList, planRollback, planSteps, quoteIdent, redact, repoKey, repoTargets, runPool, stashLabel,
  stashOwner, stepPosition, summarizeStderr, progressTitle, withRo,
  type JournalEntry, type StepProgress, type SwitchOptions, type SwitchProgress
} from '../src/shared/switch'
import type { ClientProfile, ServiceConfig } from '../src/shared/client'

const OPT: SwitchOptions = { saveWork: false, skipDb: false, dbSource: 'original' }

function svc(path: string, branch: string): ServiceConfig {
  return { path, branch, command: 'npm run dev', cwd: '.', url: '' }
}

function progress(steps: StepProgress[], over: Partial<SwitchProgress> = {}): SwitchProgress {
  return {
    runId: 1, mode: 'switch', from: 'A업체', to: 'B업체', options: OPT, phase: 'running', steps, startedAt: 0, endedAt: null,
    cancelRequested: false, failure: null, rollback: null, dbPartial: false, resumeFrom: null, ...over
  }
}

describe('planSteps', () => {
  it('전환은 단계를 순서대로 만든다(IP 모두 허용을 고르면 전체 단계)', () => {
    const steps = planSteps('switch', { ...OPT, saveWork: true, allowAllIps: true }, 'A업체')
    expect(steps.map((s) => s.id)).toEqual(STEP_IDS)
    expect(steps.every((s) => s.state === 'pending')).toBe(true)
  })
  it('작업본 저장을 고르지 않으면 4단계는 건너뜀', () => {
    const s = planSteps('switch', OPT, 'A업체').find((x) => x.id === 'dbSave')
    expect(s?.state).toBe('skipped')
    expect(s?.note).toBe('선택 안 함')
  })
  it('현재 업체가 없으면 작업본 저장을 골랐어도 4단계는 건너뜀', () => {
    const s = planSteps('switch', { ...OPT, saveWork: true }, '').find((x) => x.id === 'dbSave')
    expect(s?.state).toBe('skipped')
    expect(s?.note).toBe('현재 업체 없음')
  })
  it('DB 교체 건너뛰기를 고르면 5단계는 건너뜀', () => {
    const s = planSteps('switch', { ...OPT, skipDb: true }, 'A업체').find((x) => x.id === 'dbImport')
    expect(s?.state).toBe('skipped')
    expect(s?.note).toBe('건너뛰기 선택')
  })
  it('서버 시작 건너뛰기를 고르면 서버 단계(서비스별)는 모두 건너뜀(할 일 대기열의 가벼운 전환)', () => {
    const steps = planSteps('switch', { ...OPT, skipDb: true, skipStart: true }, 'A업체')
    expect(steps.filter((s) => s.state === 'skipped').map((s) => s.id)).toEqual(['dbSave', 'dbImport', 'startBackend', 'startFrontend'])
    expect(steps.find((s) => s.id === 'startBackend')?.note).toBe('건너뛰기 선택')
    expect(planSteps('switch', OPT, 'A업체').find((s) => s.id === 'startBackend')?.state).toBe('pending')
    // DB 만 다시 넣기에는 적용되지 않는다
    expect(planSteps('dbOnly', { ...OPT, skipStart: true }, 'A업체').find((s) => s.id === 'startFrontend')?.state).toBe('pending')
  })
  it('서버 시작은 백엔드 → 프론트엔드 순의 서비스별 단계이고, 등록된 서비스만 넣는다', () => {
    expect(planSteps('switch', OPT, 'A업체').map((s) => s.id)).toEqual(
      ['stop', 'stash', 'checkout', 'dbSave', 'dbImport', 'install', 'restore', 'startBackend', 'startFrontend'])
    expect(planSteps('switch', OPT, 'A업체', null, ['backend']).map((s) => s.id).slice(-2)).toEqual(['restore', 'startBackend'])
    expect(planSteps('dbOnly', OPT, 'A업체', null, ['frontend']).map((s) => s.id)).toEqual(['stop', 'dbImport', 'startFrontend'])
    expect(STEP_LABELS.startBackend).toBe('백엔드 서버 시작')
    expect(STEP_LABELS.startFrontend).toBe('프론트엔드 서버 시작')
  })
  it('IP 모두 허용은 고른 경우에만 DB 교체 바로 뒤(서버 시작 앞)에 생긴다', () => {
    expect(planSteps('switch', OPT, 'A업체').some((s) => s.id === 'allowIps')).toBe(false)
    const ids = planSteps('switch', { ...OPT, allowAllIps: true }, 'A업체').map((s) => s.id)
    expect(ids).toEqual(['stop', 'stash', 'checkout', 'dbSave', 'dbImport', 'allowIps', 'install', 'restore', 'startBackend', 'startFrontend'])
    expect(planSteps('dbOnly', { ...OPT, allowAllIps: true }, 'A업체').map((s) => s.id)).toEqual(['stop', 'dbImport', 'allowIps', 'startBackend', 'startFrontend'])
    expect(planSteps('dbSave', { ...OPT, allowAllIps: true }, 'A업체').map((s) => s.id)).toEqual(['dbSave'])
    expect(planSteps('switch', { ...OPT, allowAllIps: true, skipDb: true }, 'A업체').find((s) => s.id === 'allowIps'))
      .toMatchObject({ state: 'skipped', note: 'DB 를 교체하지 않음' })
    expect(STEP_LABELS.allowIps).toBe('IP 모두 허용')
  })
  it('DB 만 다시 넣기는 서버 종료, DB 교체, 서버 시작(서비스별)만', () => {
    expect(planSteps('dbOnly', OPT, 'A업체').map((s) => s.id)).toEqual(['stop', 'dbImport', 'startBackend', 'startFrontend'])
  })
  it('서버 단계 실패는 제목과 문구로 구분한다', () => {
    const base = { mode: 'switch' as const, from: 'A업체', to: 'B업체', startedAt: 0, endedAt: 1 }
    expect(progressTitle({ ...base, phase: 'failed', failure: { step: 'startBackend', message: '', detail: '' } })).toBe('B업체 세팅: 서버 시작 실패')
    expect(progressTitle({ ...base, phase: 'failed', failure: { step: 'checkout', message: '', detail: '' } })).toBe('B업체 세팅 실패')
    expect(serverFailureText({ mode: 'switch', options: OPT })).toBe('코드와 DB 는 전환됐고 서버만 시작하지 못했습니다.')
    expect(serverFailureText({ mode: 'switch', options: { ...OPT, skipDb: true } })).toBe('코드는 전환됐고 서버만 시작하지 못했습니다.')
    expect(serverFailureText({ mode: 'dbOnly', options: OPT })).toBe('DB 는 교체됐고 서버만 시작하지 못했습니다.')
    expect(stepLabel('start')).toBe('서버 시작')
    expect(serverOfStep('startFrontend')).toBe('frontend')
    expect(serverOfStep('dbImport')).toBeNull()
  })
  it('작업본 저장은 한 단계', () => {
    expect(planSteps('dbSave', OPT, 'A업체').map((s) => s.id)).toEqual(['dbSave'])
  })
  it('이어서 다시 시도하면 앞 단계는 이전 시도에서 끝난 것으로 표시한다', () => {
    const steps = planSteps('switch', OPT, 'A업체', 'dbImport')
    expect(steps.slice(0, 4).map((s) => s.state)).toEqual(['done', 'done', 'done', 'skipped'])
    expect(steps[0].note).toBe('이전 시도에서 완료')
    expect(steps[4].state).toBe('pending')
  })
})

describe('진행률', () => {
  const base = planSteps('switch', OPT, 'A업체')
  it('stepPosition 은 진행 중인 단계의 번호와 전체 수', () => {
    const steps = base.map((s, i) => (i < 2 ? { ...s, state: 'done' as const } : i === 2 ? { ...s, state: 'running' as const } : s))
    expect(stepPosition(steps)).toEqual({ index: 3, total: 9, id: 'checkout' })
  })
  it('진행 중인 단계가 없으면 끝난 단계 수를 센다', () => {
    expect(stepPosition(base)).toEqual({ index: 0, total: 9, id: null })
    const all = base.map((s) => ({ ...s, state: 'done' as const }))
    expect(stepPosition(all)).toEqual({ index: 9, total: 9, id: null })
  })
  it('overallFraction 은 끝난 단계와 진행 중인 단계의 파일 진행률을 합친다', () => {
    const steps = base.map((s, i) => {
      if (i < 4) return { ...s, state: i === 3 ? 'skipped' as const : 'done' as const }
      if (i === 4) return { ...s, state: 'running' as const, count: { done: 70, total: 140, unit: '파일' } }
      return s
    })
    expect(overallFraction(steps)).toBeCloseTo(4.5 / 9)
  })
  it('파일 수가 0 이어도 나누기 오류가 없다', () => {
    const steps = planSteps('switch', { ...OPT, saveWork: true }, 'A업체').map((s, i) => (i === 0 ? { ...s, state: 'running' as const, count: { done: 0, total: 0, unit: '파일' } } : s))
    expect(overallFraction(steps)).toBe(0)
    expect(overallFraction([])).toBe(0)
  })
})

describe('isCancellable', () => {
  const base = planSteps('switch', OPT, 'A업체')
  const at = (idx: number): StepProgress[] =>
    base.map((s, i) => (i < idx ? { ...s, state: s.state === 'skipped' ? 'skipped' as const : 'done' as const } : i === idx ? { ...s, state: 'running' as const } : s))
  it('DB 교체 전 단계에서는 취소할 수 있다', () => {
    expect(isCancellable(progress(at(0)))).toBe(true)
    expect(isCancellable(progress(at(2)))).toBe(true)
  })
  it('DB 교체가 시작되면 취소할 수 없다', () => {
    expect(isCancellable(progress(at(4)))).toBe(false)
    expect(isCancellable(progress(at(5)))).toBe(false)
    expect(isCancellable(progress(at(7)))).toBe(false)
  })
  it('DB 를 건너뛰는 전환은 패키지 설치까지 취소할 수 있고 복원부터는 안 된다', () => {
    const skip = planSteps('switch', { ...OPT, skipDb: true }, 'A업체')
    const run = (idx: number): StepProgress[] => skip.map((s, i) => (i === idx ? { ...s, state: 'running' as const } : i < idx && s.state === 'pending' ? { ...s, state: 'done' as const } : s))
    expect(isCancellable(progress(run(5)))).toBe(true)
    expect(isCancellable(progress(run(6)))).toBe(false)
  })
  it('서버 시작을 건너뛰는 전환도 패키지 설치까지 취소할 수 있다', () => {
    const light = planSteps('switch', { ...OPT, skipDb: true, skipStart: true }, 'A업체')
    const run = (idx: number): StepProgress[] => light.map((s, i) => (i === idx ? { ...s, state: 'running' as const } : i < idx && s.state === 'pending' ? { ...s, state: 'done' as const } : s))
    const opts = { options: { ...OPT, skipDb: true, skipStart: true } }
    expect(isCancellable(progress(run(1), opts))).toBe(true)
    expect(isCancellable(progress(run(5), opts))).toBe(true)
    expect(isCancellable(progress(run(6), opts))).toBe(false)
  })
  it('이미 취소를 요청했거나 끝난 전환은 취소할 수 없다', () => {
    expect(isCancellable(progress(at(1), { cancelRequested: true }))).toBe(false)
    expect(isCancellable(progress(at(1), { phase: 'rollingBack' }))).toBe(false)
    expect(isCancellable(progress(at(1), { phase: 'done' }))).toBe(false)
  })
  it('DB 만 다시 넣기와 작업본 저장은 취소할 수 없다', () => {
    const steps = planSteps('dbOnly', OPT, 'A업체').map((s, i) => (i === 0 ? { ...s, state: 'running' as const } : s))
    expect(isCancellable(progress(steps, { mode: 'dbOnly' }))).toBe(false)
  })
})

describe('stash 이름표', () => {
  it('kiri:업체:시각 형태로 만든다', () => {
    expect(stashLabel('A업체', new Date(2026, 11, 3, 14, 5, 9))).toBe('kiri:A업체:20261203-140509')
  })
  it('현재 업체가 없으면 (없음)', () => {
    expect(stashLabel('', new Date(2026, 0, 2, 3, 4, 5))).toBe('kiri:(없음):20260102-030405')
  })
  it('git 이 붙인 "On 브랜치:" 접두사가 있어도 읽는다', () => {
    expect(parseStashLabel('On client-a: kiri:A업체:20261203-140509')).toEqual({ client: 'A업체', stamp: '20261203-140509' })
    expect(parseStashLabel('kiri:가나다(동탄):20261203-140509')).toEqual({ client: '가나다(동탄)', stamp: '20261203-140509' })
    expect(parseStashLabel('On feature/x: kiri:(없음):20261203-140509')).toEqual({ client: '', stamp: '20261203-140509' })
  })
  it('이 앱이 만든 것이 아니면 null', () => {
    expect(parseStashLabel('WIP on main: 1a2b3c4 메시지')).toBeNull()
    expect(parseStashLabel('On main: 내가 직접 보관')).toBeNull()
    expect(parseStashLabel('On main: kiri:A업체')).toBeNull()
    expect(parseStashLabel('On main: kiri:A업체:어제')).toBeNull()
  })
  it('stash 목록 출력을 읽는다', () => {
    const out = 'stash@{0}\taaa111\tOn b: kiri:B업체:20261203-150000\nstash@{1}\tbbb222\tWIP on main: 1a2b3c x\nstash@{2}\tccc333\tOn a: kiri:A업체:20261203-140000\n'
    expect(parseStashList(out)).toEqual([
      { index: 0, hash: 'aaa111', subject: 'On b: kiri:B업체:20261203-150000' },
      { index: 1, hash: 'bbb222', subject: 'WIP on main: 1a2b3c x' },
      { index: 2, hash: 'ccc333', subject: 'On a: kiri:A업체:20261203-140000' }
    ])
    expect(parseStashList('')).toEqual([])
  })
  it('그 업체 이름표가 붙은 가장 최근 것을 고른다', () => {
    const list = parseStashList([
      'stash@{0}\tb0\tOn b: kiri:B업체:20261203-150000',
      'stash@{1}\tb1\tOn a: kiri:A업체:20261203-140000',
      'stash@{2}\tb2\tOn a: kiri:A업체:20261201-090000',
      'stash@{3}\tb3\tOn a: kiri:A업체2:20261203-160000'
    ].join('\n'))
    expect(findStash(list, 'A업체')?.hash).toBe('b1')
    expect(findStash(list, 'A업체2')?.hash).toBe('b3')
    expect(findStash(list, 'C업체')).toBeNull()
    expect(findStash(list, '')).toBeNull()
  })
})

describe('저장소 묶기와 보관 이름', () => {
  it('repoKey 는 대소문자와 구분자, 끝 구분자를 무시한다', () => {
    expect(repoKey('C:\\Work\\FE\\')).toBe(repoKey('c:/work/fe'))
    expect(repoKey('  C:\\Work\\FE ')).toBe('c:\\work\\fe')
  })
  it('프론트와 백의 저장소를 돌려준다', () => {
    const profile: ClientProfile = { frontend: svc('C:\\w\\fe', 'a-fe'), backend: svc('C:\\w\\be', 'a-be'), favorite: false }
    expect(repoTargets(profile)).toEqual({
      ok: true,
      repos: [
        { key: 'c:\\w\\fe', path: 'C:\\w\\fe', branch: 'a-fe', services: ['frontend'] },
        { key: 'c:\\w\\be', path: 'C:\\w\\be', branch: 'a-be', services: ['backend'] }
      ]
    })
  })
  it('같은 폴더를 같은 브랜치로 쓰면 하나로 묶는다', () => {
    const profile: ClientProfile = { frontend: svc('C:\\w\\mono', 'a'), backend: svc('c:/w/mono/', 'a'), favorite: false }
    const r = repoTargets(profile)
    expect(r.ok && r.repos).toEqual([{ key: 'c:\\w\\mono', path: 'C:\\w\\mono', branch: 'a', services: ['frontend', 'backend'] }])
  })
  it('같은 폴더에 브랜치가 다르면 전환할 수 없다', () => {
    const profile: ClientProfile = { frontend: svc('C:\\w\\mono', 'a'), backend: svc('C:\\w\\mono', 'b'), favorite: false }
    expect(repoTargets(profile)).toEqual({ ok: false, error: '프론트엔드와 백엔드가 같은 폴더인데 브랜치가 다릅니다(a, b).' })
  })
  it('폴더나 브랜치가 비어 있거나 브랜치가 - 로 시작하면 전환할 수 없다', () => {
    expect(repoTargets({ frontend: svc('', 'a'), backend: null, favorite: false }).ok).toBe(false)
    expect(repoTargets({ frontend: svc('C:\\w', ' '), backend: null, favorite: false }).ok).toBe(false)
    expect(repoTargets({ frontend: svc('C:\\w', '-f'), backend: null, favorite: false }).ok).toBe(false)
    expect(repoTargets({ frontend: null, backend: null, favorite: false })).toEqual({ ok: false, error: '프로필에 프론트엔드와 백엔드가 모두 없습니다.' })
  })
  it('보관 이름: 현재 업체가 그 폴더를 쓰면 현재 업체', () => {
    expect(stashOwner('c:\\w\\fe', 'A업체', ['c:\\w\\fe'], {})).toBe('A업체')
    expect(stashOwner('c:\\w\\fe', 'A업체', ['c:\\w\\fe'], { 'c:\\w\\fe': 'Z업체' })).toBe('A업체')
  })
  it('보관 이름: 현재 업체가 쓰지 않는 폴더는 그 폴더를 마지막으로 쓴 업체, 모르면 없음', () => {
    expect(stashOwner('c:\\w\\other', 'A업체', ['c:\\w\\fe'], { 'c:\\w\\other': 'C업체' })).toBe('C업체')
    expect(stashOwner('c:\\w\\other', 'A업체', ['c:\\w\\fe'], {})).toBe('')
    expect(stashOwner('c:\\w\\fe', '', [], {})).toBe('')
  })
})

describe('SQL 식별자', () => {
  it('백틱으로 감싸고 안의 백틱은 두 번 쓴다', () => {
    expect(quoteIdent('app_db')).toBe('`app_db`')
    expect(quoteIdent('a`b')).toBe('`a``b`')
    expect(quoteIdent('x`; DROP DATABASE mysql; --')).toBe('`x``; DROP DATABASE mysql; --`')
    expect(quoteIdent('한글 테이블')).toBe('`한글 테이블`')
  })
  it('빈 이름과 NUL 문자는 거부한다', () => {
    expect(() => quoteIdent('')).toThrow()
    expect(() => quoteIdent('a\u0000b')).toThrow()
  })
  it('SHOW FULL TABLES 출력을 읽는다', () => {
    expect(parseTableList('users\tBASE TABLE\r\nv_orders\tVIEW\norders\tBASE TABLE\n\n')).toEqual([
      { name: 'users', type: 'table' }, { name: 'v_orders', type: 'view' }, { name: 'orders', type: 'table' }
    ])
    expect(parseTableList('')).toEqual([])
  })
  it('이름 안의 이스케이프를 되돌린다', () => {
    expect(parseTableList('a\\\\b\tBASE TABLE\n')).toEqual([{ name: 'a\\b', type: 'table' }])
  })
  it('삭제 SQL 은 외래키 검사를 끄고 뷰와 테이블을 지운다', () => {
    const sql = dropStatements([{ name: 'users', type: 'table' }, { name: 'v`x', type: 'view' }])
    expect(sql).toBe('SET FOREIGN_KEY_CHECKS=0;\nDROP TABLE IF EXISTS `users`;\nDROP VIEW IF EXISTS `v``x`;\nSET FOREIGN_KEY_CHECKS=1;\n')
  })
  it('지울 것이 없으면 빈 문자열', () => {
    expect(dropStatements([])).toBe('')
  })
})

describe('packageChanged', () => {
  it('내용이 같으면 false', () => {
    expect(packageChanged({ 'package.json': 'h1', 'package-lock.json': 'h2' }, { 'package.json': 'h1', 'package-lock.json': 'h2' })).toBe(false)
  })
  it('package.json 이나 lock 파일이 달라지면 true', () => {
    expect(packageChanged({ 'package.json': 'h1', 'package-lock.json': 'h2' }, { 'package.json': 'h1', 'package-lock.json': 'h3' })).toBe(true)
    expect(packageChanged({ 'package.json': 'h1' }, { 'package.json': 'h9' })).toBe(true)
  })
  it('lock 파일이 생기거나 없어져도 true', () => {
    expect(packageChanged({ 'package.json': 'h1', 'package-lock.json': null }, { 'package.json': 'h1', 'package-lock.json': 'h2' })).toBe(true)
    expect(packageChanged({ 'package.json': 'h1', 'yarn.lock': 'y' }, { 'package.json': 'h1', 'yarn.lock': null })).toBe(true)
  })
  it('전환 뒤에 package.json 이 없으면 설치할 것이 없다', () => {
    expect(packageChanged({ 'package.json': 'h1' }, { 'package.json': null })).toBe(false)
    expect(packageChanged({ 'package.json': null }, { 'package.json': null })).toBe(false)
  })
})

describe('planRollback', () => {
  const journal: JournalEntry[] = [
    { kind: 'servers', client: 'A업체' },
    { kind: 'stash', repo: 'C:\\fe', hash: 's1' },
    { kind: 'stash', repo: 'C:\\be', hash: 's2' },
    { kind: 'checkout', repo: 'C:\\fe', branch: 'a-fe', hash: 'c1' },
    { kind: 'checkout', repo: 'C:\\be', branch: '', hash: 'c2' }
  ]
  it('브랜치를 먼저 되돌리고, 보관분을 꺼내고, 마지막에 서버를 다시 띄운다', () => {
    expect(planRollback(journal)).toEqual([
      { kind: 'checkout', repo: 'C:\\be', ref: 'c2', detached: true },
      { kind: 'checkout', repo: 'C:\\fe', ref: 'a-fe', detached: false },
      { kind: 'pop', repo: 'C:\\be', hash: 's2' },
      { kind: 'pop', repo: 'C:\\fe', hash: 's1' },
      { kind: 'servers', client: 'A업체' }
    ])
  })
  it('한 일이 없으면 되돌릴 것도 없다', () => {
    expect(planRollback([])).toEqual([])
  })
})

describe('오류 문구', () => {
  it('summarizeStderr 는 빈 줄을 빼고 마지막 몇 줄만 남긴다', () => {
    const text = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\r\n\r\n')
    expect(summarizeStderr(text, 3)).toBe('line 18\nline 19\nline 20')
    expect(summarizeStderr('  \n')).toBe('')
  })
  it('너무 긴 줄은 자른다', () => {
    expect(summarizeStderr('x'.repeat(1000), 3, 100).length).toBeLessThanOrEqual(101)
  })
  it('redact 는 비밀번호를 가린다', () => {
    expect(redact('Access denied (using password: p@ss!word)', 'p@ss!word')).toBe('Access denied (using password: ****)')
    expect(redact('문구', '')).toBe('문구')
  })
})

describe('표시 문구', () => {
  it('formatMs', () => {
    expect(formatMs(840)).toBe('0.8초')
    expect(formatMs(9940)).toBe('9.9초')
    expect(formatMs(12400)).toBe('12초')
    expect(formatMs(65000)).toBe('1분 5초')
    expect(formatMs(0)).toBe('0.0초')
  })
  it('dbPillText', () => {
    expect(dbPillText(null)).toBe('없음')
    expect(dbPillText({ client: 'A업체', kind: 'original', at: 1, partial: false })).toBe('A업체')
    expect(dbPillText({ client: 'A업체', kind: 'work', at: 1, partial: false })).toBe('A업체(작업본)')
    expect(dbPillText({ client: 'A업체', kind: 'original', at: 1, partial: true })).toBe('A업체(일부만)')
  })
})

describe('runPool', () => {
  it('동시에 limit 개까지만 돌리고 결과를 순서대로 돌려준다', async () => {
    let running = 0
    let peak = 0
    const out = await runPool([1, 2, 3, 4, 5, 6, 7, 8, 9], 4, async (n) => {
      running++
      peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, 10))
      running--
      return n * 2
    })
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18])
    expect(peak).toBe(4)
  })
  it('일이 limit 보다 적어도 된다', async () => {
    expect(await runPool([1], 4, async (n) => n)).toEqual([1])
    expect(await runPool([], 4, async (n: number) => n)).toEqual([])
  })
  it('하나가 던지면 새 일을 시작하지 않고 던진다', async () => {
    const started: number[] = []
    await expect(runPool([1, 2, 3, 4, 5, 6], 2, async (n) => {
      started.push(n)
      await new Promise((r) => setTimeout(r, 5))
      if (n === 2) throw new Error('실패')
      return n
    })).rejects.toThrow('실패')
    expect(started.length).toBeLessThan(6)
  })
})

describe('withRo', () => {
  it('받침에 따라 로 / 으로 를 붙인다', () => {
    expect(withRo('A업체')).toBe('A업체로')
    expect(withRo('한빛')).toBe('한빛으로')
    expect(withRo('서울')).toBe('서울로')
  })
  it('한글로 끝나지 않으면 (으)로 를 붙인다', () => {
    expect(withRo('client-b')).toBe('client-b(으)로')
  })
})

describe('progressTitle', () => {
  it('진행 중에는 도착 업체만 보여 준다', () => {
    expect(progressTitle(progress([]))).toBe('B업체 세팅 중')
  })
  it('끝나면 걸린 시간을 붙인다', () => {
    expect(progressTitle(progress([], { phase: 'done', startedAt: 1000, endedAt: 13000 }))).toBe('B업체 세팅 완료 (12초)')
  })
  it('실패와 취소도 도착 업체 기준이다', () => {
    expect(progressTitle(progress([], { phase: 'failed' }))).toBe('B업체 세팅 실패')
    expect(progressTitle(progress([], { phase: 'cancelled' }))).toBe('B업체 세팅 취소됨')
  })
  it('되돌리는 중에는 돌아갈 업체를 보여 준다', () => {
    expect(progressTitle(progress([], { phase: 'rollingBack' }))).toBe('A업체로 되돌리는 중')
    expect(progressTitle(progress([], { phase: 'rollingBack', from: '' }))).toBe('되돌리는 중')
  })
  it('출발 업체와 화살표는 넣지 않는다', () => {
    for (const phase of ['running', 'done', 'failed', 'cancelled'] as const) {
      const t = progressTitle(progress([], { phase, endedAt: 5 }))
      expect(t).not.toContain('A업체')
      expect(t).not.toContain('→')
    }
  })
  it('DB 작업은 작업 이름으로 보여 준다', () => {
    expect(progressTitle(progress([], { mode: 'dbOnly' }))).toBe('B업체 DB 교체 중')
    expect(progressTitle(progress([], { mode: 'dbSave', phase: 'done', startedAt: 0, endedAt: 2500 }))).toBe('B업체 DB 작업본 저장 완료 (2.5초)')
  })
})
