import { onBeforeUnmount, ref, watch, type Ref } from 'vue'

/**
 * 스킨 장식이 받는 반응 신호. 횟수는 일이 생길 때마다 1 씩 오른다(장식은 바뀐 것만 보고 움직인다).
 *   cursorX, cursorY: 마지막 입력·Enter 때 커서의 위치(터미널 영역 기준 px, 세로는 줄 가운데). 효과를 커서에서 터뜨릴 때 쓴다
 */
export interface SkinFx {
  type: number
  enter: number
  responding: boolean
  done: number
  cursorX: number
  cursorY: number
}

export interface DecorProps {
  fx: SkinFx
  /** false 면 반응 효과와 잔잔한 움직임을 모두 멈춘다(설정 또는 동작 줄이기) */
  effects: boolean
}

export interface Burst { id: number; x: number; y: number; r: number }

let seq = 0

/**
 * 신호가 오를 때마다 무작위 위치(0~1)의 조각을 하나 띄우고 life ms 뒤에 지운다. 많아야 max 개.
 */
export function useBursts(trigger: () => number, enabled: () => boolean, max: number, life: number): Ref<Burst[]> {
  const list = ref<Burst[]>([])
  const timers = new Set<ReturnType<typeof setTimeout>>()
  watch(trigger, () => {
    if (!enabled()) return
    const b: Burst = { id: ++seq, x: Math.random(), y: Math.random(), r: Math.random() }
    list.value = [...list.value.slice(-(max - 1)), b]
    const timer = setTimeout(() => {
      timers.delete(timer)
      list.value = list.value.filter((v) => v.id !== b.id)
    }, life)
    timers.add(timer)
  })
  onBeforeUnmount(() => {
    for (const t of timers) clearTimeout(t)
    timers.clear()
  })
  return list
}

/** 신호가 오르면 잠깐(ms) 켜지는 값. 같은 신호가 다시 오면 처음부터 다시 켠다(애니메이션을 다시 돌리려면 key 로 n 을 쓴다) */
export function usePulse(trigger: () => number, enabled: () => boolean, ms: number): { on: Ref<boolean>; n: Ref<number> } {
  const on = ref(false)
  const n = ref(0)
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(trigger, () => {
    if (!enabled()) return
    n.value++
    on.value = true
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      on.value = false
    }, ms)
  })
  onBeforeUnmount(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
  return { on, n }
}
