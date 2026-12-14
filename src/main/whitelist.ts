/**
 * "IP 모두 허용": 전환이 방금 넣은 DB 의 whitelist 테이블에서 deviceIds(JSON)의 ip 배열에 "*" 를 더한다(로컬 개발용).
 * SQL 은 값과 이름을 모두 16진 리터럴로 넣고(이스케이프·주입 문제가 없다), 결과도 HEX() 로 받아 탭·줄바꿈이 섞여도 깨지지 않게 한다.
 * JSON 은 DB 버전·열 타입(JSON/TEXT/VARCHAR)에 기대지 않고 앱에서 읽고 고친다.
 */

/** mysql 에 SQL 을 보내고 --batch --skip-column-names 출력(탭 구분, NULL 은 글자 NULL)을 돌려준다. 실패하면 던진다 */
export type SqlRunner = (sql: string) => Promise<string>

export type AllowIpsResult =
  | { kind: 'noTable' }
  | { kind: 'noColumn'; table: string }
  | { kind: 'done'; table: string; changed: number; already: number; skipped: number }

export type DeviceIdsEdit = { kind: 'changed'; text: string } | { kind: 'already' } | { kind: 'skip' }

export const WILDCARD = '*'

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * JSON 을 원래 글의 간격에 맞춰 쓴다. 원래 글에 ": " 나 ", " 같은 간격이 있으면(MySQL JSON 열의 기본 모양 {"ip": ["a", "b"]})
 * 문자열 밖의 : 와 , 뒤에 한 칸을 둔다. 아니면 JSON.stringify 그대로.
 */
export function stringifyLike(original: string, value: unknown): string {
  const compact = JSON.stringify(value)
  if (!/[:,]\s/.test(original.replace(/"(?:[^"\\]|\\.)*"/g, '""'))) return compact
  let out = ''
  let inString = false
  let escaped = false
  for (const ch of compact) {
    out += ch
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === ':' || ch === ',') out += ' '
  }
  return out
}

/**
 * deviceIds 한 칸의 값을 고친다.
 *   ip 가 배열: "*" 가 없을 때만 끝에 더한다(기존 항목·순서·다른 키는 그대로)
 *   ip 가 문자열 하나: [그 값, "*"] ("*" 하나였으면 이미 허용)
 *   ip 가 없거나 다른 모양: ip: ["*"](다른 키는 그대로)
 *   NULL·빈 글·JSON 이 아님·객체가 아님: 건드리지 않는다(skip)
 */
export function addWildcardIp(raw: string | null): DeviceIdsEdit {
  if (raw === null || raw.trim() === '') return { kind: 'skip' }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { kind: 'skip' }
  }
  if (!isPlainObject(parsed)) return { kind: 'skip' }
  const ip = parsed.ip
  let next: unknown[]
  if (Array.isArray(ip)) {
    if (ip.includes(WILDCARD)) return { kind: 'already' }
    next = [...ip, WILDCARD]
  } else if (typeof ip === 'string') {
    if (ip === WILDCARD) return { kind: 'already' }
    next = [ip, WILDCARD]
  } else {
    next = [WILDCARD]
  }
  return { kind: 'changed', text: stringifyLike(raw, { ...parsed, ip: next }) }
}

/** 결과를 단계 옆에 보일 한 줄로 */
export function allowIpsNote(r: AllowIpsResult): string {
  if (r.kind === 'noTable') return 'whitelist 테이블 없음 — 건너뜀'
  if (r.kind === 'noColumn') return 'deviceIds 열 없음 — 건너뜀'
  const parts: string[] = []
  if (r.changed > 0) parts.push(`whitelist ${r.changed}개 행에 * 추가`)
  else if (r.already > 0) parts.push('이미 허용돼 있음')
  else parts.push('고칠 행 없음')
  if (r.changed > 0 && r.already > 0) parts.push(`${r.already}개 행은 이미 허용`)
  if (r.skipped > 0) parts.push(`${r.skipped}개 행은 JSON 이 아니라 건너뜀`)
  return parts.join(', ')
}

// ───────── SQL ─────────

const hex = (text: string): string => Buffer.from(text, 'utf8').toString('hex')
/** 16진 리터럴. 빈 글은 x'' */
export const hexLiteral = (text: string): string => `x'${hex(text)}'`
const unhex = (h: string): string => Buffer.from(h, 'hex').toString('utf8')
/** 식별자를 백틱으로 감싼다(information_schema 에서 읽은 실제 이름만 넣는다) */
const ident = (name: string): string => `\`${name.replace(/`/g, '``')}\``

/** 탭 구분 출력의 줄들. 빈 줄은 뺀다 */
function rows(out: string): string[][] {
  return out.split(/\r?\n/).filter((l) => l !== '').map((l) => l.split('\t'))
}

/** HEX() 로 받은 칸을 글로. NULL 이면 null(HEX 결과에는 N·U·L 이 나오지 않으므로 구분된다) */
function cell(v: string | undefined): string | null {
  if (v === undefined || v === 'NULL') return null
  if (!isHex(v)) throw new Error('DB 에서 읽은 값의 모양이 예상과 다릅니다(HEX 가 아님).')
  return unhex(v)
}
const isHex = (v: string): boolean => /^[0-9A-Fa-f]*$/.test(v)

/** 이름 후보 중 정확히 같은 것을 먼저, 없으면 대소문자만 다른 것 */
export function pickName(candidates: string[], want: string): string | null {
  return candidates.find((c) => c === want) ?? candidates.find((c) => c.toLowerCase() === want.toLowerCase()) ?? null
}

/**
 * 지금 연결된 DB(DATABASE())의 whitelist.deviceIds 에 "*" 를 더한다. 바뀐 행만 한 트랜잭션으로 되쓴다.
 * 기본키가 있으면 그 키로, 없으면 원래 값과 같은 행을 고친다.
 */
export async function allowAllIps(run: SqlRunner): Promise<AllowIpsResult> {
  // 1) 테이블(대소문자만 다른 것도 찾는다)
  const tables = rows(await run(
    "SELECT HEX(TABLE_NAME) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' AND LOWER(TABLE_NAME) = 'whitelist'"
  )).map((r) => cell(r[0])).filter((n): n is string => n !== null)
  const table = pickName(tables, 'whitelist')
  if (table === null) return { kind: 'noTable' }

  // 2) 열과 기본키
  const cols = rows(await run(
    `SELECT HEX(COLUMN_NAME), COLUMN_KEY FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${hexLiteral(table)} ORDER BY ORDINAL_POSITION`
  )).map((r) => ({ name: cell(r[0]) ?? '', key: r[1] ?? '' }))
  const column = pickName(cols.map((c) => c.name), 'deviceIds')
  if (column === null) return { kind: 'noColumn', table }
  const keys = cols.filter((c) => c.key === 'PRI').map((c) => c.name)

  // 3) 값 읽기: 기본키와 deviceIds 를 HEX 로. 비교도 HEX 끼리 해서 열 타입에 상관없이 같은 행을 찾는다
  const select = [...keys, column].map((c) => `HEX(${ident(c)})`).join(', ')
  const data = rows(await run(`SELECT ${select} FROM ${ident(table)}`))
  let changed = 0
  let already = 0
  let skipped = 0
  const updates: string[] = []
  const seenNoKey = new Set<string>()
  for (const r of data) {
    // SQL 에 다시 넣는 칸은 HEX 글자만 있어야 한다(아니면 cell 이 던진다)
    for (const v of r) cell(v)
    const rawHex = r[keys.length]
    const edit = addWildcardIp(cell(rawHex))
    if (edit.kind === 'skip') { skipped++; continue }
    if (edit.kind === 'already') { already++; continue }
    changed++
    const set = `SET ${ident(column)} = CONVERT(${hexLiteral(edit.text)} USING utf8mb4)`
    if (keys.length > 0) {
      const where = keys.map((k, i) => (r[i] === 'NULL' ? `${ident(k)} IS NULL` : `HEX(${ident(k)}) = '${r[i]}'`)).join(' AND ')
      updates.push(`UPDATE ${ident(table)} ${set} WHERE ${where};`)
    } else if (rawHex !== undefined && !seenNoKey.has(rawHex)) {
      // 기본키가 없으면 원래 값이 같은 행을 함께 고친다(같은 값이면 고친 결과도 같다)
      seenNoKey.add(rawHex)
      updates.push(`UPDATE ${ident(table)} ${set} WHERE HEX(${ident(column)}) = '${rawHex}';`)
    }
  }
  // 4) 한 트랜잭션으로. 도중에 실패하면 mysql 이 멈추고 연결이 끊기며 되돌려진다
  if (updates.length > 0) await run(['START TRANSACTION;', ...updates, 'COMMIT;'].join('\n'))
  return { kind: 'done', table, changed, already, skipped }
}
