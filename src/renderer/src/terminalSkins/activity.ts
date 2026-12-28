/*
 * 스킨 반응 효과를 위한 터미널 활동 감지. 화면(DOM)과 상관없는 순수 로직이라 시험하기 쉽다.
 *   type: 글자를 쳤다(조합 글자 포함). 너무 잦지 않게 묶어서 알린다
 *   enter: 입력을 보냈다(Enter)
 *   respondStart / respondEnd: Enter 뒤에 출력이 흐르기 시작했다 / 잠깐 멈췄다
 *   done: Enter 뒤의 응답이 끝났다(출력이 한동안 없다)
 */
export type SkinEvent = 'type' | 'enter' | 'respondStart' | 'respondEnd' | 'done'

export interface ActivityOptions {
  /** type 을 알리는 최소 간격(ms) */
  typeThrottleMs: number
  /** 마지막 출력 뒤 이 시간 동안은 응답 중으로 본다(ms) */
  activeMs: number
  /** 마지막 출력 뒤 이 시간이 지나면 응답이 끝났다고 본다(ms) */
  doneMs: number
  /** 글자를 친 직후 이 시간 안의 출력은 입력 메아리로 보고 응답으로 치지 않는다(ms) */
  echoMs: number
}

export const DEFAULT_ACTIVITY: ActivityOptions = { typeThrottleMs: 120, activeMs: 400, doneMs: 1500, echoMs: 120 }

export class SkinActivity {
  private readonly opt: ActivityOptions
  private lastTypeEmit = -Infinity
  private lastTypedAt = -Infinity
  /** Enter 를 보낸 뒤 응답이 끝나기를 기다리는 중 */
  private awaiting = false
  /** 응답(출력)이 흐르는 중 */
  private responding = false
  /** Enter 뒤에 응답 출력이 한 번이라도 왔는지 */
  private gotResponse = false
  private activeTimer: ReturnType<typeof setTimeout> | undefined
  private doneTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly emit: (e: SkinEvent) => void, opt: Partial<ActivityOptions> = {}) {
    this.opt = { ...DEFAULT_ACTIVITY, ...opt }
  }

  get isResponding(): boolean {
    return this.responding
  }

  typed(): void {
    const now = Date.now()
    this.lastTypedAt = now
    if (now - this.lastTypeEmit < this.opt.typeThrottleMs) return
    this.lastTypeEmit = now
    this.emit('type')
  }

  submitted(): void {
    // Enter 는 글자 입력이 아니다: 바로 뒤에 오는 응답 출력을 입력 메아리로 잘못 보지 않게 지운다
    this.lastTypedAt = -Infinity
    this.awaiting = true
    this.gotResponse = false
    this.emit('enter')
  }

  output(): void {
    if (!this.awaiting) return
    const now = Date.now()
    // 응답이 흐르기 전에 글자를 치고 있으면 그 출력은 입력 메아리다
    if (!this.responding && now - this.lastTypedAt < this.opt.echoMs) return
    this.gotResponse = true
    if (!this.responding) {
      this.responding = true
      this.emit('respondStart')
    }
    this.clear()
    this.activeTimer = setTimeout(() => {
      this.activeTimer = undefined
      this.responding = false
      this.emit('respondEnd')
    }, this.opt.activeMs)
    this.doneTimer = setTimeout(() => {
      this.doneTimer = undefined
      if (!this.gotResponse) return
      this.awaiting = false
      this.gotResponse = false
      this.emit('done')
    }, this.opt.doneMs)
  }

  dispose(): void {
    this.clear()
    this.awaiting = false
    this.responding = false
  }

  private clear(): void {
    if (this.activeTimer !== undefined) clearTimeout(this.activeTimer)
    if (this.doneTimer !== undefined) clearTimeout(this.doneTimer)
    this.activeTimer = undefined
    this.doneTimer = undefined
  }
}

/** xterm onData 로 나간 값이 "글자를 친 것"인지(Enter·방향키·포커스 알림 같은 제어 신호는 빼고) */
export function isTypingData(data: string): boolean {
  if (data === '' || data.startsWith('\x1b')) return false
  if (data === '\r' || data === '\n' || data === '\t') return false
  // Backspace(\x7f, \b)는 친 것으로 본다. 그 밖의 제어 문자만 있으면 뺀다
  return /[^\x00-\x07\x09-\x1f]/.test(data)
}
