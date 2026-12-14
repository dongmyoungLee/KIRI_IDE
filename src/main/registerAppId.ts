import { execFile } from 'node:child_process'

/**
 * 윈도우 알림에 나오는 앱 이름과 아이콘을 등록한다.
 * 설치본은 시작 메뉴 바로가기가 이 일을 하지만, 개발 실행(electron.exe)에는 바로가기가 없어 알림이 "Electron" 으로 나온다.
 * 현재 사용자 레지스트리(HKCU\Software\Classes\AppUserModelId\{appId})에 표시 이름을 적어 두면 윈도우가 그 이름을 쓴다.
 */
export function registerAppId(appId: string, displayName: string, iconPath: string): void {
  if (process.platform !== 'win32') return
  const key = `HKCU\\Software\\Classes\\AppUserModelId\\${appId}`
  const add = (name: string, value: string): void => {
    try {
      execFile('reg', ['add', key, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'], { windowsHide: true }, (err) => {
        if (err) console.error(`알림용 앱 정보(${name})를 등록하지 못했습니다`, err)
      })
    } catch (e: unknown) {
      console.error(`알림용 앱 정보(${name})를 등록하지 못했습니다`, e)
    }
  }
  add('DisplayName', displayName)
  add('IconUri', iconPath)
}
