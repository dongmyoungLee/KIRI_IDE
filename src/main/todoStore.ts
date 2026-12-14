import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { isTodoId, readTodoItem, type TodoItem } from '@shared/todo'
import { writeFileAtomic } from './fsUtil'

export const TODO_FILE = 'todos.json'
export const TODO_LOG_DIR = 'todo-logs'
/** 화면에 다시 보여 줄 때 로그 파일에서 읽는 최대 크기(끝에서부터) */
export const LOG_READ_BYTES = 2 * 1024 * 1024

/**
 * 할 일 목록의 저장소. {폴더}\todos.json 에 원자적으로 저장하고, 출력 로그는 {폴더}\todo-logs\{id}.log 에 둔다.
 * 폴더는 설정의 데이터 폴더이며, 설정이 바뀌면 다음 읽기·쓰기부터 새 폴더를 쓴다.
 */
export class TodoFileStore {
  constructor(private readonly dir: () => string) {}

  file(): string {
    return join(this.dir(), TODO_FILE)
  }

  logDir(): string {
    return join(this.dir(), TODO_LOG_DIR)
  }

  logPath(id: string): string {
    if (!isTodoId(id)) throw new Error('잘못된 할 일 번호입니다.')
    return join(this.logDir(), `${id}.log`)
  }

  /** 저장된 목록. 파일이 없으면 null, 깨졌으면 원본을 .bak 으로 남기고 빈 목록 */
  load(): TodoItem[] | null {
    const file = this.file()
    if (!existsSync(file)) return null
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
      const list: unknown = Array.isArray(parsed) ? parsed : (parsed as { items?: unknown } | null)?.items
      if (!Array.isArray(list)) throw new Error('목록이 아닙니다.')
      const seen = new Set<string>()
      const out: TodoItem[] = []
      for (const raw of list) {
        const item = readTodoItem(raw)
        if (!item || seen.has(item.id)) continue
        seen.add(item.id)
        out.push(item)
      }
      return out
    } catch (e: unknown) {
      console.error('todos.json 을 읽지 못해 빈 목록으로 시작합니다', e)
      try {
        writeFileAtomic(`${file}.bak`, readFileSync(file, 'utf8'))
      } catch (be: unknown) {
        console.error(be)
      }
      return []
    }
  }

  save(items: readonly TodoItem[]): void {
    try {
      mkdirSync(this.dir(), { recursive: true })
      writeFileAtomic(this.file(), JSON.stringify({ version: 1, items }, null, 2))
    } catch (e: unknown) {
      console.error('todos.json 을 저장하지 못했습니다', e)
      throw new Error('할 일 목록을 저장하지 못했습니다. 데이터 폴더를 확인해 주세요.')
    }
  }

  /** 로그 파일의 내용(너무 크면 끝부분만). 없으면 '' */
  readLog(id: string, maxBytes = LOG_READ_BYTES): string {
    const path = this.logPath(id)
    let fd: number | null = null
    try {
      const size = statSync(path).size
      const length = Math.min(size, maxBytes)
      const buf = Buffer.alloc(length)
      fd = openSync(path, 'r')
      readSync(fd, buf, 0, length, size - length)
      const text = buf.toString('utf8')
      // 중간부터 읽었으면 잘린 첫 줄은 버린다
      return size > length ? text.slice(text.indexOf('\n') + 1) : text
    } catch (e: unknown) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`할 일 로그를 읽지 못했습니다: ${path}`, e)
      return ''
    } finally {
      if (fd !== null) {
        try {
          closeSync(fd)
        } catch (e: unknown) {
          console.error(e)
        }
      }
    }
  }

  /** 목록에 없는 항목의 로그 파일을 지운다(앱을 시작할 때 한 번) */
  pruneLogs(keep: readonly string[]): number {
    const ids = new Set(keep)
    let removed = 0
    try {
      for (const name of readdirSync(this.logDir())) {
        // 이 앱이 만든 로그(t-….log)만 지운다
        if (!name.startsWith('t-') || !name.endsWith('.log') || ids.has(name.slice(0, -4)) || !isTodoId(name.slice(0, -4))) continue
        try {
          unlinkSync(join(this.logDir(), name))
          removed++
        } catch (e: unknown) {
          console.error(`할 일 로그를 지우지 못했습니다: ${name}`, e)
        }
      }
    } catch (e: unknown) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error('할 일 로그 폴더를 읽지 못했습니다', e)
    }
    return removed
  }
}
