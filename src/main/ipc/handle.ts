import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'

/** 핸들러 본문의 오류를 기록한 뒤 다시 던져 화면이 오류 문구를 띄울 수 있게 한다 */
export function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void {
  ipcMain.handle(channel, async (_e: IpcMainInvokeEvent, ...args: unknown[]) => {
    try {
      return await fn(...(args as A))
    } catch (e: unknown) {
      console.error(`[ipc] ${channel} 실패`, e)
      throw e
    }
  })
}

/** 응답이 필요 없는 단방향 메시지(터미널 입력처럼 잦은 것). 오류는 기록만 한다. */
export function listen<A extends unknown[]>(channel: string, fn: (...args: A) => void): void {
  ipcMain.on(channel, (_e: IpcMainEvent, ...args: unknown[]) => {
    try {
      fn(...(args as A))
    } catch (e: unknown) {
      console.error(`[ipc] ${channel} 실패`, e)
    }
  })
}
