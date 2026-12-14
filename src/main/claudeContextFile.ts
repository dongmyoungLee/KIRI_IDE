import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ClientProfile, ServiceConfig } from '@shared/client'
import { claudeContextText, type ContextNotes, type ContextRepo } from '@shared/claudeContext'
import { clientFolderName } from '@shared/clientName'
import { CLAUDE_CONTEXT_FILE, clientSubdir } from './clientData'

export interface ClaudeContextDeps {
  /** 앱 설정 폴더. 데이터 폴더가 미설정이면 글 파일을 그 아래 claude-context 폴더에 둔다 */
  userData: string
  /** 설정의 데이터 폴더. 있으면 글 파일을 업체 폴더 안 claude 폴더에 둔다. 주지 않으면 미설정으로 본다 */
  dataDir?: () => string
  /** 그 업체의 프로필. 업체가 없거나 등록되지 않았으면 null */
  profileOf(client: string): ClientProfile | null
  /** 저장소의 실제 현재 브랜치(분리된 HEAD 면 '', 읽지 못하면 null) */
  currentBranch(repoPath: string): Promise<string | null>
  /** 그 업체의 DB 덤프 폴더. 정할 수 없으면 '' */
  dumpDir(client: string, profile: ClientProfile): string
  /** 그 업체의 옵시디언 노트 폴더와 노트 목록. 연결된 노트가 없으면 null. 주지 않으면 노트를 연결하지 않는다 */
  notesOf?(client: string): ContextNotes | null
}

/**
 * 누가 읽을 글인지. tab: Claude 탭(세션을 시작하면 먼저 환경을 알리라는 지시가 들어간다) / todo: 화면 없는 할 일 실행(그 지시가 없다).
 * 내용이 달라 파일도 따로 둔다(탭이 읽기 전에 할 일이 덮어쓰지 않게).
 */
export type ClaudeContextFor = 'tab' | 'todo'

/** 업체 이름을 받아 그 업체의 작업 환경 글 파일을 쓰고 경로를 돌려준다. 쓰지 못했으면 ''(옵션 없이 띄운다) */
export interface ClaudeContextWriter {
  (client: string, target?: ClaudeContextFor): Promise<string>
  /** 그 업체의 옵시디언 노트 폴더(--add-dir 로 함께 붙인다). 연결된 노트가 없는 업체면 '' */
  notesDir(client: string): string
}

/** 데이터 폴더가 미설정일 때 글 파일을 두는 폴더 {userData}\claude-context (예전부터 쓰던 곳) */
export function contextDir(userData: string): string {
  return join(userData, 'claude-context')
}

/**
 * 그 업체의 글 파일 경로. 데이터 폴더가 있으면 업체 폴더 안 {dataDir}\{업체}\claude\context.md(할 일용은 todo-context.md),
 * 없으면 {userData}\claude-context\{업체}.md(할 일용은 {업체}.todo.md).
 */
export function contextFilePath(userData: string, client: string, target: ClaudeContextFor = 'tab', dataDir = ''): string {
  const dir = clientSubdir(dataDir, client, 'claude')
  if (dir !== '') return join(dir, CLAUDE_CONTEXT_FILE[target])
  return join(contextDir(userData), `${clientFolderName(client)}${target === 'todo' ? '.todo' : ''}.md`)
}

/**
 * Claude 를 띄울 때마다(새 탭, 다시 시작, 계정 전환으로 이어 열기, 할 일 실행) 부른다: 프로필과 실제 브랜치를 다시 읽어 글 파일을 새로 쓴다.
 * 실제 브랜치를 읽지 못하면 그 줄만 생략하고, 파일을 쓰지 못하면 '' 을 돌려줘 옵션 없이 띄우게 한다(Claude 실행을 막지 않는다).
 */
export function createClaudeContextWriter(deps: ClaudeContextDeps): ClaudeContextWriter {
  const repoOf = async (config: ServiceConfig | null): Promise<ContextRepo | null> => {
    const path = config?.path.trim() ?? ''
    if (!config || path === '') return null
    let current: string | null = null
    try {
      current = await deps.currentBranch(path)
    } catch (e: unknown) {
      console.error(`현재 브랜치를 읽지 못해 업체 정보에서 생략합니다: ${path}`, e)
    }
    return { path, branch: config.branch.trim(), current }
  }

  const notesOf = (client: string): ContextNotes | null => {
    try {
      return deps.notesOf?.(client) ?? null
    } catch (e: unknown) {
      console.error(`업체 노트 폴더를 확인하지 못해 노트 없이 띄웁니다(${client})`, e)
      return null
    }
  }

  const write = async (client: string, target: ClaudeContextFor = 'tab'): Promise<string> => {
    try {
      const profile = deps.profileOf(client)
      if (!profile) return ''
      const [backend, frontend] = await Promise.all([repoOf(profile.backend), repoOf(profile.frontend)])
      const text = claudeContextText({ client, backend, frontend, dbDumpDir: deps.dumpDir(client, profile), announce: target === 'tab', notes: notesOf(client) })
      const file = contextFilePath(deps.userData, client, target, deps.dataDir?.() ?? '')
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, text, 'utf8')
      return file
    } catch (e: unknown) {
      console.error(`업체 정보 파일을 쓰지 못해 옵션 없이 띄웁니다(${client})`, e)
      return ''
    }
  }
  // 등록되지 않은 업체는 글을 쓰지 않으므로 노트 폴더도 붙이지 않는다(글 없이 폴더만 붙지 않게)
  return Object.assign(write, { notesDir: (client: string): string => (deps.profileOf(client) ? notesOf(client)?.dir ?? '' : '') })
}
