/** 커밋 그래프의 레인(세로 줄) 배치. 화면은 이 결과만 그린다. */

export interface GraphInput { hash: string; parents: string[] }

/** 한 줄 안의 선 한 개. 레인 번호는 왼쪽부터 0 */
export interface GraphEdge { from: number; to: number; color: number }

export interface GraphRow {
  hash: string
  /** 커밋 점이 놓이는 레인 */
  lane: number
  color: number
  /** 줄 위쪽 끝(from 레인)에서 점(to = lane)으로 들어오는 선 */
  ins: GraphEdge[]
  /** 점(from = lane)에서 줄 아래쪽 끝(to 레인)으로 나가는 선 */
  outs: GraphEdge[]
  /** 이 커밋과 상관없이 위에서 아래로 지나가는 선(from = to) */
  through: GraphEdge[]
}

export interface GraphLayout {
  rows: GraphRow[]
  /** 쓰인 레인 수(그래프 폭) */
  lanes: number
}

interface Lane { want: string; color: number }

/** 비워 둔 레인의 표시(어느 커밋의 해시와도 겹치지 않는다) */
const RESERVED = '\u0000reserved'

/**
 * 커밋을 위에서 아래로(자식이 부모보다 먼저) 읽으며 레인을 배치한다.
 * - 어느 레인도 기다리지 않던 커밋(브랜치 끝)은 가장 왼쪽 빈 레인에 새 색으로 놓는다.
 * - 첫 부모는 같은 레인을 이어받고, 나머지 부모(머지)는 새 레인을 연다.
 * - 부모를 이미 다른 레인이 기다리고 있으면 그 레인으로 바로 잇는다(그 레인의 다음 점이 바로 그 부모다).
 *   다만 첫 부모를 기다리는 레인이 오른쪽에 있으면 나란히 내려가 부모의 점에서 모인다.
 * - 부모가 읽은 범위 밖이면 그 레인은 끝까지 내려간다.
 * - primary(보통 HEAD)를 주면 맨 왼쪽 레인을 그 커밋의 줄(그 커밋과, 첫 부모를 따라 그 커밋에 닿는 커밋들) 몫으로 비워 둔다.
 *   더 최근의 다른 브랜치가 위에 있어도 지금 브랜치가 맨 왼쪽에 온다.
 */
export function layoutGraph(commits: GraphInput[], primary = ''): GraphLayout {
  const lanes: (Lane | null)[] = []
  const rows: GraphRow[] = []
  let nextColor = 0
  let width = 0

  // 부모는 자식보다 뒤에 나오므로 뒤에서부터 훑으면 첫 부모 줄을 한 번에 표시할 수 있다
  const onLine = new Set<string>()
  if (primary !== '' && commits.some((c) => c.hash === primary)) {
    onLine.add(primary)
    for (let i = commits.length - 1; i >= 0; i--) {
      if (commits[i].parents.length > 0 && onLine.has(commits[i].parents[0])) onLine.add(commits[i].hash)
    }
  }
  let reserved = onLine.size > 0
  if (reserved) {
    lanes.push({ want: RESERVED, color: 0 })
    nextColor = 1
  }

  const freeLane = (): number => {
    const at = lanes.indexOf(null)
    if (at >= 0) return at
    lanes.push(null)
    return lanes.length - 1
  }

  for (const c of commits) {
    const waiting: number[] = []
    lanes.forEach((l, i) => { if (l && l.want === c.hash) waiting.push(i) })

    let lane: number
    let color: number
    const ins: GraphEdge[] = []
    if (reserved && onLine.has(c.hash)) {
      // 비워 둔 맨 왼쪽 레인을 차지한다. 이 커밋을 기다리던 레인이 있으면 여기로 모인다.
      reserved = false
      lane = 0
      color = 0
      lanes[0] = null
      for (const i of waiting) ins.push({ from: i, to: lane, color: (lanes[i] as Lane).color })
    } else if (waiting.length === 0) {
      lane = freeLane()
      color = nextColor++
    } else {
      lane = waiting[0]
      color = (lanes[lane] as Lane).color
      for (const i of waiting) ins.push({ from: i, to: lane, color: (lanes[i] as Lane).color })
    }

    const through: GraphEdge[] = []
    lanes.forEach((l, i) => { if (l && l.want !== c.hash && l.want !== RESERVED) through.push({ from: i, to: i, color: l.color }) })

    for (const i of waiting) lanes[i] = null
    // 점이 놓인 자리는 부모를 배치하는 동안 다른 레인이 가져가지 못하게 잡아 둔다
    lanes[lane] = { want: '', color }

    const outs: GraphEdge[] = []
    let keep = false
    c.parents.forEach((p, idx) => {
      const existing = lanes.findIndex((l, i) => l !== null && i !== lane && l.want === p)
      // 첫 부모를 오른쪽 레인이 기다리고 있으면 합치지 않고 나란히 내려가 부모의 점에서 모인다(본선이 오른쪽으로 밀리지 않게)
      if (existing >= 0 && !(idx === 0 && existing > lane)) {
        outs.push({ from: lane, to: existing, color: idx === 0 ? color : (lanes[existing] as Lane).color })
      } else if (!keep) {
        // 이 레인을 그대로 이어받는다(첫 부모, 또는 첫 부모가 다른 레인으로 합쳐진 뒤의 다음 부모)
        keep = true
        const lineColor = idx === 0 ? color : nextColor++
        lanes[lane] = { want: p, color: lineColor }
        outs.push({ from: lane, to: lane, color: lineColor })
      } else {
        const at = freeLane()
        const lineColor = nextColor++
        lanes[at] = { want: p, color: lineColor }
        outs.push({ from: lane, to: at, color: lineColor })
      }
    })
    if (!keep) lanes[lane] = null

    width = Math.max(width, lanes.length)
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop()
    rows.push({ hash: c.hash, lane, color, ins, outs, through })
  }
  return { rows, lanes: width }
}
