// 테스트용 가짜 서버. 로그를 찍고 포트를 연다.
//   --port N        N 포트를 연다
//   --delay MS      포트를 열기 전 대기
//   --child         직접 열지 않고 손자 프로세스를 띄워 그쪽이 포트를 열게 한다(npm run → node 흉내)
//   --exit-after MS MS 뒤 스스로 종료
//   --code N        스스로 종료할 때의 종료 코드
//   --flood N       시작 직후 N줄을 한꺼번에 출력
//   --tick MS       MS 마다 한 줄씩 출력
//   --name TEXT     로그에 붙일 이름
//   --env-out FILE  환경 변수 --env-name(기본 DB_PASSWORD) 의 값을 FILE 에 한 줄(JSON)씩 덧붙인다. 로그에는 찍지 않는다
//   --env-name NAME
const net = require('node:net')
const fs = require('node:fs')
const { spawn } = require('node:child_process')

const args = process.argv.slice(2)
const has = (k) => args.includes(k)
const val = (k, d) => (has(k) ? args[args.indexOf(k) + 1] : d)

const port = Number(val('--port', '0'))
const delay = Number(val('--delay', '0'))
const exitAfter = Number(val('--exit-after', '-1'))
const code = Number(val('--code', '0'))
const flood = Number(val('--flood', '0'))
const tick = Number(val('--tick', '0'))
const name = val('--name', 'fake')
const ESC = String.fromCharCode(27)
const envOut = val('--env-out', '')
const envName = val('--env-name', 'DB_PASSWORD')
if (envOut !== '' && !has('--child')) {
  const value = Object.prototype.hasOwnProperty.call(process.env, envName) ? process.env[envName] : null
  fs.appendFileSync(envOut, JSON.stringify({ pid: process.pid, value }) + '\n')
}

if (has('--child')) {
  console.log(`[${name}] parent pid ${process.pid}`)
  const rest = args.filter((a) => a !== '--child')
  const child = spawn(process.execPath, [__filename, ...rest], { stdio: 'inherit', windowsHide: true })
  console.log(`[${name}] child pid ${child.pid}`)
  child.on('exit', (c) => process.exit(c ?? 0))
} else {
  console.log(`[${name}] starting pid ${process.pid}`)
  console.log(`${ESC}[32mDONE${ESC}[39m  색 코드가 든 줄`)
  console.error('WARN  사용되지 않는 컴포넌트가 3개 있습니다')
  console.error('ERROR GET /api/stock 연결 시간이 초과되었습니다')
  console.error('stderr 로 나온 평범한 줄')
  for (let i = 1; i <= flood; i++) console.log(`flood ${i}`)
  if (tick > 0) {
    let n = 0
    setInterval(() => console.log(`tick ${++n}`), tick)
  }
  if (port > 0) {
    setTimeout(() => {
      const server = net.createServer((socket) => socket.end())
      server.on('error', (e) => {
        console.error(`Error: listen ${e.code}: address already in use :::${port}`)
        process.exit(1)
      })
      server.listen(port, '127.0.0.1', () => console.log(`App running at: http://localhost:${port}/`))
    }, delay)
  }
  if (exitAfter >= 0) setTimeout(() => process.exit(code), exitAfter)
  else setInterval(() => undefined, 1000)
}
