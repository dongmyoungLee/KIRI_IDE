const IPC_PREFIX = /^Error invoking remote method '[^']*':\s*(?:[A-Za-z]*Error:\s*)?/

/** ipcRenderer.invoke 오류 메시지에서 Electron 이 붙인 접두사를 떼고 사용자 문구만 돌려준다 */
export function errorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
  const text = raw.replace(IPC_PREFIX, '').trim()
  return text === '' ? '알 수 없는 오류가 발생했습니다.' : text
}
