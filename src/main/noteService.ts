import { existsSync, readFileSync, statSync, watch } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { NoteContent } from '@shared/client'
import { detectDoneMarker, setCheckboxLine } from '@shared/noteParse'
import { writeFileAtomic } from './fsUtil'

const BAD_PATH = '잘못된 파일 경로입니다.'
const DEBOUNCE_MS = 200

export class NoteService {
  constructor(private readonly getClientsDir: () => string) {}

  read(client: string, file: string): NoteContent {
    const path = this.resolvePath(client, file)
    const text = readFileSync(path, 'utf8')
    return { client, file, text, mtimeMs: statSync(path).mtimeMs }
  }

  write(client: string, file: string, text: string, expectedMtimeMs: number | null): NoteContent {
    const path = this.resolvePath(client, file)
    if (typeof expectedMtimeMs === 'number' && existsSync(path) && statSync(path).mtimeMs !== expectedMtimeMs) {
      throw new Error('다른 곳에서 파일이 수정되었습니다. 다시 불러온 뒤 저장해 주세요.')
    }
    writeFileAtomic(path, text)
    return { client, file, text, mtimeMs: statSync(path).mtimeMs }
  }

  toggleCheckbox(client: string, file: string, line: number, expectedLine: string, checked: boolean): NoteContent {
    const path = this.resolvePath(client, file)
    const stale = '파일 내용이 바뀌어 체크하지 못했습니다. 화면을 새로 고칩니다.'
    // 줄 내용(짝수 칸)과 줄바꿈(홀수 칸)을 따로 보관해 줄바꿈 종류를 그대로 되살린다
    const original = readFileSync(path, 'utf8')
    const parts = original.split(/(\r?\n)/)
    const index = line * 2
    if (!Number.isInteger(line) || line < 0 || index >= parts.length || parts[index] !== expectedLine) throw new Error(stale)
    const updated = setCheckboxLine(expectedLine, checked, detectDoneMarker(original))
    if (updated === null) throw new Error(stale)
    parts[index] = updated
    return this.write(client, file, parts.join(''), null)
  }

  watch(onChange: () => void): () => void {
    const dir = this.getClientsDir()
    if (dir === '' || !existsSync(dir)) return () => undefined
    let timer: ReturnType<typeof setTimeout> | null = null
    const fire = (): void => {
      timer = null
      try {
        onChange()
      } catch (e: unknown) {
        console.error('폴더 변경 처리 중 오류', e)
      }
    }
    try {
      const watcher = watch(dir, { recursive: true }, (_event, filename) => {
        const name = filename === null || filename === undefined ? '' : String(filename)
        // 옵시디언 설정 폴더(.obsidian)와 우리가 쓰는 임시 파일은 알리지 않는다
        if (name.startsWith('.') || name.endsWith('.tmp')) return
        if (timer) clearTimeout(timer)
        timer = setTimeout(fire, DEBOUNCE_MS)
      })
      watcher.on('error', (e: Error) => console.error('폴더 감시 오류', e))
      return () => {
        if (timer) clearTimeout(timer)
        timer = null
        try {
          watcher.close()
        } catch (e: unknown) {
          console.error('폴더 감시를 해제하지 못했습니다', e)
        }
      }
    } catch (e: unknown) {
      console.error('폴더 감시를 시작하지 못했습니다', e)
      return () => undefined
    }
  }

  private resolvePath(client: string, file: string): string {
    const root = this.getClientsDir()
    if (root === '') throw new Error('옵시디언 업체 폴더가 설정되지 않았습니다. 설정에서 폴더를 지정해 주세요.')
    const unsafe = (s: string): boolean => s === '' || /[\\/]/.test(s) || s.includes('..')
    if (unsafe(client) || unsafe(file) || !file.endsWith('.md')) throw new Error(BAD_PATH)
    const full = resolve(join(root, client, file))
    const rel = relative(resolve(root), full)
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new Error(BAD_PATH)
    return full
  }
}
