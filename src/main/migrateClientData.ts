import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, rename, rmdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { CLAUDE_CONTEXT_FILE, clientSubdir, type ClientSubdir } from './clientData'

/**
 * 예전 배치에서 업체 폴더로 자료를 옮긴다(앱을 켤 때마다 한 번, 옮길 것이 없으면 아무것도 하지 않는다).
 *   {dataDir}\builds\{업체}\{시각}          → {dataDir}\{업체}\builds\{시각}
 *   {dataDir}\discarded\{업체}\*.patch      → {dataDir}\{업체}\discarded\*.patch
 *   {userData}\claude-context\{업체}.md      → {dataDir}\{업체}\claude\context.md
 *   {userData}\claude-context\{업체}.todo.md → {dataDir}\{업체}\claude\todo-context.md
 * 옮기기만 한다: 새 위치에 같은 이름이 있으면 건너뛰고(덮어쓰지 않는다), 다른 드라이브면 복사한 뒤 원본을 휴지통으로 보낸다.
 * 영구 삭제는 하지 않는다(비게 된 예전 폴더만 지운다). 데이터 폴더가 미설정이면 옮기지 않는다.
 */

export interface ClientDataMoveDeps {
  /** 다른 드라이브로 복사한 뒤 원본을 보낼 휴지통(Electron 의 shell.trashItem) */
  trash(path: string): Promise<void>
  /** 이름 바꾸기. 테스트에서 다른 드라이브(EXDEV)를 흉내 낼 때만 넣는다 */
  rename?(from: string, to: string): Promise<void>
}

export interface ClientDataMigration {
  /** 옮긴 원본 경로 */
  moved: string[]
  /** 새 위치에 같은 이름이 있어 건너뛴 원본 경로 */
  skipped: string[]
  /** 옮기지 못해 그대로 둔 원본 경로 */
  failed: string[]
}

/** 예전 builds 폴더 안의 납품 폴더 이름: 20261204-153012(-2) */
const STAMP_DIR = /^\d{8}-\d{6}(?:-\d+)?$/

function codeOf(e: unknown): string {
  return (e as NodeJS.ErrnoException | null)?.code ?? ''
}

async function entries(dir: string): Promise<{ name: string; dir: boolean }[]> {
  try {
    return (await readdir(dir, { withFileTypes: true })).map((d) => ({ name: d.name, dir: d.isDirectory() }))
  } catch (e: unknown) {
    const code = codeOf(e)
    if (code !== 'ENOENT' && code !== 'ENOTDIR') console.error(`예전 폴더를 읽지 못했습니다: ${dir}`, e)
    return []
  }
}

/** 비어 있을 때만 지운다(안에 남은 것이 있으면 그대로 둔다) */
async function removeIfEmpty(dir: string): Promise<void> {
  try {
    if ((await readdir(dir)).length === 0) await rmdir(dir)
  } catch (e: unknown) {
    const code = codeOf(e)
    if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'ENOTEMPTY') console.error(`빈 예전 폴더를 정리하지 못했습니다: ${dir}`, e)
  }
}

export async function migrateClientData(dataDir: string, userData: string, deps: ClientDataMoveDeps): Promise<ClientDataMigration> {
  const result: ClientDataMigration = { moved: [], skipped: [], failed: [] }
  const root = dataDir.trim()
  if (root === '') return result
  const doRename = deps.rename ?? ((from: string, to: string): Promise<void> => rename(from, to))

  const move = async (from: string, to: string): Promise<void> => {
    if (existsSync(to)) {
      result.skipped.push(from)
      return
    }
    try {
      await mkdir(dirname(to), { recursive: true })
      await doRename(from, to)
      result.moved.push(from)
      return
    } catch (e: unknown) {
      if (codeOf(e) !== 'EXDEV') {
        console.error(`옮기지 못해 그대로 둡니다: ${from}`, e)
        result.failed.push(from)
        return
      }
    }
    // 다른 드라이브: 복사한 뒤 원본은 휴지통으로
    try {
      await cp(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true })
    } catch (e: unknown) {
      console.error(`복사하지 못해 그대로 둡니다: ${from}`, e)
      result.failed.push(from)
      // 반쯤 복사된 것은 휴지통으로(다음 실행 때 "이미 있음"으로 건너뛰지 않게). 원본은 그대로다
      try {
        if (existsSync(to)) await deps.trash(to)
      } catch (te: unknown) {
        console.error(`반쯤 복사된 폴더를 치우지 못했습니다: ${to}`, te)
      }
      return
    }
    try {
      await deps.trash(from)
    } catch (e: unknown) {
      console.error(`복사는 끝났지만 원본을 휴지통으로 보내지 못했습니다: ${from}`, e)
    }
    result.moved.push(from)
  }

  /** {root}\{sub}\{업체}\{항목} → {root}\{업체}\{sub}\{항목}. keep 에 맞는 항목만 옮긴다(예전 배치가 아닌 것은 건드리지 않는다) */
  const moveOld = async (sub: ClientSubdir, keep: (name: string, isDir: boolean) => boolean): Promise<void> => {
    const oldRoot = join(root, sub)
    for (const client of await entries(oldRoot)) {
      if (!client.dir) continue
      const from = join(oldRoot, client.name)
      const target = clientSubdir(root, client.name, sub)
      for (const item of await entries(from)) {
        if (keep(item.name, item.dir)) await move(join(from, item.name), join(target, item.name))
      }
      await removeIfEmpty(from)
    }
    await removeIfEmpty(oldRoot)
  }

  try {
    await moveOld('builds', (name, isDir) => isDir && STAMP_DIR.test(name))
    await moveOld('discarded', (name, isDir) => !isDir && name.toLowerCase().endsWith('.patch'))

    const ctx = join(userData, 'claude-context')
    for (const item of await entries(ctx)) {
      if (item.dir) continue
      const lower = item.name.toLowerCase()
      const todo = lower.endsWith('.todo.md')
      if (!todo && !lower.endsWith('.md')) continue
      const client = item.name.slice(0, item.name.length - (todo ? 8 : 3))
      if (client === '') continue
      await move(join(ctx, item.name), join(clientSubdir(root, client, 'claude'), CLAUDE_CONTEXT_FILE[todo ? 'todo' : 'tab']))
    }
    await removeIfEmpty(ctx)
  } catch (e: unknown) {
    console.error('업체 자료를 업체 폴더로 옮기는 중 문제가 생겼습니다(남은 것은 그대로 둡니다)', e)
  }
  return result
}
