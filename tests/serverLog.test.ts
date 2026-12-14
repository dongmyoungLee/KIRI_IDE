import { describe, it, expect } from 'vitest'
import {
  LineSplitter, RingBuffer, formatClock, guessLevel, markerText, portFromUrl, stripAnsi, visibleRange
} from '../src/shared/serverLog'
import {
  DEFAULT_PORT_HOST, elapsedText, hostFromUrl, isAlive, mergeLogs, portsText, serviceLabel, statusLabel, statusShape, stoppedStatus, waitingText,
  type LogLine
} from '../src/shared/server'

describe('준비 상태 문구', () => {
  it('portsText: 듣는 포트 / 포트 확인 못 함 / 모름', () => {
    expect(portsText({ ports: [81, 8082], noPort: false })).toBe('포트 81, 8082')
    expect(portsText({ ports: [], noPort: true })).toBe('포트 확인 못 함')
    expect(portsText({ ports: [], noPort: false })).toBe('')
  })
  it('waitingText: 시작 중일 때만 경과 시간과 함께', () => {
    expect(waitingText({ state: 'starting', startedAt: 1000 }, 43_500)).toBe('포트가 열리기를 기다리는 중 · 42초')
    expect(waitingText({ state: 'starting', startedAt: 0 }, 43_500)).toBe('포트가 열리기를 기다리는 중')
    expect(waitingText({ state: 'running', startedAt: 1000 }, 43_500)).toBe('')
    expect(elapsedText(125_000)).toBe('2분 5초')
  })
})

const ESC = String.fromCharCode(27)

describe('stripAnsi', () => {
  it('색 코드를 제거한다', () => {
    expect(stripAnsi(`${ESC}[32mDONE${ESC}[39m  Compiled ${ESC}[1;31merror${ESC}[0m`)).toBe('DONE  Compiled error')
  })
  it('커서 이동·줄 지우기 코드도 제거한다', () => {
    expect(stripAnsi(`${ESC}[2K${ESC}[1G10% building${ESC}[?25l`)).toBe('10% building')
  })
  it('OSC(창 제목, 링크) 코드를 제거한다', () => {
    expect(stripAnsi(`${ESC}]0;npm run serve${String.fromCharCode(7)}ready`)).toBe('ready')
    expect(stripAnsi(`${ESC}]8;;http://x${ESC}\\link${ESC}]8;;${ESC}\\`)).toBe('link')
  })
  it('코드가 없으면 그대로', () => {
    expect(stripAnsi('GET /api 200 12ms [info]')).toBe('GET /api 200 12ms [info]')
  })
  it('탭 외의 제어 문자는 지운다', () => {
    expect(stripAnsi(`a${String.fromCharCode(8)}b\tc`)).toBe('ab\tc')
  })
})

describe('LineSplitter', () => {
  it('조각이 줄 중간에서 끊겨도 줄 단위로 돌려준다', () => {
    const s = new LineSplitter()
    expect(s.push('hel')).toEqual([])
    expect(s.push('lo\nwor')).toEqual(['hello'])
    expect(s.push('ld\n')).toEqual(['world'])
    expect(s.flush()).toEqual([])
  })
  it('CRLF 를 처리하고, CR 과 LF 가 다른 조각에 있어도 된다', () => {
    const s = new LineSplitter()
    expect(s.push('a\r\nb\r')).toEqual(['a'])
    expect(s.push('\nc')).toEqual(['b'])
    expect(s.flush()).toEqual(['c'])
  })
  it('빈 줄을 보존한다', () => {
    expect(new LineSplitter().push('a\n\nb\n')).toEqual(['a', '', 'b'])
  })
  it('CR 로 덮어쓴 진행 표시는 마지막 내용만 남긴다', () => {
    expect(new LineSplitter().push('10%\r50%\r100% done\n')).toEqual(['100% done'])
  })
  it('flush 는 남은 조각을 돌려주고 비운다', () => {
    const s = new LineSplitter()
    s.push('tail')
    expect(s.flush()).toEqual(['tail'])
    expect(s.flush()).toEqual([])
  })
  it('줄바꿈 없는 긴 출력은 최대 길이에서 잘라 내보낸다', () => {
    const s = new LineSplitter(10)
    expect(s.push('a'.repeat(25))).toEqual(['a'.repeat(10), 'a'.repeat(10)])
    expect(s.flush()).toEqual(['aaaaa'])
  })
  it('줄바꿈이 있어도 최대 길이를 넘는 줄은 나눈다', () => {
    expect(new LineSplitter(4).push('abcdefghij\n')).toEqual(['abcd', 'efgh', 'ij'])
  })
})

describe('guessLevel', () => {
  it.each([
    'ERROR in ./src/main.js',
    '[ERR] connection lost',
    'npm ERR! code ELIFECYCLE',
    'error: listen failed',
    'Error: listen EADDRINUSE: address already in use :::8080',
    'Unhandled promise rejection',
    'UnhandledPromiseRejectionWarning: x',
    'TypeError: x is not a function',
    '[nodemon] app crashed - waiting for file changes',
    'FATAL something'
  ])('오류: %s', (line) => {
    expect(guessLevel(line)).toBe('error')
  })
  it.each([
    'WARN  사용되지 않는 컴포넌트',
    'warning: LF will be replaced',
    '(node:1) [DEP0040] DeprecationWarning: punycode is deprecated',
    'npm warn deprecated x@1',
    'WARNING in asset size limit'
  ])('경고: %s', (line) => {
    expect(guessLevel(line)).toBe('warn')
  })
  it.each([
    'App running at: http://localhost:8080/',
    'GET /api/errors 200 12ms',
    'Compiled successfully with 0 errors',
    '0 errors, 0 warnings',
    'no error',
    'loaded errorHandler middleware',
    'terror level',
    ''
  ])('일반: %s', (line) => {
    expect(guessLevel(line)).toBe('info')
  })
})

describe('RingBuffer', () => {
  it('용량까지는 모두 보관한다', () => {
    const b = new RingBuffer<number>(3)
    b.push(1)
    b.push(2)
    expect(b.toArray()).toEqual([1, 2])
    expect(b.size).toBe(2)
  })
  it('용량을 넘으면 오래된 것부터 버린다', () => {
    const b = new RingBuffer<number>(3)
    for (let i = 1; i <= 7; i++) b.push(i)
    expect(b.toArray()).toEqual([5, 6, 7])
    expect(b.size).toBe(3)
  })
  it('clear 하면 비고 다시 쓸 수 있다', () => {
    const b = new RingBuffer<number>(2)
    b.push(1)
    b.push(2)
    b.push(3)
    b.clear()
    expect(b.toArray()).toEqual([])
    b.push(9)
    expect(b.toArray()).toEqual([9])
  })
  it('5,000줄 용량에서 12,000줄을 넣으면 마지막 5,000줄', () => {
    const b = new RingBuffer<number>(5000)
    for (let i = 0; i < 12000; i++) b.push(i)
    const all = b.toArray()
    expect(all.length).toBe(5000)
    expect(all[0]).toBe(7000)
    expect(all[4999]).toBe(11999)
  })
})

describe('portFromUrl / hostFromUrl', () => {
  it('주소에 적힌 포트', () => {
    expect(portFromUrl('http://localhost:8080')).toBe(8080)
    expect(portFromUrl('http://127.0.0.1:3000/api')).toBe(3000)
  })
  it('포트가 없으면 http 80, https 443', () => {
    expect(portFromUrl('http://localhost')).toBe(80)
    expect(portFromUrl('https://dev.example.test/x')).toBe(443)
  })
  it('비었거나 읽을 수 없거나 http(s) 가 아니면 null', () => {
    expect(portFromUrl('')).toBeNull()
    expect(portFromUrl('   ')).toBeNull()
    expect(portFromUrl('localhost:8080')).toBeNull()
    expect(portFromUrl('ftp://x:21')).toBeNull()
    expect(portFromUrl('http://')).toBeNull()
  })
  it('호스트 이름', () => {
    expect(hostFromUrl('http://localhost:8080')).toBe('localhost')
    expect(hostFromUrl('http://[::1]:8080')).toBe('::1')
    expect(hostFromUrl('')).toBe(DEFAULT_PORT_HOST)
  })
})

describe('formatClock / markerText', () => {
  it('시:분:초 두 자리', () => {
    expect(formatClock(new Date(2026, 11, 3, 4, 2, 9).getTime())).toBe('04:02:09')
  })
  it('구분 줄', () => {
    const at = new Date(2026, 11, 3, 14, 2, 11).getTime()
    expect(markerText('시작', at, 'npm run serve')).toBe('── 시작 14:02:11 · npm run serve ──')
    expect(markerText('종료', at)).toBe('── 종료 14:02:11 ──')
  })
})

describe('visibleRange', () => {
  it('화면에 보이는 줄과 여유분만', () => {
    expect(visibleRange({ scrollTop: 2000, viewport: 200, rowHeight: 20, total: 5000, overscan: 5 })).toEqual({ start: 95, end: 115 })
  })
  it('처음과 끝에서 범위를 넘지 않는다', () => {
    expect(visibleRange({ scrollTop: 0, viewport: 200, rowHeight: 20, total: 5000, overscan: 5 })).toEqual({ start: 0, end: 15 })
    expect(visibleRange({ scrollTop: 99800, viewport: 200, rowHeight: 20, total: 5000, overscan: 5 })).toEqual({ start: 4985, end: 5000 })
  })
  it('줄이 적거나 없을 때', () => {
    expect(visibleRange({ scrollTop: 0, viewport: 200, rowHeight: 20, total: 3, overscan: 5 })).toEqual({ start: 0, end: 3 })
    expect(visibleRange({ scrollTop: 0, viewport: 200, rowHeight: 20, total: 0, overscan: 5 })).toEqual({ start: 0, end: 0 })
  })
  it('줄이 줄어든 뒤 스크롤 위치가 남아 있어도 끝쪽 줄을 돌려준다', () => {
    expect(visibleRange({ scrollTop: 50000, viewport: 200, rowHeight: 20, total: 100, overscan: 5 })).toEqual({ start: 85, end: 100 })
  })
})

describe('상태 글자', () => {
  it('statusLabel', () => {
    expect(statusLabel({ ...stoppedStatus(), state: 'running' })).toBe('실행 중')
    expect(statusLabel({ ...stoppedStatus(), state: 'starting' })).toBe('시작 중')
    expect(statusLabel(stoppedStatus())).toBe('중지')
    expect(statusLabel({ ...stoppedStatus(), state: 'exited', exitCode: 1 })).toBe('종료됨(코드 1)')
    expect(statusLabel({ ...stoppedStatus(), state: 'exited', exitCode: null })).toBe('종료됨')
    expect(statusLabel({ ...stoppedStatus(), state: 'error', error: 'x' })).toBe('오류')
  })
  it('isAlive 는 시작 중과 실행 중만', () => {
    expect(isAlive({ ...stoppedStatus(), state: 'running' })).toBe(true)
    expect(isAlive({ ...stoppedStatus(), state: 'starting' })).toBe(true)
    expect(isAlive(stoppedStatus())).toBe(false)
    expect(isAlive({ ...stoppedStatus(), state: 'exited', exitCode: 0 })).toBe(false)
    expect(isAlive({ ...stoppedStatus(), state: 'error' })).toBe(false)
  })
  it('serviceLabel', () => {
    expect(serviceLabel('frontend')).toBe('프론트엔드')
    expect(serviceLabel('backend')).toBe('백엔드')
  })
})

describe('statusShape', () => {
  it('상태별 모양: 0 이 아닌 코드로 끝난 서버는 오류 모양', () => {
    expect(statusShape({ ...stoppedStatus(), state: 'running' })).toBe('running')
    expect(statusShape({ ...stoppedStatus(), state: 'starting' })).toBe('starting')
    expect(statusShape(stoppedStatus())).toBe('stopped')
    expect(statusShape({ ...stoppedStatus(), state: 'exited', exitCode: 0 })).toBe('stopped')
    expect(statusShape({ ...stoppedStatus(), state: 'exited', exitCode: 1 })).toBe('error')
    expect(statusShape({ ...stoppedStatus(), state: 'exited', exitCode: null })).toBe('error')
    expect(statusShape({ ...stoppedStatus(), state: 'error' })).toBe('error')
  })
})

describe('mergeLogs', () => {
  const line = (seq: number): LogLine => ({ seq, time: 0, level: 'info', text: `l${seq}`, mark: false })
  it('뒤에 붙이고 이미 있는 번호는 건너뛴다', () => {
    expect(mergeLogs([line(1), line(2)], [line(2), line(3)], 10).map((l) => l.seq)).toEqual([1, 2, 3])
  })
  it('용량을 넘으면 앞에서 버린다', () => {
    expect(mergeLogs([line(1), line(2), line(3)], [line(4), line(5)], 3).map((l) => l.seq)).toEqual([3, 4, 5])
  })
  it('새 줄이 없으면 같은 배열을 돌려준다', () => {
    const cur = [line(1)]
    expect(mergeLogs(cur, [line(1)], 3)).toBe(cur)
    expect(mergeLogs(cur, [], 3)).toBe(cur)
  })
})
