/*
 * 스킨 효과음. 소리 파일 없이 WebAudio 발진기로 짧게 만든다.
 *   click: 글자 칠 때 아주 작은 딸깍
 *   chime: Enter·응답 끝에 작은 종소리
 *   jingle: 업적 달성 같은 짧은 가락(픽셀 밤하늘의 응답 끝)
 */
export type SkinSound = 'click' | 'chime' | 'jingle'

let ctx: AudioContext | null = null
let lastClick = 0

function audio(): AudioContext | null {
  try {
    if (!ctx) ctx = new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume().catch((e: unknown) => console.error('효과음을 켜지 못했습니다', e))
    return ctx
  } catch (e: unknown) {
    console.error('효과음을 만들지 못했습니다', e)
    return null
  }
}

/** 음 하나: 주파수(Hz), 시작(초, 지금부터), 길이(초), 크기(0~1), 파형 */
function tone(a: AudioContext, freq: number, start: number, dur: number, gain: number, type: OscillatorType): void {
  const t0 = a.currentTime + start
  const osc = a.createOscillator()
  const g = a.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, t0)
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.005)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
  osc.connect(g).connect(a.destination)
  osc.start(t0)
  osc.stop(t0 + dur + 0.02)
}

export function playSkinSound(kind: SkinSound): void {
  if (kind === 'click') {
    // 빠르게 치면 소리가 뭉개지지 않게 한 번 더 솎는다
    const now = performance.now()
    if (now - lastClick < 60) return
    lastClick = now
  }
  const a = audio()
  if (!a) return
  try {
    if (kind === 'click') {
      tone(a, 1800 + Math.random() * 400, 0, 0.025, 0.025, 'square')
    } else if (kind === 'chime') {
      tone(a, 1318.5, 0, 0.25, 0.05, 'sine')
      tone(a, 1975.5, 0.06, 0.3, 0.035, 'sine')
    } else {
      // 도-미-솔-도 (8비트 느낌의 사각파)
      const notes = [523.25, 659.25, 783.99, 1046.5]
      notes.forEach((f, i) => tone(a, f, i * 0.09, 0.16, 0.04, 'square'))
    }
  } catch (e: unknown) {
    console.error('효과음을 내지 못했습니다', e)
  }
}
