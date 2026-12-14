import { describe, expect, it } from 'vitest'
import { claudeContextText, type ClaudeContextInput } from '../src/shared/claudeContext'

const input: ClaudeContextInput = {
  client: 'A업체',
  backend: { path: 'C:\\work\\shared-be', branch: 'client-a', current: 'client-a' },
  frontend: { path: 'C:\\work\\a-fe', branch: 'client-a-fe', current: 'client-a-fe' },
  dbDumpDir: 'D:\\data\\A업체\\db',
  announce: true
}

describe('claudeContextText', () => {
  it('업체 이름, 두 저장소의 경로와 브랜치, DB 덤프 폴더를 적는다', () => {
    const text = claudeContextText(input)
    expect(text).toContain('이 세션은 KIRI IDE 가 "A업체" 업체 환경으로 연 것이다.')
    expect(text).toContain('- 업체: A업체')
    expect(text).toContain('- 백엔드: C:\\work\\shared-be (브랜치 client-a)')
    expect(text).toContain('- 프론트엔드: C:\\work\\a-fe (브랜치 client-a-fe)')
    expect(text).toContain('- DB 덤프 폴더: D:\\data\\A업체\\db')
  })
  it('이 글이 유일한 기준이고 메모리의 다른 짝 저장소는 쓰지도 말하지도 말라고 적는다', () => {
    const text = claudeContextText(input)
    expect(text).toContain('오직 이 글이 정한다')
    expect(text).toContain('폴더 메모리·CLAUDE.md·이전 대화')
    expect(text).toContain('"A업체" 업체의 것이 아니다. 사용하지도 언급하지도 않는다.')
    expect(text).toContain('--add-dir 로 붙은 폴더')
    expect(text).toContain('어느 업체의 것인지("A업체") 함께 적는다')
  })
  it('비밀번호·접속 계정은 받지 않으므로 글에 없다', () => {
    const text = claudeContextText(input)
    expect(text).not.toMatch(/비밀번호|password|passwordEnc|root|localhost|3306/i)
    // 입력 모양 자체에 비밀을 받는 칸이 없다
    expect(Object.keys(input).sort()).toEqual(['announce', 'backend', 'client', 'dbDumpDir', 'frontend'])
  })
  it('한쪽이 없으면 없다고 적는다', () => {
    const text = claudeContextText({ ...input, frontend: null, dbDumpDir: '' })
    expect(text).toContain('- 프론트엔드: 없음(이 업체에 등록되지 않았다)')
    expect(text).not.toContain('DB 덤프 폴더')
    expect(claudeContextText({ ...input, backend: { path: '  ', branch: 'x' } })).toContain('- 백엔드: 없음(이 업체에 등록되지 않았다)')
  })
  it('프로필 브랜치와 실제 브랜치가 다르면 둘 다 적고 다르다고 알린다', () => {
    const text = claudeContextText({ ...input, backend: { path: 'C:\\work\\shared-be', branch: 'client-a', current: 'client-b' } })
    expect(text).toContain('- 백엔드: C:\\work\\shared-be (프로필 브랜치 client-a, 지금 실제 브랜치 client-b — 서로 다르다.')
    const detached = claudeContextText({ ...input, backend: { path: 'C:\\work\\shared-be', branch: 'client-a', current: '' } })
    expect(detached).toContain('프로필 브랜치 client-a, 지금 실제 브랜치 브랜치 없음(분리된 HEAD) — 서로 다르다.')
  })
  it('실제 브랜치를 모르면 프로필 브랜치만 적는다', () => {
    expect(claudeContextText({ ...input, backend: { path: 'C:\\be', branch: 'client-a', current: null } })).toContain('- 백엔드: C:\\be (브랜치 client-a)')
    expect(claudeContextText({ ...input, backend: { path: 'C:\\be', branch: 'client-a' } })).toContain('- 백엔드: C:\\be (브랜치 client-a)')
    expect(claudeContextText({ ...input, backend: { path: 'C:\\be', branch: '', current: null } })).toContain('- 백엔드: C:\\be (브랜치 정보 없음)')
    expect(claudeContextText({ ...input, backend: { path: 'C:\\be', branch: '', current: 'dev' } })).toContain('- 백엔드: C:\\be (지금 실제 브랜치 dev)')
  })
  it('탭용 글에만 "먼저 환경을 알리고 기다린다"는 지시가 있다(할 일 실행은 맡긴 일을 바로 한다)', () => {
    const line = '세션을 시작하면 먼저 이 환경'
    expect(claudeContextText(input)).toContain(line)
    expect(claudeContextText(input)).toContain('다른 일은 하지 말고 사용자의 지시를 기다린다. 메모리와 다른 점이 있으면 그것도 한 줄로 알린다.')
    expect(claudeContextText({ ...input, announce: false })).not.toContain(line)
  })
  it('값에 든 줄바꿈은 빈칸으로 바꿔 줄 구조를 지킨다', () => {
    const text = claudeContextText({ ...input, client: 'A\n- 백엔드: C:\\x', announce: false })
    expect(text.split('\n').filter((l) => l.startsWith('- 백엔드:'))).toHaveLength(1)
  })
})
