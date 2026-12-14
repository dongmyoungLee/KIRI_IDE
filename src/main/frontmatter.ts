import { parse, stringify } from 'yaml'
import type { ClientProfile, ServiceConfig } from '@shared/client'

export function splitFrontmatter(text: string): { yaml: string | null; body: string } {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const open = /^---[ \t]*\r?\n/.exec(src)
  if (!open) return { yaml: null, body: src }
  const rest = src.slice(open[0].length)
  const close = /^---[ \t]*(?:\r?\n|$)/m.exec(rest)
  if (!close) return { yaml: null, body: src }
  return { yaml: rest.slice(0, close.index), body: rest.slice(close.index + close[0].length) }
}

export type ParseProfileResult =
  | { ok: true; profile: ClientProfile; body: string; extra: Record<string, unknown> }
  | { ok: false; error: string }

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function nonEmpty(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== ''
}

function readService(key: 'frontend' | 'backend', raw: unknown): ServiceConfig | null | string {
  if (raw === undefined || raw === null) return null
  if (!isRecord(raw)) return `개발환경.md 머리말: ${key} 항목 형식이 올바르지 않습니다.`
  for (const field of ['path', 'branch', 'command'] as const) {
    if (!nonEmpty(raw[field])) return `개발환경.md 머리말: ${key}.${field} 값이 비어 있습니다.`
  }
  const config: ServiceConfig = {
    path: raw.path as string,
    branch: raw.branch as string,
    command: raw.command as string,
    cwd: nonEmpty(raw.cwd) ? raw.cwd : '.',
    url: typeof raw.url === 'string' ? raw.url : ''
  }
  // 빌드 항목은 선택: 없거나 비었으면 키를 만들지 않는다(예전 파일과 같은 모양)
  if (nonEmpty(raw.buildCommand)) config.buildCommand = raw.buildCommand.trim()
  if (nonEmpty(raw.buildPath)) config.buildPath = raw.buildPath.trim()
  return config
}

/** 머리말에 쓸 모양: 비어 있는 빌드 항목은 쓰지 않는다 */
function writeService(config: ServiceConfig): Record<string, unknown> {
  const { buildCommand, buildPath, ...rest } = config
  const out: Record<string, unknown> = { ...rest }
  if ((buildCommand ?? '').trim() !== '') out.buildCommand = (buildCommand ?? '').trim()
  if ((buildPath ?? '').trim() !== '') out.buildPath = (buildPath ?? '').trim()
  return out
}

const KNOWN_KEYS = ['frontend', 'backend', 'favorite', 'db']

/** 머리말에서 앱이 모르는 항목(사용자가 직접 적은 것)만 골라낸다. 다시 저장할 때 잃지 않기 위해서다. */
export function readExtra(text: string): Record<string, unknown> {
  const { yaml } = splitFrontmatter(text)
  if (yaml === null) return {}
  try {
    const data: unknown = parse(yaml)
    if (!isRecord(data)) return {}
    return Object.fromEntries(Object.entries(data).filter(([k]) => !KNOWN_KEYS.includes(k)))
  } catch {
    return {}
  }
}

export function parseProfile(text: string): ParseProfileResult {
  const { yaml, body } = splitFrontmatter(text)
  if (yaml === null) return { ok: false, error: '개발환경.md 에 머리말(---)이 없습니다.' }
  let data: unknown
  try {
    data = parse(yaml)
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    return { ok: false, error: `개발환경.md 머리말을 읽지 못했습니다. ${msg}` }
  }
  if (data === null || data === undefined) data = {}
  if (!isRecord(data)) return { ok: false, error: '개발환경.md 머리말을 읽지 못했습니다. 항목 형식이 올바르지 않습니다.' }
  const frontend = readService('frontend', data.frontend)
  if (typeof frontend === 'string') return { ok: false, error: frontend }
  const backend = readService('backend', data.backend)
  if (typeof backend === 'string') return { ok: false, error: backend }
  if (frontend === null && backend === null) {
    return { ok: false, error: '개발환경.md 머리말: frontend 또는 backend 중 하나는 있어야 합니다.' }
  }
  const profile: ClientProfile = { frontend, backend, favorite: data.favorite === true }
  // db 는 선택 항목: 값이 없거나 형식이 다르면 지정하지 않은 것으로 본다(기본 위치 사용)
  if (isRecord(data.db) && nonEmpty(data.db.path)) profile.db = { path: data.db.path.trim() }
  const extra = Object.fromEntries(Object.entries(data).filter(([k]) => !KNOWN_KEYS.includes(k)))
  return { ok: true, profile, body, extra }
}

export function serializeProfile(profile: ClientProfile, body: string, extra: Record<string, unknown> = {}): string {
  const doc: Record<string, unknown> = {}
  if (profile.frontend) doc.frontend = writeService(profile.frontend)
  if (profile.backend) doc.backend = writeService(profile.backend)
  doc.favorite = profile.favorite
  const dbPath = profile.db?.path.trim() ?? ''
  if (dbPath !== '') doc.db = { path: dbPath }
  for (const [k, v] of Object.entries(extra)) if (!KNOWN_KEYS.includes(k)) doc[k] = v
  const yaml = stringify(doc, { lineWidth: 0 })
  return `---\n${yaml}---\n${body}`
}
