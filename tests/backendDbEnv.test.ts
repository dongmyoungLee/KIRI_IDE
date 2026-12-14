import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, DEFAULT_DB_ENV_NAME, deepMerge, envNameError } from '../src/shared/settings'
import { DB_ENV_NAME_INVALID, DB_PASSWORD_DECRYPT_FAILED, backendDbEnv, cleanBackendDbPatch, toPublic } from '../src/main/backendDbEnv'

// 가짜 값만 쓴다. "암호화"는 앞에 enc: 를 붙이는 흉내
const SECRET = 'test-pw-123'
const fakeDecrypt = (enc: string): string => (enc.startsWith('enc:') ? enc.slice(4) : '')
const cfg = (over: Partial<{ passwordEnc: string; envName: string }> = {}): { passwordEnc: string; envName: string } =>
  ({ passwordEnc: `enc:${SECRET}`, envName: DEFAULT_DB_ENV_NAME, ...over })

describe('envNameError', () => {
  it('영문·숫자·밑줄, 숫자로 시작하지 않는 이름만 쓸 수 있다', () => {
    for (const ok of ['DB_PASSWORD', 'db_pass', '_X', 'A1']) expect(envNameError(ok)).toBe('')
    for (const bad of ['', '1DB', 'DB-PASS', 'DB PASS', 'DB.PASS', '비번', 'A=B']) expect(envNameError(bad)).not.toBe('')
  })
  it('기본값은 DB_PASSWORD, 저장된 비밀번호는 없다', () => {
    expect(DEFAULT_SETTINGS.backendDb).toEqual({ passwordEnc: '', envName: 'DB_PASSWORD' })
  })
})

describe('backendDbEnv', () => {
  it('저장된 값이 있으면 DB_PASSWORD 로 넘긴다', () => {
    expect(backendDbEnv(cfg(), fakeDecrypt)).toEqual({ env: { DB_PASSWORD: SECRET }, notice: '' })
  })
  it('저장된 값이 없으면 아무것도 넘기지 않고 복호화도 하지 않는다', () => {
    let called = false
    const r = backendDbEnv(cfg({ passwordEnc: '' }), () => { called = true; return SECRET })
    expect(r).toEqual({ env: {}, notice: '' })
    expect(called).toBe(false)
  })
  it('복호화 결과가 비면 넘기지 않는다', () => {
    expect(backendDbEnv(cfg({ passwordEnc: 'other' }), fakeDecrypt)).toEqual({ env: {}, notice: '' })
  })
  it('이름을 바꾸면 그 이름으로 넘긴다(앞뒤 공백은 뺀다)', () => {
    expect(backendDbEnv(cfg({ envName: ' APP_DB_PASS ' }), fakeDecrypt)).toEqual({ env: { APP_DB_PASS: SECRET }, notice: '' })
  })
  it('이름이 잘못돼 있으면 넘기지 않고 값 없는 문구로 알린다', () => {
    const r = backendDbEnv(cfg({ envName: '1-BAD' }), fakeDecrypt)
    expect(r).toEqual({ env: {}, notice: DB_ENV_NAME_INVALID })
  })
  it('복호화에 실패하면 넘기지 않고 값 없는 문구로 알린다', () => {
    const r = backendDbEnv(cfg(), () => { throw new Error('복호화 실패') })
    expect(r).toEqual({ env: {}, notice: DB_PASSWORD_DECRYPT_FAILED })
    expect(r.notice).not.toContain(SECRET)
  })
})

describe('cleanBackendDbPatch', () => {
  it('화면이 보낸 암호문은 버린다', () => {
    const patch = { backendDb: { passwordEnc: 'x', envName: 'DB_PASS' } } as unknown as Parameters<typeof cleanBackendDbPatch>[0]
    expect(cleanBackendDbPatch(patch)).toEqual({ backendDb: { envName: 'DB_PASS' } })
    const only = { backendDb: { passwordEnc: 'x' } } as unknown as Parameters<typeof cleanBackendDbPatch>[0]
    expect(cleanBackendDbPatch(only)).toEqual({ backendDb: {} })
  })
  it('잘못된 이름이면 던진다', () => {
    expect(() => cleanBackendDbPatch({ backendDb: { envName: '9X' } })).toThrow()
    expect(() => cleanBackendDbPatch({ backendDb: { envName: '' } })).toThrow()
  })
  it('backendDb 가 없으면 그대로', () => {
    const p = { theme: 'dark' as const }
    expect(cleanBackendDbPatch(p)).toBe(p)
  })
})

describe('toPublic', () => {
  it('암호문은 빼고 저장 여부만 담는다', () => {
    const s = deepMerge(DEFAULT_SETTINGS, { mysql: { passwordEnc: 'enc:my' }, backendDb: { passwordEnc: `enc:${SECRET}`, envName: 'APP_DB_PASS' } })
    const pub = toPublic(s)
    expect(pub.backendDb).toEqual({ envName: 'APP_DB_PASS', hasPassword: true })
    expect(pub.mysql.hasPassword).toBe(true)
    expect(JSON.stringify(pub)).not.toContain('enc:')
    expect(JSON.stringify(pub)).not.toContain(SECRET)
    expect(toPublic(DEFAULT_SETTINGS).backendDb).toEqual({ envName: 'DB_PASSWORD', hasPassword: false })
  })
})
