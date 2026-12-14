import { envNameError, type Settings } from '@shared/settings'
import type { PublicSettings, SettingsPatch } from '@shared/ipc'
import type { ExtraEnv } from './serverRunner'

/** 넘길 것이 없을 때 */
export const NO_EXTRA_ENV: ExtraEnv = { env: {}, notice: '' }

/** 복호화에 실패했을 때 사용자에게 보일 문구(값은 담지 않는다) */
export const DB_PASSWORD_DECRYPT_FAILED = 'DB 비밀번호를 읽지 못해 넘기지 않았습니다(프로젝트 기본값으로 시작). 현황 탭의 백엔드 카드에서 다시 저장해 주세요.'
/** 저장된 변수 이름이 잘못됐을 때(설정 파일을 직접 고친 경우) */
export const DB_ENV_NAME_INVALID = '설정의 DB 비밀번호 환경 변수 이름이 올바르지 않아 비밀번호를 넘기지 않았습니다(프로젝트 기본값으로 시작). 설정에서 이름을 고쳐 주세요.'

/**
 * 백엔드 서버에 더할 환경 변수를 만든다. 저장된 비밀번호가 없으면 아무것도 넘기지 않는다(프로젝트 파일의 기본값이 쓰인다).
 * decrypt 는 암호문을 평문으로 바꾸는 함수(메인 프로세스에서는 safeStorage). 실패해도 던지지 않고 값 없는 안내 문구를 돌려준다.
 */
export function backendDbEnv(cfg: Settings['backendDb'], decrypt: (enc: string) => string): ExtraEnv {
  if (cfg.passwordEnc === '') return NO_EXTRA_ENV
  const name = cfg.envName.trim()
  if (envNameError(name) !== '') return { env: {}, notice: DB_ENV_NAME_INVALID }
  let value = ''
  try {
    value = decrypt(cfg.passwordEnc)
  } catch (e: unknown) {
    // 오류 객체에는 평문이 없다(복호화 전이므로). 이름만 남긴다
    console.error('DB 비밀번호를 복호화하지 못했습니다', e instanceof Error ? e.name : typeof e)
    return { env: {}, notice: DB_PASSWORD_DECRYPT_FAILED }
  }
  return value === '' ? NO_EXTRA_ENV : { env: { [name]: value }, notice: '' }
}

/** 화면으로 보낼 설정. 비밀번호 암호문(MySQL · 백엔드 DB)은 빼고 저장 여부만 담는다 */
export function toPublic(s: Settings): PublicSettings {
  const { passwordEnc, ...mysql } = s.mysql
  const { passwordEnc: dbPasswordEnc, ...backendDb } = s.backendDb
  return { ...s, mysql: { ...mysql, hasPassword: passwordEnc !== '' }, backendDb: { ...backendDb, hasPassword: dbPasswordEnc !== '' } }
}

/**
 * 화면이 보낸 설정 변경에서 backendDb 를 걸러 낸다. 암호문(passwordEnc)은 전용 IPC 로만 바꾸므로 버리고,
 * 변수 이름은 검증해 잘못됐으면 던진다. backendDb 가 없으면 patch 를 그대로 돌려준다.
 */
export function cleanBackendDbPatch(patch: SettingsPatch): SettingsPatch {
  if (typeof patch !== 'object' || patch === null || patch.backendDb === undefined) return patch
  const raw: unknown = patch.backendDb
  const next: SettingsPatch = { ...patch, backendDb: {} }
  if (typeof raw === 'object' && raw !== null && 'envName' in raw) {
    const name = typeof raw.envName === 'string' ? raw.envName.trim() : ''
    const err = envNameError(name)
    if (err !== '') throw new Error(err)
    next.backendDb = { envName: name }
  }
  return next
}
