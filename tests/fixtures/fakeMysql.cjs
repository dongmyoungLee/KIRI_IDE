// 가짜 mysql / mysqldump. 실제 DB 에 접속하지 않고, 받은 인자·환경 변수·표준 입력을 기록한다.
//   node fakeMysql.cjs <mysql|mysqldump> [원래 인자...]
// 환경 변수
//   FAKE_DB_LOG       기록 파일(JSON 한 줄씩)
//   FAKE_DB_STATE     상태 폴더(tables.txt: SHOW FULL TABLES 로 돌려줄 내용, provided-*: 넣은 것 표시, control.json: 실행 중에 바꾸는 설정)
//   FAKE_DB_FAIL      이 글자가 인자나 입력에 들어 있으면 실패한다
//   FAKE_DB_DELAY_MS  끝내기 전에 기다리는 시간
const fs = require('node:fs')
const path = require('node:path')

const [tool, ...argv] = process.argv.slice(2)
const logFile = process.env.FAKE_DB_LOG || ''
const stateDir = process.env.FAKE_DB_STATE || ''
// 이미 떠 있는 앱을 상대로 동작을 바꿀 수 있게, 상태 폴더의 control.json({ "fail": "...", "delayMs": 0 })이 환경 변수보다 우선한다
let control = {}
try {
  control = JSON.parse(fs.readFileSync(path.join(stateDir, 'control.json'), 'utf8'))
} catch {
  control = {}
}
const failOn = typeof control.fail === 'string' ? control.fail : process.env.FAKE_DB_FAIL || ''
const delay = Number(typeof control.delayMs === 'number' ? control.delayMs : process.env.FAKE_DB_DELAY_MS || 0)
const start = Date.now()

function finish(code, input, err) {
  setTimeout(() => {
    if (logFile) {
      const entry = {
        tool, argv, pid: process.pid, start, end: Date.now(), code,
        env: { MYSQL_PWD: process.env.MYSQL_PWD === undefined ? null : process.env.MYSQL_PWD },
        stdin: input.length > 4000 ? input.slice(0, 4000) : input
      }
      try {
        fs.appendFileSync(logFile, JSON.stringify(entry) + '\n')
      } catch (e) {
        console.error(e)
      }
    }
    if (err) process.stderr.write(err + '\n')
    process.exitCode = code
  }, delay)
}

function readState(name) {
  try {
    return fs.readFileSync(path.join(stateDir, name), 'utf8')
  } catch {
    return ''
  }
}

let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => { input += d })
process.stdin.on('end', () => {
  const all = argv.join(' ') + '\n' + input
  if (failOn !== '' && all.includes(failOn)) return finish(1, input, `ERROR 1064 (42000) at line 3: 가짜 실패 (${failOn})`)

  if (tool === 'mysqldump') {
    const out = argv.find((a) => a.startsWith('--result-file='))
    const table = argv[argv.length - 1]
    if (out) fs.writeFileSync(out.slice('--result-file='.length), `-- 가짜 덤프: ${table}\nCREATE TABLE \`${table}\` (id INT);\n`)
    return finish(0, input, '')
  }

  if (argv.some((a) => a.includes('SHOW FULL TABLES'))) {
    process.stdout.write(readState('tables.txt'))
    return finish(0, input, '')
  }

  // 순서 의존 흉내: "-- requires: X" 는 X 가 먼저 들어가 있어야 하고, "-- provides: X" 는 X 를 넣은 것으로 표시한다
  const needs = /-- requires: (\S+)/.exec(input)
  if (needs && stateDir && !fs.existsSync(path.join(stateDir, `provided-${needs[1]}`))) {
    return finish(1, input, `ERROR 1146 (42S02) at line 1: Table '${needs[1]}' doesn't exist`)
  }
  const gives = /-- provides: (\S+)/.exec(input)
  if (gives && stateDir) fs.writeFileSync(path.join(stateDir, `provided-${gives[1]}`), '')
  finish(0, input, '')
})
