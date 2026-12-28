import { existsSync, readFileSync, writeFileSync, renameSync, copyFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DEFAULT_SETTINGS, deepMerge, dropRetiredSettings, normalizeSettings, type DeepPartial, type Settings } from '@shared/settings'

export class SettingsStore {
  private cache: Settings | null = null
  constructor(private readonly file: string) {}

  load(): Settings {
    if (this.cache) return this.cache
    let loaded: Settings = DEFAULT_SETTINGS
    if (existsSync(this.file)) {
      try {
        const parsed = dropRetiredSettings(JSON.parse(readFileSync(this.file, 'utf8'))) as DeepPartial<Settings>
        loaded = normalizeSettings(deepMerge(DEFAULT_SETTINGS, parsed))
      } catch (e: unknown) {
        console.error('settings.json 을 읽지 못해 기본값으로 시작합니다', e)
        try { copyFileSync(this.file, this.file + '.bak') } catch (be: unknown) { console.error(be) }
      }
    }
    this.cache = loaded
    return loaded
  }

  update(patch: DeepPartial<Settings>): Settings {
    const next = normalizeSettings(deepMerge(this.load(), patch))
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const tmp = this.file + '.tmp'
      writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
      renameSync(tmp, this.file)
    } catch (e: unknown) {
      console.error('settings.json 을 저장하지 못했습니다', e)
      throw e
    }
    this.cache = next
    return next
  }
}
