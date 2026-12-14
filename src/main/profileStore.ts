import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { ClientProfile, ClientSummary } from '@shared/client'
import { validateClientName } from '@shared/clientName'
import { parseProfile, readExtra, serializeProfile, splitFrontmatter } from './frontmatter'
import { writeFileAtomic } from './fsUtil'
import { clientSubdir } from './clientData'

const PROFILE_SUFFIX = '_개발환경.md'
const DEFAULT_BODY = '\n## 메모\n\n'
const BAD_NAME = '업체 이름에 쓸 수 없는 문자가 있습니다.'

// 화면에서도 같은 규칙을 쓰도록 shared 로 옮기고, 기존 import 경로는 그대로 두기 위해 다시 내보낸다.
export { validateClientName }

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function listMd(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(d => d.isFile() && d.name.toLowerCase().endsWith('.md'))
      .map(d => d.name)
      .sort((a, b) => a.localeCompare(b, 'ko'))
  } catch (e: unknown) {
    console.error(`폴더를 읽지 못했습니다: ${dir}`, e)
    return []
  }
}

/** 파일이나 폴더를 휴지통으로 보내는 함수(Electron 의 shell.trashItem). 테스트에서는 가짜를 넣는다. */
export type TrashFn = (path: string) => Promise<void>

const NO_TRASH = '휴지통을 사용할 수 없습니다.'
const noTrash: TrashFn = async () => { throw new Error(NO_TRASH) }

export class ProfileStore {
  constructor(
    private readonly getDirs: () => { clientsDir: string; dataDir: string },
    private readonly trash: TrashFn = noTrash
  ) {}

  list(): ClientSummary[] {
    const { clientsDir } = this.getDirs()
    if (clientsDir === '' || !isDir(clientsDir)) return []
    let names: string[]
    try {
      names = readdirSync(clientsDir, { withFileTypes: true })
        .filter(d => d.isDirectory() && !d.name.startsWith('.'))
        .map(d => d.name)
    } catch (e: unknown) {
      console.error('업체 폴더를 읽지 못했습니다', e)
      return []
    }
    return names.sort((a, b) => a.localeCompare(b, 'ko')).map(name => this.summarize(name))
  }

  register(name: string, profile: ClientProfile): ClientSummary {
    const dir = this.clientDir(name)
    if (!isDir(dir)) throw new Error('업체 폴더를 찾지 못했습니다.')
    const existing = listMd(dir).find(f => f.endsWith(PROFILE_SUFFIX))
    let file = join(dir, `${name}${PROFILE_SUFFIX}`)
    let body = DEFAULT_BODY
    let extra: Record<string, unknown> = {}
    if (existing) {
      file = join(dir, existing)
      const text = readFileSync(file, 'utf8')
      body = splitFrontmatter(text).body
      // 사용자가 머리말에 직접 적어 둔 다른 항목은 그대로 둔다
      extra = readExtra(text)
    }
    writeFileAtomic(file, serializeProfile(profile, body, extra))
    const { dataDir } = this.getDirs()
    // 업체를 등록하면 로컬 덤프 폴더를 만들어 둔다(원본 폴더를 지정했으면 거기서 가져와 이 폴더를 채운다)
    const dumpDir = clientSubdir(dataDir, name, 'db')
    if (dumpDir !== '') mkdirSync(dumpDir, { recursive: true })
    return this.summarize(name)
  }

  create(name: string, profile: ClientProfile): ClientSummary {
    const trimmed = name.trim()
    const problem = validateClientName(trimmed)
    if (problem !== '') throw new Error(problem)
    const dir = this.clientDir(trimmed)
    if (existsSync(dir)) throw new Error('같은 이름의 업체 폴더가 이미 있습니다.')
    // 처음 쓰는 사람은 업체 폴더(기본 {데이터 폴더}\clients)가 아직 없을 수 있다
    mkdirSync(dir, { recursive: true })
    return this.register(trimmed, profile)
  }

  setFavorite(name: string, favorite: boolean): ClientSummary {
    const dir = this.clientDir(name)
    const file = listMd(dir).find(f => f.endsWith(PROFILE_SUFFIX))
    if (!file) throw new Error('등록된 업체가 아닙니다.')
    const path = join(dir, file)
    const parsed = parseProfile(readFileSync(path, 'utf8'))
    if (!parsed.ok) throw new Error(parsed.error)
    writeFileAtomic(path, serializeProfile({ ...parsed.profile, favorite }, parsed.body, parsed.extra))
    return this.summarize(name)
  }

  /** 등록 해제: 그 업체의 *_개발환경.md 파일만 휴지통으로 보낸다. 노트와 DB 덤프는 그대로 둔다. */
  async unregister(name: string): Promise<ClientSummary> {
    const dir = this.existingClientDir(name)
    const files = listMd(dir).filter(f => f.endsWith(PROFILE_SUFFIX))
    if (files.length === 0) throw new Error('등록된 업체가 아닙니다.')
    for (const f of files) await this.toTrash(join(dir, f))
    return this.summarize(name)
  }

  /** 업체 삭제: 옵시디언의 업체 폴더 전체를 휴지통으로 보낸다. DB 덤프 폴더는 건드리지 않는다. */
  async remove(name: string): Promise<void> {
    await this.toTrash(this.existingClientDir(name))
  }

  private async toTrash(path: string): Promise<void> {
    // 마지막 확인: 업체 폴더 루트의 안쪽만 지울 수 있다
    const { clientsDir } = this.getDirs()
    const rel = relative(resolve(clientsDir), resolve(path))
    if (clientsDir === '' || rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new Error(BAD_NAME)
    try {
      await this.trash(path)
    } catch (e: unknown) {
      if (e instanceof Error && e.message === NO_TRASH) throw e
      console.error(`휴지통으로 옮기지 못했습니다: ${path}`, e)
      throw new Error('휴지통으로 옮기지 못했습니다. 파일이 다른 프로그램에서 열려 있는지 확인해 주세요.')
    }
  }

  /** 이름을 검증하고, 실제로 있는 업체 폴더의 경로를 돌려준다 */
  private existingClientDir(name: string): string {
    if (name.includes('..')) throw new Error(BAD_NAME)
    const dir = this.clientDir(name)
    if (!isDir(dir)) throw new Error('업체 폴더를 찾지 못했습니다.')
    return dir
  }

  private clientDir(name: string): string {
    const { clientsDir } = this.getDirs()
    if (clientsDir === '') throw new Error('옵시디언 업체 폴더가 설정되지 않았습니다. 설정에서 폴더를 지정해 주세요.')
    if (name === '' || name === '.' || name === '..' || /[\\/:]/.test(name)) throw new Error(BAD_NAME)
    return join(clientsDir, name)
  }

  private summarize(name: string): ClientSummary {
    const dir = this.clientDir(name)
    const notes = listMd(dir)
    const base = { name, notes, lastViewed: 0 }
    const profileFile = notes.find(f => f.endsWith(PROFILE_SUFFIX))
    if (!profileFile) return { ...base, status: 'unregistered', profile: null, error: '' }
    try {
      const parsed = parseProfile(readFileSync(join(dir, profileFile), 'utf8'))
      if (parsed.ok) return { ...base, status: 'registered', profile: parsed.profile, error: '' }
      return { ...base, status: 'invalid', profile: null, error: parsed.error }
    } catch (e: unknown) {
      console.error(`${profileFile} 을 읽지 못했습니다`, e)
      return { ...base, status: 'invalid', profile: null, error: '개발환경.md 를 읽지 못했습니다.' }
    }
  }
}
