/** 업체 등록 창의 브랜치 후보 하나. 로컬과 원격(origin/x 등)에 같은 이름이 있으면 하나로 합친다. */
export interface BranchOption {
  name: string
  /** 지금 체크아웃된 브랜치 */
  current: boolean
  /** 로컬 브랜치가 있음 */
  local: boolean
  /** 원격 추적 브랜치가 있음 */
  remote: boolean
  /** 마지막 커밋 시각(초). 모르면 0 */
  committedAt: number
}

/** `git for-each-ref` 에 넘기는 형식: 참조 이름, 커밋 시각(초), 현재 브랜치 표시(*)를 탭으로 나눈다 */
export const BRANCH_REF_FORMAT = '%(refname)%09%(committerdate:unix)%09%(HEAD)'

const HEADS = 'refs/heads/'
const REMOTES = 'refs/remotes/'

const byRecent = (a: BranchOption, b: BranchOption): number => b.committedAt - a.committedAt || a.name.localeCompare(b.name)

/**
 * `git for-each-ref --format=BRANCH_REF_FORMAT refs/heads refs/remotes` 의 출력을 브랜치 후보로 바꾼다.
 * 원격 이름(origin/ 등)은 떼어 로컬과 합치고 원격의 HEAD 는 뺀다.
 * 순서: 현재 브랜치 → 로컬(최근 커밋순, 같으면 이름순) → 원격에만 있는 것(같은 기준).
 */
export function parseBranchRefs(stdout: string): BranchOption[] {
  const byName = new Map<string, BranchOption>()
  for (const raw of stdout.split(/\r?\n/)) {
    if (raw.trim() === '') continue
    const [ref = '', time = '', head = ''] = raw.split('\t')
    const at = Number.parseInt(time, 10)
    const committedAt = Number.isFinite(at) && at > 0 ? at : 0
    if (ref.startsWith(HEADS)) {
      const name = ref.slice(HEADS.length)
      if (name === '') continue
      const prev = byName.get(name)
      // 로컬이 있으면 시각은 로컬 것을 쓴다(체크아웃하면 그 커밋이 나오므로)
      byName.set(name, { name, current: head.trim() === '*', local: true, remote: prev?.remote ?? false, committedAt })
    } else if (ref.startsWith(REMOTES)) {
      const rest = ref.slice(REMOTES.length)
      const slash = rest.indexOf('/')
      // refs/remotes/origin 처럼 원격 이름만 있는 줄은 원격 HEAD 의 다른 표기다
      if (slash < 0) continue
      const name = rest.slice(slash + 1)
      if (name === '' || name === 'HEAD') continue
      const prev = byName.get(name)
      if (prev) byName.set(name, { ...prev, remote: true, committedAt: prev.local ? prev.committedAt : Math.max(prev.committedAt, committedAt) })
      else byName.set(name, { name, current: false, local: false, remote: true, committedAt })
    }
  }
  const all = [...byName.values()]
  return [
    ...all.filter((b) => b.current),
    ...all.filter((b) => !b.current && b.local).sort(byRecent),
    ...all.filter((b) => !b.current && !b.local).sort(byRecent)
  ]
}

/** 이름 부분 일치(대소문자 무시)로 좁힌다. 검색어가 비면 전체. 순서는 그대로 둔다. */
export function filterBranches(list: BranchOption[], query: string): BranchOption[] {
  const q = query.trim().toLowerCase()
  if (q === '') return list
  return list.filter((b) => b.name.toLowerCase().includes(q))
}

/**
 * 입력란의 값에 맞춰 드롭다운에 보일 목록.
 * 목록에 있는 이름이 그대로 들어 있으면(이미 고른 상태) 전체를 보여 주고, 적는 중이면 부분 일치만 남긴다.
 */
export function shownBranches(list: BranchOption[], value: string): BranchOption[] {
  return list.some((b) => b.name === value.trim()) ? list : filterBranches(list, value)
}

/** 적은 이름이 목록에 없는 브랜치인지(아직 fetch 하지 않은 브랜치 등). 목록이나 값이 비면 false */
export function isUnknownBranch(list: BranchOption[], value: string): boolean {
  const v = value.trim()
  return v !== '' && list.length > 0 && !list.some((b) => b.name === v)
}
