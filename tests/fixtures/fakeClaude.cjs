// 테스트용 가짜 Claude Code. 화면 없는 실행(-p --output-format stream-json)을 흉내 낸다.
//   stdin 으로 프롬프트를 읽고, 받은 cwd·인자·프롬프트를 <dir>/calls.jsonl 에 한 줄씩 남긴 뒤 stream-json 을 출력한다.
//   <dir> 은 --fake-dir <폴더> 인자 또는 환경 변수 FAKE_CLAUDE_DIR.
//   <dir>/ctl.json 으로 동작을 조절한다(없으면 기본값):
//     delayMs   결과를 내기 전 대기        tickMs   대기하는 동안 어시스턴트 글을 내는 간격
//     exitCode  종료 코드                  isError  result 를 오류로
//     limit     사용량 한도 문구로 실패    lines    시작 직후 한꺼번에 낼 어시스턴트 글 수
//     stderr    오류 출력에 낼 글          noResult result 이벤트를 내지 않음
//     hang      끝내지 않고 계속 대기      child    손자 프로세스를 띄워 둔다(프로세스 트리 종료 확인용)
//     byPrompt  { "프롬프트에 든 글": { 위 항목들 } } 프롬프트에 그 글이 들어 있으면 덮어쓴다
//   사용량 이벤트(실제 Claude Code 가 화면 없는 실행에서 내보내는 rate_limit_event 흉내):
//     rateEvents  내보낼 rate_limit_info 의 배열. 없으면 주간 창 하나(실제 출력과 같은 모양), [] 나 null 이면 내보내지 않는다.
//                 원소가 { "late": true, ...info } 이면 결과 직전에 낸다(한 실행에서 여러 번 오는 경우)
//     rateEventsByAccount  { 계정 id: rateEvents }   계정(KIRI_CLAUDE_ACCOUNT)마다 다르게
//     rejectModel  "haiku" 처럼 적으면 --model 그 값으로 불렸을 때 모델 오류로 실패한다(모델 옵션 없이 다시 부르면 성공)
//     needLogin    설정 폴더에 로그인 표식이 없으면 로그인 안내를 내고 실패한다
//   `/usage`(stdin 이 그 한 줄일 때. 실제 Claude Code 2.1.x 가 모델 요청 없이 글로 출력하는 사용량 흉내):
//     usage  "week-fable"(기본. 주간 + Fable — 실제로 확인한 출력 모양) | "session"(세션 + 주간 + Fable) | "none"(창 줄 없음)
//            | "login"(로그인 필요 문구로 실패) | "legacy"(명령을 모르는 구버전: 보통 프롬프트처럼 처리한다)
//     usageByAccount  { 계정 id: 위 값 }      usageText  이 글을 그대로 출력한다(모양을 직접 정할 때)
//     rejectOption    "--no-session-persistence" 처럼 적으면 그 옵션으로 불렸을 때 모르는 옵션이라며 실패한다
//   --output-format stream-json 없이 불리면(글 출력) 결과 글만 출력한다.
//
// 계정 흉내(로그인 정보는 CLAUDE_CONFIG_DIR 폴더의 fake-login.json 표식 하나뿐이다. 실제 자격 증명 파일은 만들지도 읽지도 않는다):
//   auth status   표식이 있으면 로그인됨 JSON 을 내고 0, 없으면 1 로 끝난다. 받은 인자·환경은 <dir>/auth-calls.jsonl 에 남긴다.
//   auth login    잠시 뒤(ctl.loginDelayMs, 기본 800) 표식을 쓰고 끝난다(--email 을 주면 그 이메일로). ctl.loginFail 이면 실패
//   auth logout   표식을 지운다
//   그 밖에 -p 가 없으면 대화형 흉내: 받은 인자·환경을 <dir>/sessions.jsonl 에 남기고, --session-id/--resume 의 대화 파일을
//   <설정 폴더>/projects 아래에 만들고(--resume 인데 없으면 실패), --settings 의 statusLine 명령을 한 번 실행해 rate_limits 를 넘긴다.
//     ctl.rateLimits 넘길 값(null 이면 넘기지 않음)   ctl.rateLimitsByAccount { 계정 id: 값 }   ctl.noTranscript 대화 파일을 만들지 않음
//   안전장치: 설정 폴더는 임시 폴더(os.tmpdir()) 아래일 때만 건드린다. 그 밖의 폴더(실제 ~/.claude 등)면 아무것도 하지 않고 2 로 끝난다.
//   CLAUDE_CONFIG_DIR 가 없으면 <dir>/no-config-dir 를 쓴다(실제 기본 폴더를 쓰지 않는다).
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawn, spawnSync } = require('node:child_process')

const args = process.argv.slice(2)
const at = args.indexOf('--fake-dir')
const dir = at >= 0 ? args[at + 1] : process.env.FAKE_CLAUDE_DIR || ''

if (args.includes('--sleeper')) {
  setInterval(() => {}, 1000)
} else if (args.includes('auth')) {
  auth()
} else if (!args.includes('-p') && !args.includes('--print')) {
  interactive()
} else {
  let prompt = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => { prompt += chunk })
  process.stdin.on('end', () => main(prompt))
}

function readCtl(prompt) {
  let ctl = {}
  try {
    ctl = JSON.parse(fs.readFileSync(path.join(dir, 'ctl.json'), 'utf8'))
  } catch {
    ctl = {}
  }
  for (const [key, over] of Object.entries(ctl.byPrompt || {})) {
    if (prompt.includes(key)) ctl = { ...ctl, ...over }
  }
  return ctl
}

/** 글 출력(--output-format 기본값)이면 결과 글만 낸다 */
const asJson = args.includes('stream-json')

function out(obj) {
  if (asJson) process.stdout.write(JSON.stringify(obj) + '\n')
  else if (obj && obj.type === 'result' && typeof obj.result === 'string') process.stdout.write(obj.result + '\n')
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 실제 `/usage` 출력과 같은 모양의 글. 초기화 시각은 지금 기준으로 만든다(주간: 4일 뒤 4am, 세션: 3시간 뒤 정각, 서울 시간) */
function usageOutput(kind) {
  const seoul = (ms) => new Date(ms + 9 * 3600000)
  const week = seoul(Date.now() + 4 * 86400000)
  const weekReset = `${MONTH_NAMES[week.getUTCMonth()]} ${week.getUTCDate()}, 4am (Asia/Seoul)`
  const hour = seoul(Date.now() + 3 * 3600000).getUTCHours()
  const sessionReset = `${hour % 12 === 0 ? 12 : hour % 12}${hour < 12 ? 'am' : 'pm'} (Asia/Seoul)`
  const lines = ['You are currently using your subscription to power your Claude Code usage', '']
  if (kind === 'session') lines.push(`Current session: 12% used · resets ${sessionReset}`)
  if (kind !== 'none') {
    lines.push(`Current week (all models): 38% used · resets ${weekReset}`)
    lines.push(`Current week (Fable): 39% used · resets ${weekReset}`)
  }
  lines.push(
    '', "What's contributing to your usage?", 'Approximate · sessions on this machine only · shares overlap', '',
    'Last 24h · 1566 requests · 10 sessions',
    '  91%  Review sessions active over many hours · whole sessions with requests in 8 or more separate hours',
    '  64%  Current week of long sessions: 70% used in the last day'
  )
  return lines.join('\n') + '\n'
}

function assistant(text) {
  out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, session_id: 'fake' })
}

/** 실제 출력과 같은 모양의 사용량 이벤트 한 줄 */
function rateEvent(info) {
  out({ type: 'rate_limit_event', rate_limit_info: info, uuid: '00000000-0000-4000-8000-00000000fa4e', session_id: 'fake', written_at: new Date().toISOString() })
}

/** 이번 실행에서 낼 사용량 이벤트(rate_limit_info 목록) */
function rateEvents(ctl) {
  const byAccount = (ctl.rateEventsByAccount || {})[process.env.KIRI_CLAUDE_ACCOUNT || '']
  const list = byAccount !== undefined ? byAccount : ctl.rateEvents
  if (list === undefined) {
    const resetsAt = Math.floor(Date.now() / 1000) + 3 * 86400
    return [{
      status: 'allowed', resetsAt, rateLimitType: 'seven_day', overageStatus: 'rejected', overageDisabledReason: 'org_level_disabled', isUsingOverage: false,
      unifiedWindows: { seven_day: { utilization: 0.35, resetsAt, status: 'allowed' } }
    }]
  }
  return Array.isArray(list) ? list : []
}

function main(prompt) {
  const ctl = readCtl(prompt)
  let childPid = null
  if (ctl.child) {
    const child = spawn(process.execPath, [__filename, '--sleeper'], { stdio: 'ignore', windowsHide: true })
    childPid = child.pid
  }
  if (dir) {
    try {
      fs.mkdirSync(dir, { recursive: true })
      fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify({ cwd: process.cwd(), argv: args, prompt, pid: process.pid, childPid, at: Date.now(), configDir: process.env.CLAUDE_CONFIG_DIR || '', account: process.env.KIRI_CLAUDE_ACCOUNT || '' }) + '\n')
    } catch (e) {
      console.error(String(e))
    }
  }
  if (ctl.rejectOption && args.includes(ctl.rejectOption)) {
    process.stderr.write(`error: unknown option '${ctl.rejectOption}'\n`)
    process.exitCode = 1
    return
  }
  const model = args.includes('--model') ? args[args.indexOf('--model') + 1] : ''
  if (ctl.rejectModel && model === ctl.rejectModel) {
    const text = "There's an issue with the selected model (" + model + '). It may not exist or you may not have access to it.'
    out({ type: 'result', subtype: 'success', is_error: true, result: text, num_turns: 1, duration_ms: 1, total_cost_usd: 0 })
    process.exitCode = 1
    return
  }
  if (ctl.needLogin) {
    const cfg = configDir()
    if (cfg === '' || !fs.existsSync(path.join(cfg, 'fake-login.json'))) {
      out({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login', num_turns: 1, duration_ms: 1, total_cost_usd: 0 })
      process.exitCode = 1
      return
    }
  }
  const byAccount = (ctl.usageByAccount || {})[process.env.KIRI_CLAUDE_ACCOUNT || '']
  const usage = byAccount !== undefined ? byAccount : ctl.usage || 'week-fable'
  if (prompt.trim() === '/usage' && usage !== 'legacy') {
    // 모델 요청 없이 로컬에서 처리되는 명령: 사용량 이벤트도 결과 이벤트도 없이 글만 낸다
    if (ctl.hang) return void setInterval(() => {}, 1000)
    setTimeout(() => {
      if (usage === 'login') {
        process.stdout.write('Not logged in · Please run /login\n')
        process.exitCode = 1
        return
      }
      process.stdout.write(typeof ctl.usageText === 'string' ? ctl.usageText : usageOutput(usage))
      process.exitCode = ctl.exitCode || 0
    }, ctl.delayMs || 0)
    return
  }
  const started = Date.now()
  const events = rateEvents(ctl)
  const strip = (info) => {
    const { late, ...rest } = info
    return rest
  }
  out({ type: 'system', subtype: 'init', cwd: process.cwd(), model: 'fake-model', tools: ['Bash', 'Read', 'Edit'], session_id: 'fake' })
  for (const info of events) if (info && !info.late) rateEvent(strip(info))
  assistant(`작업을 시작합니다: ${prompt.split(/\r?\n/)[0]}`)
  out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'git status --short' } }] } })
  out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: ' M src/app.js' }] } })
  out({ type: 'mystery_event', note: '앱이 모르는 형태' })
  for (let i = 1; i <= (ctl.lines || 0); i++) assistant(`줄 ${i}`)
  if (ctl.stderr) process.stderr.write(ctl.stderr + '\n')

  let tick = 0
  const timer = ctl.tickMs ? setInterval(() => assistant(`진행 중 ${++tick}`), ctl.tickMs) : null
  if (ctl.hang) return
  setTimeout(() => {
    if (timer) clearInterval(timer)
    for (const info of events) if (info && info.late) rateEvent(strip(info))
    if (ctl.limit) {
      const text = "You've hit your usage limit · resets 3pm"
      assistant(text)
      out({ type: 'result', subtype: 'success', is_error: true, result: text, num_turns: 1, duration_ms: Date.now() - started, total_cost_usd: 0 })
      process.exitCode = 1
      return
    }
    if (!ctl.noResult) {
      const failed = ctl.isError === true
      out({
        type: 'result', subtype: failed ? 'error_during_execution' : 'success', is_error: failed,
        result: failed ? '작업을 끝내지 못했습니다' : `끝냈습니다: ${prompt.split(/\r?\n/)[0]}`,
        num_turns: 3, duration_ms: Date.now() - started, total_cost_usd: 0.0123
      })
    }
    process.exitCode = ctl.exitCode || 0
  }, ctl.delayMs || 0)
}

// ───────── 계정 흉내 ─────────

function plainCtl() {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'ctl.json'), 'utf8'))
  } catch {
    return {}
  }
}

function note(file, obj) {
  if (!dir) return
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.appendFileSync(path.join(dir, file), JSON.stringify({ ...obj, at: Date.now() }) + '\n')
  } catch (e) {
    console.error(String(e))
  }
}

/** 건드려도 되는 설정 폴더. 임시 폴더 밖이면 ''(거부) */
function configDir() {
  const raw = process.env.CLAUDE_CONFIG_DIR || ''
  if (raw === '') return dir ? path.join(dir, 'no-config-dir') : ''
  const tmp = path.resolve(os.tmpdir()).toLowerCase() + path.sep
  const abs = path.resolve(raw)
  return abs.toLowerCase().startsWith(tmp) ? abs : ''
}

function envNote() {
  return {
    configDir: process.env.CLAUDE_CONFIG_DIR || '', account: process.env.KIRI_CLAUDE_ACCOUNT || '',
    origStatusLine: process.env.KIRI_ORIG_STATUSLINE || '', electronRunAsNode: process.env.ELECTRON_RUN_AS_NODE || ''
  }
}

function refuse() {
  console.error('가짜 Claude: 임시 폴더 밖의 설정 폴더는 건드리지 않습니다: ' + (process.env.CLAUDE_CONFIG_DIR || ''))
  process.exit(2)
}

function auth() {
  const action = args[args.indexOf('auth') + 1] || ''
  const ctl = plainCtl()
  const cfg = configDir()
  note('auth-calls.jsonl', { action, argv: args, cwd: process.cwd(), ...envNote() })
  if (cfg === '') return refuse()
  const marker = path.join(cfg, 'fake-login.json')
  if (action === 'status') {
    if (ctl.statusHang) return void setInterval(() => {}, 1000)
    if (ctl.statusGarbage) {
      console.log('상태를 알 수 없습니다')
      process.exit(3)
    }
    let login = null
    try {
      login = JSON.parse(fs.readFileSync(marker, 'utf8'))
    } catch {
      login = null
    }
    if (!login) {
      console.log(JSON.stringify({ loggedIn: false, authMethod: 'none', apiProvider: 'firstParty', configDirectory: cfg }, null, 2))
      process.exit(1)
    }
    console.log(JSON.stringify({
      loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: login.email, orgName: '예시 조직',
      subscriptionType: 'max', loginExpiresAt: new Date(login.at + 30 * 86400000).toISOString(), configDirectory: cfg
    }, null, 2))
    process.exit(0)
  }
  if (action === 'login') {
    const at = args.indexOf('--email')
    const email = at >= 0 ? args[at + 1] : 'dev@example.com'
    console.log('브라우저에서 로그인을 진행해 주세요(가짜).')
    console.log('열리지 않으면 이 주소를 여세요: https://example.com/fake-login')
    setTimeout(() => {
      if (ctl.loginFail) {
        console.log('Login failed.')
        process.exit(1)
      }
      fs.mkdirSync(cfg, { recursive: true })
      fs.writeFileSync(marker, JSON.stringify({ email, at: Date.now() }))
      console.log('Login successful.')
      process.exit(0)
    }, ctl.loginDelayMs === undefined ? 800 : ctl.loginDelayMs)
    return
  }
  if (action === 'logout') {
    fs.rmSync(marker, { force: true })
    console.log('Successfully logged out.')
    process.exit(0)
  }
  console.error('알 수 없는 auth 명령: ' + action)
  process.exit(2)
}

function optionValue(name) {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] || '' : ''
}

/** --settings 가 가리키는 파일이나 JSON 에서 statusLine 명령을 꺼낸다 */
function statusLineCommand() {
  const raw = optionValue('--settings')
  if (raw === '') return ''
  try {
    const data = JSON.parse(raw.trim().startsWith('{') ? raw : fs.readFileSync(raw, 'utf8'))
    return data && data.statusLine && typeof data.statusLine.command === 'string' ? data.statusLine.command : ''
  } catch {
    return ''
  }
}

function interactive() {
  const ctl = plainCtl()
  const cfg = configDir()
  const resume = args.includes('--resume')
  const session = resume ? optionValue('--resume') : optionValue('--session-id')
  const account = process.env.KIRI_CLAUDE_ACCOUNT || ''
  const base = { mode: resume ? 'resume' : 'new', session, argv: args, cwd: process.cwd(), pid: process.pid, ...envNote() }
  if (cfg === '') {
    note('sessions.jsonl', { ...base, refused: true })
    return refuse()
  }
  const transcript = session ? path.join(cfg, 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'), session + '.jsonl') : ''
  if (resume && !fs.existsSync(transcript)) {
    note('sessions.jsonl', { ...base, notFound: true })
    console.log('No conversation found with session ID: ' + session)
    process.exit(1)
  }
  if (transcript && !ctl.noTranscript) {
    fs.mkdirSync(path.dirname(transcript), { recursive: true })
    fs.appendFileSync(transcript, JSON.stringify({ type: 'fake', account, at: Date.now() }) + '\n')
  }
  let statusLine = null
  const command = statusLineCommand()
  if (command !== '') {
    const byAccount = (ctl.rateLimitsByAccount || {})[account]
    const limits = byAccount !== undefined ? byAccount : ctl.rateLimits !== undefined ? ctl.rateLimits : {
      five_hour: { used_percentage: 42, resets_at: Math.floor(Date.now() / 1000) + 2 * 3600 + 600 },
      seven_day: { used_percentage: 71.5, resets_at: Math.floor(Date.now() / 1000) + 3 * 86400 }
    }
    const input = { session_id: session, model: { id: 'fake-model', display_name: 'Fake' }, workspace: { current_dir: process.cwd() } }
    if (limits) input.rate_limits = limits
    const r = spawnSync(command, [], { shell: true, input: JSON.stringify(input), encoding: 'utf8', timeout: 15000, windowsHide: true })
    statusLine = { command, status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim(), error: r.error ? String(r.error) : '' }
  }
  note('sessions.jsonl', { ...base, statusLine })
  console.log(`FAKE_CLAUDE 대화형 · ${resume ? '이어 열기' : '새 대화'} · session ${session || '(없음)'} · account ${account || '(없음)'}`)
  if (statusLine) console.log(`[statusline] ${statusLine.stdout}`)
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => {
    if (chunk.trim() === '/exit') process.exit(0)
    process.stdout.write(`입력: ${chunk.replace(/\r/g, '\r\n')}`)
  })
  setInterval(() => {}, 1000)
}
