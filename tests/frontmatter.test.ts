import { describe, it, expect } from 'vitest'
import { parseProfile, serializeProfile, splitFrontmatter } from '../src/main/frontmatter'
import type { ClientProfile } from '../src/shared/client'

const LF = [
  '---',
  'frontend:',
  '  path: C:\\work\\project_fe',
  '  branch: client-a-dev',
  '  command: npm run serve',
  '  cwd: .',
  '  url: http://localhost:8080',
  'backend:',
  '  path: C:\\work\\project_be',
  '  branch: client-a-dev',
  '  command: npm run dev',
  '  url: http://localhost:3000',
  'favorite: true',
  '---',
  '## 메모',
  '',
  '자유 메모',
  ''
].join('\n')

describe('splitFrontmatter', () => {
  it('머리말과 본문을 나눈다', () => {
    const r = splitFrontmatter('---\na: 1\n---\n본문\n')
    expect(r.yaml).toBe('a: 1\n')
    expect(r.body).toBe('본문\n')
  })
  it('BOM 을 무시한다', () => {
    expect(splitFrontmatter('\uFEFF---\na: 1\n---\nx').yaml).toBe('a: 1\n')
  })
  it('닫는 줄이 없으면 머리말이 아니다', () => {
    const r = splitFrontmatter('---\na: 1\n본문')
    expect(r.yaml).toBeNull()
  })
})

describe('parseProfile', () => {
  it('정상 머리말을 파싱하고 본문을 보존한다', () => {
    const r = parseProfile(LF)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.profile.frontend?.branch).toBe('client-a-dev')
    expect(r.profile.frontend?.path).toBe('C:\\work\\project_fe')
    expect(r.profile.frontend?.cwd).toBe('.')
    expect(r.profile.backend?.url).toBe('http://localhost:3000')
    expect(r.profile.backend?.cwd).toBe('.')
    expect(r.profile.favorite).toBe(true)
    expect(r.body).toBe('## 메모\n\n자유 메모\n')
  })
  it('CRLF 파일도 같은 결과', () => {
    const a = parseProfile(LF)
    const b = parseProfile(LF.replace(/\n/g, '\r\n'))
    expect(b.ok).toBe(true)
    if (!a.ok || !b.ok) return
    expect(b.profile).toEqual(a.profile)
    expect(b.body.replace(/\r\n/g, '\n')).toBe(a.body)
  })
  it('머리말이 없으면 오류', () => {
    const r = parseProfile('# 그냥 문서\n')
    expect(r).toEqual({ ok: false, error: '개발환경.md 에 머리말(---)이 없습니다.' })
  })
  it('YAML 문법 오류면 오류', () => {
    const r = parseProfile('---\nfrontend: [깨짐\n  a: : b\n---\n')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error.startsWith('개발환경.md 머리말을 읽지 못했습니다.')).toBe(true)
  })
  it('frontend 에 branch 가 없으면 오류', () => {
    const r = parseProfile('---\nfrontend:\n  path: C:\\a\n  command: npm run serve\n---\n')
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toContain('frontend.branch')
  })
  it('frontend 만 있으면 backend 는 null', () => {
    const r = parseProfile('---\nfrontend:\n  path: C:\\a\n  branch: b\n  command: npm run serve\n---\n')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.profile.backend).toBeNull()
    expect(r.profile.favorite).toBe(false)
    expect(r.profile.frontend?.url).toBe('')
  })
  it('둘 다 없으면 오류', () => {
    expect(parseProfile('---\nfavorite: true\n---\n').ok).toBe(false)
    expect(parseProfile('---\nfrontend:\nbackend: null\n---\n').ok).toBe(false)
  })
  it('favorite 가 boolean 이 아니면 false', () => {
    const r = parseProfile('---\nfrontend:\n  path: a\n  branch: b\n  command: c\nfavorite: yes please\n---\n')
    expect(r.ok && r.profile.favorite).toBe(false)
  })
})

describe('serializeProfile', () => {
  const profile: ClientProfile = {
    frontend: { path: 'C:\\작업\\가나다(동탄)_fe', branch: 'client-a-dev', command: 'npm run serve', cwd: '.', url: 'http://localhost:8080' },
    backend: null,
    favorite: true
  }
  it('왕복해도 같은 profile 과 body', () => {
    const text = serializeProfile(profile, '## 메모\n\n내용: 있음\n')
    expect(text.startsWith('---\n')).toBe(true)
    expect(text).not.toContain('backend')
    const r = parseProfile(text)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.profile).toEqual(profile)
    expect(r.body).toBe('## 메모\n\n내용: 있음\n')
  })
  it('두 서비스 모두 있고 긴 명령어도 왕복된다', () => {
    const p: ClientProfile = {
      frontend: { path: 'C:\\a b\\fe', branch: 'x', command: 'npm run serve -- --port 8080 --host 0.0.0.0 --mode development --open false', cwd: 'sub dir', url: '' },
      backend: { path: 'D:\\be', branch: 'feature/y', command: 'npm run dev', cwd: '.', url: 'http://localhost:3000' },
      favorite: false
    }
    const r = parseProfile(serializeProfile(p, ''))
    expect(r.ok && r.profile).toEqual(p)
  })
})

describe('db 덤프 폴더(선택 항목)', () => {
  const base = '---\nfrontend:\n  path: a\n  branch: b\n  command: c\n'
  it('db.path 를 읽는다', () => {
    const r = parseProfile(`${base}db:\n  path: D:\\덤프\\A업체\n---\n`)
    expect(r.ok && r.profile.db).toEqual({ path: 'D:\\덤프\\A업체' })
  })
  it('db 항목이 없는 기존 파일은 그대로 읽히고 db 키가 생기지 않는다', () => {
    const r = parseProfile(`${base}---\n`)
    expect(r.ok).toBe(true)
    if (r.ok) expect('db' in r.profile).toBe(false)
  })
  it('db.path 가 비었거나 형식이 다르면 지정하지 않은 것으로 본다', () => {
    for (const db of ['db:\n  path: ""\n', 'db: 문자열\n', 'db:\n  other: 1\n', 'db:\n']) {
      const r = parseProfile(`${base}${db}---\n`)
      expect(r.ok).toBe(true)
      if (r.ok) expect(r.profile.db).toBeUndefined()
    }
  })
  it('왕복: db 가 있으면 쓰고 없으면 키를 쓰지 않는다', () => {
    const fe = { path: 'a', branch: 'b', command: 'c', cwd: '.', url: '' }
    const withDb: ClientProfile = { frontend: fe, backend: null, favorite: false, db: { path: 'D:\\덤프\\가나다(동탄)' } }
    const text = serializeProfile(withDb, '')
    const r = parseProfile(text)
    expect(r.ok && r.profile).toEqual(withDb)
    expect(serializeProfile({ frontend: fe, backend: null, favorite: false }, '')).not.toContain('db:')
    expect(serializeProfile({ frontend: fe, backend: null, favorite: false, db: { path: '  ' } }, '')).not.toContain('db:')
  })
  it('모르는 머리말 항목은 extra 로 돌려주고, 다시 쓸 때 보존한다', () => {
    const r = parseProfile(`${base}favorite: true\ndb:\n  path: D:\\x\n담당자: 홍길동\ntags:\n  - a\n---\n본문`)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.extra).toEqual({ 담당자: '홍길동', tags: ['a'] })
    const again = parseProfile(serializeProfile({ ...r.profile, favorite: false }, r.body, r.extra))
    expect(again.ok && again.extra).toEqual({ 담당자: '홍길동', tags: ['a'] })
    expect(again.ok && again.profile.db).toEqual({ path: 'D:\\x' })
    expect(again.ok && again.profile.favorite).toBe(false)
  })
})

describe('빌드 명령어·빌드 결과 폴더(선택 항목)', () => {
  const fe = { path: 'a', branch: 'b', command: 'c', cwd: '.', url: '' }
  const head = '---\nfrontend:\n  path: a\n  branch: b\n  command: c\n'
  it('항목이 없는 기존 파일은 그대로 읽히고 키가 생기지 않는다', () => {
    const r = parseProfile(LF)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.profile.frontend).toEqual({ path: 'C:\\work\\project_fe', branch: 'client-a-dev', command: 'npm run serve', cwd: '.', url: 'http://localhost:8080' })
    expect('buildCommand' in (r.profile.backend ?? {})).toBe(false)
    const text = serializeProfile(r.profile, r.body)
    expect(text).not.toContain('buildCommand')
    expect(text).not.toContain('buildPath')
  })
  it('buildCommand 와 buildPath 를 읽는다', () => {
    const r = parseProfile(`${head}  buildCommand: npm run build\n  buildPath: dist\nbackend:\n  path: d\n  branch: e\n  command: f\n  buildCommand: " gradlew build "\n---\n`)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.profile.frontend?.buildCommand).toBe('npm run build')
    expect(r.profile.frontend?.buildPath).toBe('dist')
    expect(r.profile.backend?.buildCommand).toBe('gradlew build')
    expect(r.profile.backend?.buildPath).toBeUndefined()
  })
  it('비었거나 문자열이 아니면 없는 것으로 본다', () => {
    const r = parseProfile(`${head}  buildCommand: ""\n  buildPath: 3\n---\n`)
    expect(r.ok && r.profile.frontend).toEqual(fe)
  })
  it('왕복: 적은 항목만 쓰고 그대로 다시 읽힌다', () => {
    const profile: ClientProfile = {
      frontend: { ...fe, buildCommand: 'npm run build -- --mode production', buildPath: 'dist' },
      backend: { ...fe, path: 'D:\\be', buildCommand: 'npm run build', buildPath: 'D:\\out\\A업체' },
      favorite: true
    }
    const r = parseProfile(serializeProfile(profile, '본문'))
    expect(r.ok && r.profile).toEqual(profile)
    const partial = serializeProfile({ frontend: { ...fe, buildCommand: 'npm run build', buildPath: '  ' }, backend: null, favorite: false }, '')
    expect(partial).toContain('buildCommand: npm run build')
    expect(partial).not.toContain('buildPath')
    const back = parseProfile(partial)
    expect(back.ok && back.profile.frontend).toEqual({ ...fe, buildCommand: 'npm run build' })
  })
})
