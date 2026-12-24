import { clipboard } from 'electron'
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PastedImage } from '@shared/ipc'

/** 붙여 넣은 이미지 파일을 이만큼 지나면 지운다 */
const KEEP_MS = 24 * 60 * 60 * 1000

function stamp(d: Date): string {
  const p = (n: number, w = 2): string => String(n).padStart(w, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`
}

/** 하루 지난 붙여넣기 이미지를 치운다. 던지지 않는다. */
async function sweep(dir: string, now: number): Promise<void> {
  try {
    for (const name of await readdir(dir)) {
      if (!/^paste-.*\.(png|jpg|gif|webp|bmp)$/i.test(name)) continue
      const file = join(dir, name)
      try {
        if (now - (await stat(file)).mtimeMs > KEEP_MS) await rm(file, { force: true })
      } catch (e: unknown) {
        console.error(`지난 붙여넣기 이미지를 지우지 못했습니다: ${file}`, e)
      }
    }
  } catch (e: unknown) {
    console.error(`붙여넣기 이미지 폴더를 읽지 못했습니다: ${dir}`, e)
  }
}

/**
 * 클립보드의 이미지를 dir 에 저장하고 경로와 미리보기용 data URL 을 돌려준다. 이미지가 없으면 null.
 * 터미널(Claude Code)에 이미지를 붙여 넣을 때 쓴다: 터미널에는 글만 들어가므로 파일 경로를 대신 넣고, Claude Code 가 그 경로를 이미지로 읽는다.
 */
export async function saveClipboardImage(dir: string, now: Date = new Date()): Promise<PastedImage | null> {
  // PNG 를 먼저, 없으면 다른 이미지 형식
  const items = await clipboard.read()
  const found = items.flatMap((item) => item.types.filter((t) => t.startsWith('image/')).map((type) => ({ item, type })))
  const pick = found.find((f) => f.type === 'image/png') ?? found[0]
  if (!pick) return null
  const blob = await pick.item.getType(pick.type)
  if (!(blob instanceof Blob)) return null
  await mkdir(dir, { recursive: true })
  await sweep(dir, now.getTime())
  const file = join(dir, `paste-${stamp(now)}.${extensionOf(pick.type)}`)
  const bytes = Buffer.from(await blob.arrayBuffer())
  await writeFile(file, bytes)
  return { path: file, dataUrl: `data:${pick.type};base64,${bytes.toString('base64')}` }
}

/** image/png → png, image/jpeg → jpg … 모르는 형식은 png */
function extensionOf(type: string): string {
  const sub = type.slice('image/'.length).toLowerCase()
  if (sub === 'jpeg') return 'jpg'
  return /^(png|jpg|gif|webp|bmp)$/.test(sub) ? sub : 'png'
}
