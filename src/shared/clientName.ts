const BAD_NAME = '업체 이름에 쓸 수 없는 문자가 있습니다.'

/**
 * 데이터 폴더 바로 아래에서 앱이 쓰는 이름. 업체 폴더({데이터 폴더}\{업체})와 겹치지 않게 업체 이름으로 쓸 수 없다.
 *   clients: 옵시디언을 쓰지 않을 때의 기본 업체 폴더 / todo-logs: 할 일 실행 기록
 *   builds, discarded: 예전 배치(업체 폴더로 옮기기 전)
 */
export const RESERVED_CLIENT_NAMES: readonly string[] = ['clients', 'todo-logs', 'builds', 'discarded']

/** 업체 이름 검사. 문제 없으면 '', 있으면 사용자에게 보일 문구 */
export function validateClientName(name: string): string {
  const n = name.trim()
  if (n === '') return '업체 이름을 입력해 주세요.'
  if (/[\\/:*?"<>|]/.test(n) || n.endsWith('.')) return BAD_NAME
  if (n.length > 64) return '업체 이름은 64자 이하여야 합니다.'
  if (RESERVED_CLIENT_NAMES.includes(n.toLowerCase())) return '앱이 쓰는 폴더 이름이라 업체 이름으로 쓸 수 없습니다.'
  return ''
}

/**
 * 데이터 폴더 아래 업체 폴더의 이름. 로컬 덤프 폴더({데이터 폴더}\{업체}\db)가 처음부터 써 온 규칙 그대로 업체 이름을 그대로 쓴다.
 * 업체 이름은 옵시디언 폴더 이름이라 보통 그대로 쓸 수 있고, 경로를 벗어날 수 있는 글자(구분자·금지 문자)와 '.', '..' 만 _ 로 막는다.
 */
export function clientFolderName(client: string): string {
  const cleaned = client.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
  return cleaned.trim() === '' || /^\.+$/.test(cleaned.trim()) ? '_' : cleaned
}
