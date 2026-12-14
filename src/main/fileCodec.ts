import { applyEol, detectEol, type FileEncoding, type FileEol } from '@shared/files'

export type Decoded =
  | { kind: 'text'; text: string; eol: FileEol; mixedEol: boolean; encoding: FileEncoding }
  | { kind: 'binary' }

const BOM = [0xef, 0xbb, 0xbf]
/** 바이너리인지 볼 앞부분의 크기 */
const SNIFF_BYTES = 8192

function hasBom(buf: Uint8Array): boolean {
  return buf.length >= 3 && buf[0] === BOM[0] && buf[1] === BOM[1] && buf[2] === BOM[2]
}

function tryDecode(buf: Uint8Array, label: string): string | null {
  try {
    return new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(buf)
  } catch {
    return null
  }
}

/**
 * 파일 내용을 글로 읽는다. UTF-8(BOM 유무 기억)을 먼저 보고, 아니면 EUC-KR(CP949)로 읽어 본다.
 * 앞부분에 NUL 이 있거나 어느 쪽으로도 읽히지 않으면 바이너리로 본다(UTF-16 도 여기에 든다).
 */
export function decodeFile(buf: Uint8Array): Decoded {
  const head = buf.subarray(0, SNIFF_BYTES)
  if (head.includes(0)) return { kind: 'binary' }
  const bom = hasBom(buf)
  const utf8 = tryDecode(bom ? buf.subarray(3) : buf, 'utf-8')
  if (utf8 !== null) {
    const { eol, mixed } = detectEol(utf8)
    return { kind: 'text', text: utf8, eol, mixedEol: mixed, encoding: bom ? 'utf8bom' : 'utf8' }
  }
  const euckr = tryDecode(buf, 'euc-kr')
  if (euckr !== null) {
    const { eol, mixed } = detectEol(euckr)
    return { kind: 'text', text: euckr, eol, mixedEol: mixed, encoding: 'euckr' }
  }
  return { kind: 'binary' }
}

/** 저장할 바이트: 원래의 줄바꿈과 BOM 유무를 되살린 UTF-8 */
export function encodeFile(text: string, eol: FileEol, bom: boolean): Buffer {
  const body = Buffer.from(applyEol(text, eol), 'utf8')
  return bom ? Buffer.concat([Buffer.from(BOM), body]) : body
}
