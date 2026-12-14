import { describe, expect, it } from 'vitest'
import { layoutGraph, type GraphInput } from '../src/shared/gitGraph'

const c = (hash: string, ...parents: string[]): GraphInput => ({ hash, parents })

describe('layoutGraph', () => {
  it('빈 목록은 레인이 없다', () => {
    expect(layoutGraph([])).toEqual({ rows: [], lanes: 0 })
  })

  it('직선 기록은 한 레인에 같은 색으로 이어진다', () => {
    const g = layoutGraph([c('c', 'b'), c('b', 'a'), c('a')])
    expect(g.lanes).toBe(1)
    expect(g.rows.map((r) => r.lane)).toEqual([0, 0, 0])
    expect(new Set(g.rows.map((r) => r.color)).size).toBe(1)
    // 맨 위(브랜치 끝)는 들어오는 선이 없고, 맨 아래(첫 커밋)는 나가는 선이 없다
    expect(g.rows[0].ins).toEqual([])
    expect(g.rows[0].outs).toEqual([{ from: 0, to: 0, color: 0 }])
    expect(g.rows[1].ins).toEqual([{ from: 0, to: 0, color: 0 }])
    expect(g.rows[2].outs).toEqual([])
    expect(g.rows.every((r) => r.through.length === 0)).toBe(true)
  })

  it('분기: 뒤에 나온 브랜치 끝은 오른쪽 레인에 놓이고, 부모를 기다리는 왼쪽 레인으로 바로 이어진다', () => {
    // f(브랜치1) - b, e(브랜치2) - b, b - a
    const g = layoutGraph([c('f', 'b'), c('e', 'b'), c('b', 'a'), c('a')])
    expect(g.lanes).toBe(2)
    expect(g.rows[0].lane).toBe(0)
    expect(g.rows[1].lane).toBe(1)
    expect(g.rows[1].color).not.toBe(g.rows[0].color)
    // e 의 줄에서는 f 의 레인이 그대로 지나가고, e 는 그 레인으로 꺾여 들어간다
    expect(g.rows[1].through).toEqual([{ from: 0, to: 0, color: g.rows[0].color }])
    expect(g.rows[1].outs).toEqual([{ from: 1, to: 0, color: g.rows[1].color }])
    const b = g.rows[2]
    expect(b.lane).toBe(0)
    expect(b.ins).toEqual([{ from: 0, to: 0, color: g.rows[0].color }])
    expect(b.through).toEqual([])
    expect(g.rows[3].lane).toBe(0)
  })

  it('분기: 본선의 첫 부모를 오른쪽 레인이 기다리고 있으면 나란히 내려가 부모의 점에서 모인다', () => {
    // f - d - b (본선), e - b (옆 브랜치). e 가 d 보다 먼저 나온다
    const g = layoutGraph([c('f', 'd'), c('e', 'b'), c('d', 'b'), c('b')])
    expect(g.rows.map((r) => r.lane)).toEqual([0, 1, 0, 0])
    expect(g.rows[2].outs).toEqual([{ from: 0, to: 0, color: g.rows[0].color }])
    expect(g.rows[2].through).toEqual([{ from: 1, to: 1, color: g.rows[1].color }])
    expect(g.rows[3].ins).toEqual([
      { from: 0, to: 0, color: g.rows[0].color },
      { from: 1, to: 0, color: g.rows[1].color }
    ])
    expect(g.lanes).toBe(2)
  })

  it('머지: 둘째 부모는 새 레인을 열고, 갈라진 곳으로 다시 이어진다', () => {
    // m = merge(d, x), d - a, x - a
    const g = layoutGraph([c('m', 'd', 'x'), c('d', 'a'), c('x', 'a'), c('a')])
    expect(g.lanes).toBe(2)
    const m = g.rows[0]
    expect(m.lane).toBe(0)
    expect(m.outs).toHaveLength(2)
    expect(m.outs[0]).toEqual({ from: 0, to: 0, color: m.color })
    expect(m.outs[1].to).toBe(1)
    expect(m.outs[1].color).not.toBe(m.color)
    // d 는 첫 부모 레인, x 는 머지로 열린 레인
    expect(g.rows[1].lane).toBe(0)
    expect(g.rows[1].through).toEqual([{ from: 1, to: 1, color: m.outs[1].color }])
    expect(g.rows[2].lane).toBe(1)
    expect(g.rows[2].color).toBe(m.outs[1].color)
    expect(g.rows[2].outs).toEqual([{ from: 1, to: 0, color: m.outs[1].color }])
    expect(g.rows[3].lane).toBe(0)
    expect(g.rows[3].ins.map((e) => e.from)).toEqual([0])
    expect(g.rows[3].outs).toEqual([])
  })

  it('머지의 둘째 부모를 이미 다른 레인이 기다리고 있으면 그 레인으로 잇는다', () => {
    // t(다른 브랜치 끝) - x, m = merge(d, x), x - a, d - a
    const g = layoutGraph([c('t', 'x'), c('m', 'd', 'x'), c('x', 'a'), c('d', 'a'), c('a')])
    const m = g.rows[1]
    expect(m.lane).toBe(1)
    expect(m.outs).toEqual([
      { from: 1, to: 1, color: m.color },
      { from: 1, to: 0, color: g.rows[0].color }
    ])
    expect(g.lanes).toBe(2)
    expect(g.rows[2].lane).toBe(0)
    expect(g.rows[3].lane).toBe(1)
  })

  it('첫 부모를 다른 레인이 이미 기다리면 그쪽으로 합쳐지고 자기 레인은 비운다', () => {
    // main 끝 p, 그 위에 올린 브랜치 끝 q(q - p 가 아니라 q - o), p - o
    const g = layoutGraph([c('p', 'o'), c('q', 'o'), c('o')])
    expect(g.rows[1].lane).toBe(1)
    expect(g.rows[1].outs).toEqual([{ from: 1, to: 0, color: g.rows[1].color }])
    expect(g.rows[2].ins).toEqual([{ from: 0, to: 0, color: g.rows[0].color }])
    expect(g.rows[2].through).toEqual([])
  })

  it('뿌리가 여럿이면 끝난 레인을 다음 기록이 다시 쓴다', () => {
    // 서로 이어지지 않은 두 기록: b - a, y - x
    const g = layoutGraph([c('b', 'a'), c('a'), c('y', 'x'), c('x')])
    expect(g.lanes).toBe(1)
    expect(g.rows.map((r) => r.lane)).toEqual([0, 0, 0, 0])
    expect(g.rows[1].outs).toEqual([])
    expect(g.rows[2].ins).toEqual([])
    expect(g.rows[2].color).not.toBe(g.rows[0].color)
  })

  it('뿌리가 여럿이고 시간이 섞여 있으면 레인이 나뉜다', () => {
    const g = layoutGraph([c('b', 'a'), c('y', 'x'), c('a'), c('x')])
    expect(g.lanes).toBe(2)
    expect(g.rows.map((r) => r.lane)).toEqual([0, 1, 0, 1])
    expect(g.rows[2].through).toEqual([{ from: 1, to: 1, color: g.rows[1].color }])
    expect(g.rows[3].outs).toEqual([])
  })

  it('부모가 읽은 범위 밖이면 레인이 끝까지 내려간다', () => {
    const g = layoutGraph([c('c', 'b'), c('z', 'far'), c('b', 'a')])
    expect(g.rows[2].through).toEqual([{ from: 1, to: 1, color: g.rows[1].color }])
    expect(g.rows[2].outs).toEqual([{ from: 0, to: 0, color: g.rows[0].color }])
  })

  it('primary 를 주면 더 최근의 다른 브랜치가 위에 있어도 그 줄이 맨 왼쪽에 온다', () => {
    // o(다른 브랜치, 최신) - a, h(HEAD) - g - a
    const list = [c('o', 'a'), c('h', 'g'), c('g', 'a'), c('a')]
    const g = layoutGraph(list, 'h')
    expect(g.rows.map((r) => r.lane)).toEqual([1, 0, 0, 0])
    // 비워 둔 레인에는 HEAD 가 나오기 전까지 선을 긋지 않는다
    expect(g.rows[0].through).toEqual([])
    expect(g.rows[1].ins).toEqual([])
    expect(g.rows[1].color).toBe(0)
    expect(g.rows[1].through).toEqual([{ from: 1, to: 1, color: g.rows[0].color }])
    expect(g.rows[3].ins.map((e) => e.from)).toEqual([0, 1])
    expect(g.lanes).toBe(2)
    // primary 가 없을 때는 먼저 나온 브랜치가 왼쪽
    expect(layoutGraph(list).rows.map((r) => r.lane)).toEqual([0, 1, 1, 0])
  })

  it('primary 보다 앞선 커밋(받을 커밋)은 같은 줄에 놓인다', () => {
    // i2 - i1 - h(HEAD) - a, 그리고 상관없는 브랜치 o - a 가 맨 위
    const g = layoutGraph([c('o', 'a'), c('i2', 'i1'), c('i1', 'h'), c('h', 'a'), c('a')], 'h')
    expect(g.rows.map((r) => r.lane)).toEqual([1, 0, 0, 0, 0])
    expect(g.rows[3].ins).toEqual([{ from: 0, to: 0, color: 0 }])
  })

  it('primary 가 머지의 둘째 부모로 먼저 불려도 맨 왼쪽에 놓인다', () => {
    // m = merge(x, h), x - a, h(HEAD) - a
    const g = layoutGraph([c('m', 'x', 'h'), c('x', 'a'), c('h', 'a'), c('a')], 'h')
    expect(g.rows[2].lane).toBe(0)
    expect(g.rows[2].ins).toHaveLength(1)
    expect(g.rows[2].ins[0].to).toBe(0)
    expect(g.rows[2].ins[0].from).toBeGreaterThan(0)
  })

  it('primary 가 읽은 범위에 없으면 비워 두지 않는다', () => {
    expect(layoutGraph([c('b', 'a'), c('a')], 'zzz')).toEqual(layoutGraph([c('b', 'a'), c('a')]))
  })

  it('문어발 머지: 부모마다 레인이 열린다', () => {
    const g = layoutGraph([c('m', 'a', 'b', 'c'), c('a'), c('b'), c('c')])
    expect(g.lanes).toBe(3)
    expect(g.rows[0].outs.map((e) => e.to)).toEqual([0, 1, 2])
    expect(g.rows.slice(1).map((r) => r.lane)).toEqual([0, 1, 2])
  })
})
