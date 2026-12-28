import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { SkinActivity, isTypingData, type SkinEvent } from '../src/renderer/src/terminalSkins/activity'

function setup(): { events: SkinEvent[]; a: SkinActivity } {
  const events: SkinEvent[] = []
  const a = new SkinActivity((e) => events.push(e), { typeThrottleMs: 100, activeMs: 400, doneMs: 1500, echoMs: 120 })
  return { events, a }
}

describe('SkinActivity', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('글자 알림은 정해진 간격보다 자주 보내지 않는다', () => {
    const { events, a } = setup()
    a.typed()
    vi.advanceTimersByTime(30)
    a.typed()
    vi.advanceTimersByTime(30)
    a.typed()
    vi.advanceTimersByTime(100)
    a.typed()
    expect(events).toEqual(['type', 'type'])
  })

  it('Enter 없이 흐르는 출력은 응답으로 치지 않는다', () => {
    const { events, a } = setup()
    a.output()
    vi.advanceTimersByTime(5000)
    expect(events).toEqual([])
  })

  it('Enter 뒤 출력이 흐르면 응답 중, 400ms 멈추면 응답 멈춤, 1.5초 멈추면 끝', () => {
    const { events, a } = setup()
    a.submitted()
    vi.advanceTimersByTime(50)
    a.output()
    expect(events).toEqual(['enter', 'respondStart'])
    expect(a.isResponding).toBe(true)
    // 출력이 계속 오는 동안은 응답 중이다
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(200)
      a.output()
    }
    expect(events).toEqual(['enter', 'respondStart'])
    vi.advanceTimersByTime(400)
    expect(events).toEqual(['enter', 'respondStart', 'respondEnd'])
    expect(a.isResponding).toBe(false)
    vi.advanceTimersByTime(1099)
    expect(events).not.toContain('done')
    vi.advanceTimersByTime(1)
    expect(events).toEqual(['enter', 'respondStart', 'respondEnd', 'done'])
  })

  it('잠깐 멈췄다 다시 흐르면 응답이 다시 시작되고, 끝은 한 번만 알린다', () => {
    const { events, a } = setup()
    a.submitted()
    a.output()
    vi.advanceTimersByTime(800)
    a.output()
    vi.advanceTimersByTime(3000)
    a.output()
    vi.advanceTimersByTime(3000)
    expect(events).toEqual(['enter', 'respondStart', 'respondEnd', 'respondStart', 'respondEnd', 'done'])
  })

  it('응답이 오기 전 글자를 친 직후의 출력은 입력 메아리로 본다', () => {
    const { events, a } = setup()
    a.submitted()
    vi.advanceTimersByTime(500)
    a.typed()
    a.output()
    vi.advanceTimersByTime(3000)
    expect(events).toEqual(['enter', 'type'])
    // 메아리 시간이 지난 출력은 응답이다
    a.output()
    expect(events).toEqual(['enter', 'type', 'respondStart'])
  })

  it('글자를 친 직후 Enter 를 눌러도 곧바로 오는 출력은 응답으로 본다(Enter 는 입력 메아리가 아니다)', () => {
    const { events, a } = setup()
    a.typed()
    vi.advanceTimersByTime(20)
    a.submitted()
    vi.advanceTimersByTime(10)
    a.output()
    expect(events).toEqual(['type', 'enter', 'respondStart'])
    // 스피너처럼 출력이 이어지면 계속 응답 중이고, 1.5초 멈추면 끝난다
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(100)
      a.output()
    }
    vi.advanceTimersByTime(1500)
    expect(events).toEqual(['type', 'enter', 'respondStart', 'respondEnd', 'done'])
  })

  it('dispose 하면 남은 타이머가 알림을 보내지 않는다', () => {
    const { events, a } = setup()
    a.submitted()
    a.output()
    a.dispose()
    vi.advanceTimersByTime(5000)
    expect(events).toEqual(['enter', 'respondStart'])
  })
})

describe('isTypingData', () => {
  it('글자·조합 글자·지우기는 친 것으로 본다', () => {
    expect(isTypingData('a')).toBe(true)
    expect(isTypingData('한')).toBe(true)
    expect(isTypingData('\x7f')).toBe(true)
    expect(isTypingData('hello world')).toBe(true)
  })
  it('Enter·방향키·포커스 알림 같은 제어 신호는 뺀다', () => {
    expect(isTypingData('')).toBe(false)
    expect(isTypingData('\r')).toBe(false)
    expect(isTypingData('\x1b[A')).toBe(false)
    expect(isTypingData('\x1b[I')).toBe(false)
    expect(isTypingData('\x03')).toBe(false)
  })
})
