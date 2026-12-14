'use strict'
// KIRI IDE 가 자기가 여는 Claude 탭에만 --settings 로 붙이는 상태 표시줄 스크립트.
// Claude Code 가 상태 표시줄을 그릴 때마다 stdin 으로 주는 JSON 에서 사용량(rate_limits)만 꺼내
// 이 파일이 있는 폴더의 {계정 id}.statusline.json 에 적는다. 자격 증명이나 대화 내용은 읽지도 적지도 않는다.
// 이 스크립트는 자기 파일에만 쓴다. 화면 없는 실행에서 받은 값과의 병합은 앱(메인)이 맡아 {계정 id}.json 에 쓴다(두 쪽이 같은 파일을 고치지 않는다).
// 두 파일의 모양은 같다: { account, at, rate_limits: { 창: { used_percentage, resets_at, at } }, raw }  (창의 at 은 그 창을 받은 시각)
//   KIRI_CLAUDE_ACCOUNT   계정 id(파일 이름)
//   KIRI_ORIG_STATUSLINE  사용자가 원래 쓰던 상태 표시줄 명령. 있으면 같은 stdin 으로 실행해 그 출력을 그대로 내보낸다.
// 어떤 경우에도 예외로 죽지 않고 빨리 끝나야 한다(Claude Code 의 화면이 이 출력을 기다린다).
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const ORIG_TIMEOUT_MS = 2500

function isRecord(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** 사용량 창 하나({ used_percentage, resets_at, at }). at 은 그 창을 받은 시각(ms)이고, 주지 않으면 넣지 않는다. 쓸 수 없으면 null */
function readWindow(v, at) {
  if (!isRecord(v)) return null
  const pct = num(v.used_percentage)
  if (pct === null) return null
  const out = { used_percentage: Math.min(100, Math.max(0, pct)) }
  const resets = num(v.resets_at)
  if (resets !== null) out.resets_at = resets
  if (num(at) !== null) out.at = at
  return out
}

/** 파일 이름으로 써도 되는 계정 id 만 받는다 */
function safeAccount(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : ''
}

/**
 * 핵심: 상태 표시줄 입력 → 기록할 객체. 사용량이 없으면(구독이 아니거나 아직 첫 응답 전) null.
 * 창은 서로 독립적으로 없을 수 있으므로, 이번에 없는 창은 지난 기록(prev)의 값을 그대로 둔다.
 */
function buildRecord(input, account, now, prev) {
  if (!isRecord(input) || !isRecord(input.rate_limits)) return null
  // 키 이름을 정해 두지 않는다: 문서에는 five_hour, seven_day 뿐이지만 모델별 창(seven_day_fable 등)이 더 올 수 있다
  const fresh = {}
  for (const key of Object.keys(input.rate_limits)) {
    const w = readWindow(input.rate_limits[key], now)
    if (w) fresh[key] = w
  }
  if (Object.keys(fresh).length === 0) return null
  const limits = {}
  const old = isRecord(prev) && isRecord(prev.rate_limits) ? prev.rate_limits : {}
  for (const key of Object.keys(old)) {
    // 지난 창은 받았던 시각을 그대로 둔다(없으면 지난 기록 전체의 시각)
    const w = readWindow(old[key], isRecord(old[key]) && num(old[key].at) !== null ? old[key].at : prev.at)
    if (w) limits[key] = w
  }
  Object.assign(limits, fresh)
  // raw: 이번에 받은 rate_limits 원본 그대로(실제 키 이름과 모양을 나중에 확인할 수 있게)
  return { account, at: now, rate_limits: limits, raw: input.rate_limits }
}

/** 원래 상태 표시줄이 없을 때 내보낼 짧은 문구 */
function defaultLine(input) {
  const model = isRecord(input) && isRecord(input.model) && typeof input.model.display_name === 'string' ? input.model.display_name : 'Claude'
  const five = isRecord(input) && isRecord(input.rate_limits) ? readWindow(input.rate_limits.five_hour) : null
  return five ? `${model} · 5h ${Math.round(five.used_percentage)}%` : model
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** 이 스크립트가 쓰는 파일 이름 */
function recordFile(account) {
  return `${account}.statusline.json`
}

/** 임시 파일에 쓴 뒤 이름을 바꿔, 읽는 쪽이 반쯤 쓰인 파일을 보지 않게 한다 */
function writeRecord(dir, record) {
  const file = path.join(dir, recordFile(record.account))
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(tmp, JSON.stringify(record))
    fs.renameSync(tmp, file)
  } catch {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      // 남은 임시 파일은 다음 실행에 영향을 주지 않는다
    }
  }
}

/** 이 스크립트가 bash 아래에서 돌고 있으면 그 bash, 아니면 '' */
function bashPath(env) {
  if (env.SHLVL === undefined && env.MSYSTEM === undefined) return ''
  const candidates = [env.CLAUDE_CODE_GIT_BASH_PATH, env.SHELL, 'C:\\Program Files\\Git\\bin\\bash.exe']
  for (const c of candidates) {
    if (typeof c === 'string' && /^[A-Za-z]:[\\/]/.test(c) && fs.existsSync(c)) return c
  }
  return 'bash'
}

/**
 * 사용자의 원래 상태 표시줄 명령을 같은 stdin 으로 실행한다. Claude Code 가 Windows 에서 하듯 bash 가 있으면 bash 로, 없으면 PowerShell 로.
 * 출력을 얻지 못하면 null
 */
function runOriginal(command, text, env) {
  const childEnv = { ...env }
  delete childEnv.KIRI_ORIG_STATUSLINE
  const options = { input: text, encoding: 'utf8', env: childEnv, timeout: ORIG_TIMEOUT_MS, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
  const attempts = []
  const bash = process.platform === 'win32' ? bashPath(env) : ''
  if (bash !== '') attempts.push(() => spawnSync(bash, ['-c', command], options))
  else if (process.platform === 'win32') attempts.push(() => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], options))
  attempts.push(() => spawnSync(command, [], { ...options, shell: true }))
  for (const attempt of attempts) {
    try {
      const r = attempt()
      if (!r.error && r.status === 0 && typeof r.stdout === 'string' && r.stdout.trim() !== '') return r.stdout
    } catch {
      // 다음 방법으로 넘어간다
    }
  }
  return null
}

function main() {
  let text = ''
  let input = null
  try {
    text = fs.readFileSync(0, 'utf8')
    input = JSON.parse(text)
  } catch {
    input = null
  }
  try {
    const account = safeAccount(process.env.KIRI_CLAUDE_ACCOUNT)
    if (account !== '') {
      const record = buildRecord(input, account, Date.now(), readJson(path.join(__dirname, recordFile(account))))
      if (record) writeRecord(__dirname, record)
    }
  } catch {
    // 기록 실패가 상태 표시줄을 막지 않는다
  }
  let line = null
  try {
    const orig = process.env.KIRI_ORIG_STATUSLINE
    if (typeof orig === 'string' && orig.trim() !== '') line = runOriginal(orig, text, process.env)
  } catch {
    line = null
  }
  try {
    process.stdout.write(line !== null ? line : `${defaultLine(input)}\n`)
  } catch {
    // 내보낼 곳이 닫혔으면 할 수 있는 일이 없다
  }
}

module.exports = { buildRecord, defaultLine, safeAccount, readWindow, recordFile }

if (require.main === module) {
  try {
    main()
  } catch {
    // 여기까지 오지 않지만, 어떤 경우에도 0 으로 끝낸다
  }
  process.exitCode = 0
}
