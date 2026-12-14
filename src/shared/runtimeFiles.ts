/**
 * 전환할 때 버리는 파일(런타임 파일). 서버가 실행 중에 만드는 SQLite 버퍼처럼, 보관분(stash)에 들어가면
 * 돌아왔을 때 서버가 다시 만든 같은 파일과 부딪혀 꺼내기가 실패하는 파일들이다.
 * 패턴은 저장소 루트 기준 glob 이고 Git 이 추적하지 않는 파일에만 적용한다.
 */

export const DEFAULT_RUNTIME_PATTERNS: readonly string[] = ['data/*.db', 'data/*.db-shm', 'data/*.db-wal', 'data/*.db-journal']

/** 저장소 밖을 가리키는 경로인지(절대 경로, 드라이브, .. 단계) */
function escapesRepo(path: string): boolean {
  return /^[a-zA-Z]:/.test(path) || path.startsWith('/') || path.split('/').some((seg) => seg === '..')
}

/** 경로 구분자를 / 로 맞추고 앞의 ./ 와 겹친 / 를 정리한다 */
export function normalizeRelPath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/').replace(/^(?:\.\/)+/, '')
}

/** 설정에 적은 패턴을 쓸 수 있는 것만 남긴다: 빈 줄·주석(#)·저장소 밖(.., 절대 경로)은 버리고 중복을 없앤다 */
export function normalizePatterns(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const p = normalizeRelPath(item)
    if (p === '' || p.startsWith('#') || escapesRepo(p) || p.endsWith('/')) continue
    if (!out.includes(p)) out.push(p)
  }
  return out
}

/** 여러 줄 글을 패턴 목록으로(설정 화면 입력란) */
export function patternsFromText(text: string): string[] {
  return normalizePatterns(text.split(/\r?\n/))
}

const SPECIAL = /[.+^${}()|[\]\\]/g

/**
 * glob 을 정규식으로. `*` 는 / 를 넘지 않는 아무 글자, `?` 는 / 가 아닌 한 글자, `**` 는 / 를 넘는 아무 글자,
 * 바로 뒤에 / 가 오는 `**` 는 0개 이상의 폴더. Windows 파일 이름이므로 대소문자를 가리지 않는다.
 */
export function globToRegExp(pattern: string): RegExp {
  const p = normalizeRelPath(pattern)
  let re = ''
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '*') {
      if (p[i + 1] === '*') {
        if (p[i + 2] === '/') {
          re += '(?:.*/)?'
          i += 2
        } else {
          re += '.*'
          i += 1
        }
      } else {
        re += '[^/]*'
      }
    } else if (c === '?') {
      re += '[^/]'
    } else {
      re += c.replace(SPECIAL, '\\$&')
    }
  }
  return new RegExp(`^${re}$`, 'i')
}

/** 저장소 루트 기준 경로가 패턴 중 하나에 맞는지. 저장소 밖 경로는 맞지 않는 것으로 본다 */
export function matchesRuntime(path: string, patterns: readonly string[]): boolean {
  const p = normalizeRelPath(path)
  if (p === '' || escapesRepo(p)) return false
  return patterns.some((pat) => globToRegExp(pat).test(p))
}

/** 패턴에서 와일드카드 앞의 폴더 부분(git 에 넘겨 찾을 범위를 좁힌다). 처음부터 와일드카드면 '' */
export function literalDir(pattern: string): string {
  const segs = normalizeRelPath(pattern).split('/')
  const fixed: string[] = []
  for (const seg of segs.slice(0, -1)) {
    if (/[*?]/.test(seg)) break
    fixed.push(seg)
  }
  return fixed.join('/')
}

/** `git stash pop` 오류에서 "… already exists, no checkout" 으로 막힌 파일들 */
export function parseAlreadyExists(text: string): string[] {
  const out: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^(?:error: )?(.+?) already exists, no checkout$/.exec(line.trim())
    if (m) out.push(normalizeRelPath(m[1]))
  }
  return out
}

/** 단계 결과 문구에 덧붙이는 말 */
export function cleanedNote(n: number): string {
  return n > 0 ? `런타임 파일 ${n}개 정리` : ''
}
