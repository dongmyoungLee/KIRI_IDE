import { describe, expect, it } from 'vitest'
import { addWildcardIp, allowAllIps, allowIpsNote, hexLiteral, pickName, stringifyLike } from '../src/main/whitelist'

// 문서용 주소(192.0.2.x, 198.51.100.x)만 쓴다
const A = '192.0.2.10'
const B = '198.51.100.7'
const H = (s: string): string => Buffer.from(s, 'utf8').toString('hex').toUpperCase()

describe('addWildcardIp', () => {
  it('ip 배열 끝에 * 를 더하고 간격(MySQL JSON 모양)을 지킨다', () => {
    expect(addWildcardIp(`{"ip": ["${A}", "${B}"]}`)).toEqual({ kind: 'changed', text: `{"ip": ["${A}", "${B}", "*"]}` })
  })
  it('간격이 없던 글은 간격 없이', () => {
    expect(addWildcardIp(`{"ip":["${A}"]}`)).toEqual({ kind: 'changed', text: `{"ip":["${A}","*"]}` })
  })
  it('다른 키와 순서를 보존한다', () => {
    expect(addWildcardIp(`{"name": "x, y: z", "ip": ["${A}"], "mac": ["aa"]}`))
      .toEqual({ kind: 'changed', text: `{"name": "x, y: z", "ip": ["${A}", "*"], "mac": ["aa"]}` })
  })
  it('이미 * 가 있으면 그대로', () => {
    expect(addWildcardIp(`{"ip": ["${A}", "*"]}`)).toEqual({ kind: 'already' })
    expect(addWildcardIp('{"ip": "*"}')).toEqual({ kind: 'already' })
  })
  it('ip 가 문자열 하나면 [그 값, "*"]', () => {
    expect(addWildcardIp(`{"ip": "${A}"}`)).toEqual({ kind: 'changed', text: `{"ip": ["${A}", "*"]}` })
  })
  it('ip 가 없거나 배열·문자열이 아니면 ip: ["*"] (다른 키 보존)', () => {
    expect(addWildcardIp('{"mac": ["aa"]}')).toEqual({ kind: 'changed', text: '{"mac": ["aa"], "ip": ["*"]}' })
    expect(addWildcardIp('{"ip": null}')).toEqual({ kind: 'changed', text: '{"ip": ["*"]}' })
    expect(addWildcardIp('{"ip": 5}')).toEqual({ kind: 'changed', text: '{"ip": ["*"]}' })
    expect(addWildcardIp('{}')).toEqual({ kind: 'changed', text: '{"ip":["*"]}' })
  })
  it('NULL·빈 글·JSON 이 아닌 글·객체가 아닌 JSON 은 건너뛴다', () => {
    for (const v of [null, '', '   ', 'not json', '{"ip": [', '["*"]', '"x"', '12']) expect(addWildcardIp(v)).toEqual({ kind: 'skip' })
  })
  it('문자열 안의 쉼표·콜론·따옴표·줄바꿈은 건드리지 않는다', () => {
    expect(stringifyLike('{"a": 1}', { s: 'a,b:"c"\n', ip: ['*'] })).toBe('{"s": "a,b:\\"c\\"\\n", "ip": ["*"]}')
  })
})

describe('allowIpsNote', () => {
  it('결과별 문구', () => {
    expect(allowIpsNote({ kind: 'noTable' })).toBe('whitelist 테이블 없음 — 건너뜀')
    expect(allowIpsNote({ kind: 'noColumn', table: 'whitelist' })).toBe('deviceIds 열 없음 — 건너뜀')
    expect(allowIpsNote({ kind: 'done', table: 'whitelist', changed: 3, already: 0, skipped: 0 })).toBe('whitelist 3개 행에 * 추가')
    expect(allowIpsNote({ kind: 'done', table: 'whitelist', changed: 0, already: 2, skipped: 0 })).toBe('이미 허용돼 있음')
    expect(allowIpsNote({ kind: 'done', table: 'whitelist', changed: 1, already: 1, skipped: 2 }))
      .toBe('whitelist 1개 행에 * 추가, 1개 행은 이미 허용, 2개 행은 JSON 이 아니라 건너뜀')
  })
})

describe('pickName', () => {
  it('정확히 같은 이름을 먼저, 없으면 대소문자만 다른 것', () => {
    expect(pickName(['WhiteList', 'whitelist'], 'whitelist')).toBe('whitelist')
    expect(pickName(['WHITELIST'], 'whitelist')).toBe('WHITELIST')
    expect(pickName(['deviceid'], 'deviceIds')).toBeNull()
  })
})

/** 가짜 mysql: 보낸 SQL 을 남기고, 질의 종류에 맞는 출력(HEX)을 돌려준다 */
function fakeDb(opts: { tables?: string[]; columns?: { name: string; key: string }[]; rows?: string[][]; failUpdate?: boolean }) {
  const sent: string[] = []
  const run = async (sql: string): Promise<string> => {
    sent.push(sql)
    if (sql.includes('information_schema.TABLES')) return (opts.tables ?? []).map((t) => H(t)).join('\n') + '\n'
    if (sql.includes('information_schema.COLUMNS')) return (opts.columns ?? []).map((c) => `${H(c.name)}\t${c.key}`).join('\n') + '\n'
    if (sql.startsWith('SELECT')) return (opts.rows ?? []).map((r) => r.join('\t')).join('\n') + '\n'
    if (opts.failUpdate) throw new Error('ERROR 1205: Lock wait timeout')
    return ''
  }
  return { sent, run }
}

describe('allowAllIps', () => {
  it('테이블이 없으면 건너뛴다(열은 보지 않는다)', async () => {
    const db = fakeDb({ tables: [] })
    expect(await allowAllIps(db.run)).toEqual({ kind: 'noTable' })
    expect(db.sent).toHaveLength(1)
    expect(db.sent[0]).toContain("TABLE_SCHEMA = DATABASE()")
  })

  it('deviceIds 열이 없으면 건너뛴다(대소문자만 다른 테이블 이름도 찾는다)', async () => {
    const db = fakeDb({ tables: ['WhiteList'], columns: [{ name: 'id', key: 'PRI' }, { name: 'name', key: '' }] })
    expect(await allowAllIps(db.run)).toEqual({ kind: 'noColumn', table: 'WhiteList' })
    expect(db.sent[1]).toContain(`TABLE_NAME = ${hexLiteral('WhiteList')}`)
  })

  it('기본키로 바뀐 행만 한 트랜잭션으로 되쓰고, 값은 16진 리터럴로 넣는다', async () => {
    const db = fakeDb({
      tables: ['whitelist'],
      columns: [{ name: 'id', key: 'PRI' }, { name: 'DeviceIds', key: '' }],
      rows: [
        ['1', H(`{"ip": ["${A}"]}`)],
        ['2', H('{"ip": ["*"]}')],
        ['3', 'NULL'],
        ['4', H('not json')],
        ['5', H(`{"ip": "${B}"}`)]
      ]
    })
    const r = await allowAllIps(db.run)
    expect(r).toEqual({ kind: 'done', table: 'whitelist', changed: 2, already: 1, skipped: 2 })
    expect(db.sent[2]).toBe('SELECT HEX(`id`), HEX(`DeviceIds`) FROM `whitelist`')
    const tx = db.sent[3].split('\n')
    expect(tx[0]).toBe('START TRANSACTION;')
    expect(tx[tx.length - 1]).toBe('COMMIT;')
    expect(tx.slice(1, -1)).toEqual([
      `UPDATE \`whitelist\` SET \`DeviceIds\` = CONVERT(${hexLiteral(`{"ip": ["${A}", "*"]}`)} USING utf8mb4) WHERE HEX(\`id\`) = '1';`,
      `UPDATE \`whitelist\` SET \`DeviceIds\` = CONVERT(${hexLiteral(`{"ip": ["${B}", "*"]}`)} USING utf8mb4) WHERE HEX(\`id\`) = '5';`
    ])
    // 값이 SQL 에 글자 그대로 들어가지 않는다
    expect(db.sent.join('\n')).not.toContain(A)
  })

  it('기본키가 없으면 원래 값이 같은 행을 그 값으로 찾아 고친다(같은 값은 한 번만)', async () => {
    const same = H(`{"ip": ["${A}"]}`)
    const db = fakeDb({ tables: ['whitelist'], columns: [{ name: 'deviceIds', key: '' }], rows: [[same], [same]] })
    const r = await allowAllIps(db.run)
    expect(r).toMatchObject({ kind: 'done', changed: 2 })
    const tx = db.sent[3].split('\n')
    expect(tx).toHaveLength(3)
    expect(tx[1]).toBe(`UPDATE \`whitelist\` SET \`deviceIds\` = CONVERT(${hexLiteral(`{"ip": ["${A}", "*"]}`)} USING utf8mb4) WHERE HEX(\`deviceIds\`) = '${same}';`)
  })

  it('바뀔 행이 없으면 UPDATE 를 보내지 않는다', async () => {
    const db = fakeDb({ tables: ['whitelist'], columns: [{ name: 'id', key: 'PRI' }, { name: 'deviceIds', key: '' }], rows: [['1', H('{"ip": ["*"]}')]] })
    expect(await allowAllIps(db.run)).toMatchObject({ kind: 'done', changed: 0, already: 1 })
    expect(db.sent).toHaveLength(3)
  })

  it('UPDATE 가 실패하면 던진다(호출한 쪽이 경고로 바꾼다)', async () => {
    const db = fakeDb({ tables: ['whitelist'], columns: [{ name: 'id', key: 'PRI' }, { name: 'deviceIds', key: '' }], rows: [['1', H('{}')]], failUpdate: true })
    await expect(allowAllIps(db.run)).rejects.toThrow('Lock wait timeout')
  })

  it('HEX 가 아닌 출력이 오면 SQL 에 넣지 않고 던진다', async () => {
    const db = fakeDb({ tables: ['whitelist'], columns: [{ name: 'id', key: 'PRI' }, { name: 'deviceIds', key: '' }], rows: [["1' OR '1'='1", H('{}')]] })
    await expect(allowAllIps(db.run)).rejects.toThrow('HEX')
    expect(db.sent).toHaveLength(3)
  })
})
