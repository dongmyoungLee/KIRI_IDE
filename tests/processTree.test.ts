import { describe, expect, it } from 'vitest'
import { descendantPids, parseBusyPorts, parseListeningPorts, parseNetstatListeners, parseProcessList } from '../src/main/processTree'

describe('parseNetstatListeners', () => {
  const out = [
    '',
    '활성 연결',
    '',
    '  프로토콜  로컬 주소              외부 주소              상태            PID',
    '  TCP    0.0.0.0:80             0.0.0.0:0              LISTENING       4',
    '  TCP    0.0.0.0:8080           0.0.0.0:0              LISTENING       1234',
    '  TCP    [::]:8080              [::]:0                 LISTENING       1234',
    '  TCP    127.0.0.1:8080         127.0.0.1:51000        ESTABLISHED     999',
    '  TCP    0.0.0.0:18080          0.0.0.0:0              LISTENING       777',
    '  TCP    127.0.0.1:3000         0.0.0.0:0              LISTENING       5678'
  ].join('\r\n')
  it('그 포트를 듣는 프로세스만, 중복 없이', () => {
    expect(parseNetstatListeners(out, 8080)).toEqual([1234])
    expect(parseNetstatListeners(out, 3000)).toEqual([5678])
    expect(parseNetstatListeners(out, 9999)).toEqual([])
  })
  it('시스템 프로세스(PID 4)는 뺀다', () => {
    expect(parseNetstatListeners(out, 80)).toEqual([])
  })
  it('parseListeningPorts: 그 PID 들이 듣는 포트만(IPv4·IPv6 중복 없이, 작은 순). 연결 중(ESTABLISHED)은 뺀다', () => {
    expect(parseListeningPorts(out, [1234, 5678])).toEqual([3000, 8080])
    expect(parseListeningPorts(out, [999])).toEqual([])
    expect(parseListeningPorts(out, [])).toEqual([])
    expect(parseListeningPorts(out + '\r\n  TCP    [::1]:8082   [::]:0   LISTENING   1234\r\n  TCP 0.0.0.0:81 0.0.0.0:0 LISTENING 1234', [1234])).toEqual([81, 8080, 8082])
  })
})

describe('프로세스 트리', () => {
  it('parseProcessList: "PID 부모PID" 줄만 읽는다', () => {
    expect(parseProcessList('  10 1\r\n11 10\r\n\r\nheader x\r\n12   11  ')).toEqual([
      { pid: 10, ppid: 1 }, { pid: 11, ppid: 10 }, { pid: 12, ppid: 11 }
    ])
  })
  it('descendantPids: 자식·손자까지, 다른 가지는 빼고, 고리가 있어도 멈춘다', () => {
    const rows = [
      { pid: 100, ppid: 1 }, { pid: 101, ppid: 100 }, { pid: 102, ppid: 101 }, { pid: 103, ppid: 100 },
      { pid: 200, ppid: 1 }, { pid: 201, ppid: 200 },
      // PID 재사용으로 생긴 고리
      { pid: 300, ppid: 301 }, { pid: 301, ppid: 300 }, { pid: 302, ppid: 302 }
    ]
    expect(descendantPids(rows, 100).sort((a, b) => a - b)).toEqual([100, 101, 102, 103])
    expect(descendantPids(rows, 999)).toEqual([999])
    expect(descendantPids(rows, 300).sort((a, b) => a - b)).toEqual([300, 301])
    expect(descendantPids(rows, 302)).toEqual([302])
  })
})

describe('parseBusyPorts', () => {
  it('포트가 이미 사용 중이라는 줄에서 번호를 뽑는다', () => {
    expect(parseBusyPorts('[2026-12-04 02:51:00] error: WebSocket port 8082 is already in use (EADDRINUSE).')).toEqual([8082])
    expect(parseBusyPorts('Error: listen EADDRINUSE: address already in use :::81')).toEqual([81])
    expect(parseBusyPorts('Error: listen EADDRINUSE: address already in use 127.0.0.1:3000')).toEqual([3000])
    expect(parseBusyPorts('Port 5173 is already in use')).toEqual([5173])
  })
  it('그런 줄이 아니면 비운다(시각의 숫자를 포트로 읽지 않는다)', () => {
    expect(parseBusyPorts('[2026-12-04 02:51:00] info: listening on port 81')).toEqual([])
    expect(parseBusyPorts('[2026-12-04 02:51:00] error: already in use')).toEqual([])
  })
})
