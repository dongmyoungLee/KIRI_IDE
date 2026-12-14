export interface ServiceConfig {
  path: string
  branch: string
  command: string
  cwd: string
  url: string
  /** 빌드 명령어(선택). 없거나 비었으면 빌드하지 않는다 */
  buildCommand?: string
  /** 빌드 결과 폴더(선택). 저장소 폴더 기준 상대 경로 또는 절대 경로. 비었으면 저장소의 dist */
  buildPath?: string
}
import type { DumpImportProgress, DumpSourceState } from './dumpImport'

/**
 * DB 덤프를 가져올 원본 폴더. path 는 테이블당 1파일 .sql 이 들어 있는 폴더(USB 등 뽑힐 수 있는 곳도 된다).
 * 앱은 이 폴더를 직접 쓰지 않고 로컬 {dataDir}\{업체}\db 로 복사해서 쓴다.
 */
export interface DbConfig { path: string }
export interface ClientProfile {
  frontend: ServiceConfig | null
  backend: ServiceConfig | null
  favorite: boolean
  /** 없으면 로컬 덤프 폴더 {dataDir}\{업체}\db 에 직접 넣어 둔 덤프만 쓴다 */
  db?: DbConfig
}
/** 실제로 쓸(로컬) 덤프 폴더와 그 안의 상태, 원본 폴더의 상태 */
export interface DumpFolderInfo {
  /** 로컬 덤프 폴더. 원본이 그 폴더와 겹치면 원본. 정할 수 없으면(데이터 폴더 미설정) '' */
  path: string
  /** 프로필에 원본 폴더를 지정했으면 true */
  custom: boolean
  exists: boolean
  sqlCount: number
  /** 원본 폴더. 지정하지 않았으면 '' */
  source: string
  sourceState: DumpSourceState
  /** 원본 폴더 바로 아래의 .sql 수. 원본을 읽지 않았거나 읽을 수 없으면 0 */
  sourceCount: number
  /** 마지막으로 가져온 시각. 가져온 기록이 없으면 0 */
  importedAt: number
  /** 원본을 지정했는데 그 원본에서 가져온 기록이 없다(가져와야 한다) */
  needsImport: boolean
  /** 진행 중이거나 마지막으로 끝난 가져오기. 없으면 null */
  importing: DumpImportProgress | null
}
export type ClientStatus = 'registered' | 'unregistered' | 'invalid'
export interface ClientSummary {
  name: string            // 폴더 이름
  status: ClientStatus
  profile: ClientProfile | null   // registered 일 때만
  error: string           // invalid 일 때 사용자에게 보일 문구, 그 외 ''
  notes: string[]         // 폴더 안 .md 파일 이름, 정렬됨
  lastViewed: number      // 마지막으로 선택한 시각(ms), 없으면 0
}
export interface NoteContent { client: string; file: string; text: string; mtimeMs: number }
