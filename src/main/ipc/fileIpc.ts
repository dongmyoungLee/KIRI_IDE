import { shell } from 'electron'
import { statSync } from 'node:fs'
import { IPC } from '@shared/ipc'
import {
  FILE_ROOT_IDS,
  type FileContent, type FileEntry, type FileHit, type FileRootId, type FileRootInfo, type FileSaveRequest, type FileSaveResult, type FileStat
} from '@shared/files'
import type { ProfileStore } from '../profileStore'
import { FileSearch, listDir, listEnvFiles, readFile, saveFile, statFile } from '../fileService'
import { resolveInRoot } from '../filePaths'
import { handle } from './handle'
import { assertNotSwitching, type SwitchGate } from './switchIpc'

/** 한 번에 상태를 물을 수 있는 파일 수 */
const STAT_MAX = 200

function assertRoot(id: unknown): asserts id is FileRootId {
  if (id !== 'frontend' && id !== 'backend') throw new Error('알 수 없는 폴더입니다.')
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** 같은 폴더인지(대소문자, 슬래시 방향, 끝의 구분자는 무시) */
function samePath(a: string, b: string): boolean {
  const norm = (p: string): string => p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
  return norm(a) === norm(b)
}

/**
 * 파일 탭을 화면과 잇는다. 화면은 업체 이름, 프론트/백 구분, 루트 기준 상대 경로만 보낸다.
 * 루트 폴더는 항상 프로필에서 다시 읽고, 경로는 링크를 풀어낸 뒤 루트 안인지 확인한다(resolveInRoot).
 */
export function registerFileIpc(profiles: ProfileStore, gate: SwitchGate): void {
  const search = new FileSearch()

  /** 그 업체의 루트 폴더. 등록되지 않았으면 '' */
  const rootPath = (client: string, root: FileRootId): string => {
    assertRoot(root)
    const found = profiles.list().find((c) => c.name === String(client))
    if (!found || found.status !== 'registered' || !found.profile) return ''
    return found.profile[root]?.path.trim() ?? ''
  }
  const mustRoot = (client: string, root: FileRootId): string => {
    const path = rootPath(client, root)
    if (path === '') throw new Error('이 업체에는 그 폴더가 등록되지 않았습니다.')
    return path
  }

  async function roots(client: string): Promise<FileRootInfo[]> {
    const out: FileRootInfo[] = []
    for (const id of FILE_ROOT_IDS) {
      const path = rootPath(client, id)
      const info: FileRootInfo = { id, path, state: 'ok', services: [id], env: [] }
      const twin = out.find((r) => r.state === 'ok' && path !== '' && samePath(r.path, path))
      if (path === '') info.state = 'unregistered'
      else if (twin) {
        info.state = 'same'
        twin.services.push(id)
      } else if (!isDirectory(path)) info.state = 'noFolder'
      else info.env = await listEnvFiles(path)
      out.push(info)
    }
    return out
  }

  handle(IPC.fileRoots, (client: string): Promise<FileRootInfo[]> => roots(String(client)))
  handle(IPC.fileList, (client: string, root: FileRootId, dir: string): Promise<FileEntry[]> => listDir(mustRoot(client, root), dir))
  handle(IPC.fileSearch, async (client: string, query: string): Promise<FileHit[]> => {
    const usable = (await roots(String(client))).filter((r) => r.state === 'ok').map((r) => ({ id: r.id, path: r.path }))
    return search.search(usable, String(query))
  })
  handle(IPC.fileRead, (client: string, root: FileRootId, path: string): Promise<FileContent> => readFile(mustRoot(client, root), path))
  handle(IPC.fileSave, (client: string, root: FileRootId, path: string, req: FileSaveRequest): Promise<FileSaveResult> => {
    // 전환 중에는 브랜치가 바뀌고 있어 저장한 내용이 보관되거나 덮일 수 있다
    assertNotSwitching(gate)
    search.clear()
    return saveFile(mustRoot(client, root), path, req)
  })
  handle(IPC.fileStat, (client: string, root: FileRootId, paths: string[]): Promise<FileStat[]> => {
    if (!Array.isArray(paths) || paths.length > STAT_MAX) throw new Error('잘못된 요청입니다.')
    const base = mustRoot(client, root)
    return Promise.all(paths.map((p) => statFile(base, p)))
  })
  handle(IPC.fileReveal, (client: string, root: FileRootId, path: string): void => {
    shell.showItemInFolder(resolveInRoot(mustRoot(client, root), path))
  })
}
