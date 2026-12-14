import { safeStorage } from 'electron'

export function encryptSecret(plain: string): string {
  if (plain === '') return ''
  if (!safeStorage.isEncryptionAvailable()) throw new Error('이 PC 에서 암호화 저장소를 쓸 수 없습니다')
  return safeStorage.encryptString(plain).toString('base64')
}

export function decryptSecret(enc: string): string {
  if (enc === '') return ''
  return safeStorage.decryptString(Buffer.from(enc, 'base64'))
}
