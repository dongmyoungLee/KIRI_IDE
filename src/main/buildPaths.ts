import { existsSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ServiceConfig } from '@shared/client'
import { clientSubdir } from './clientData'

export interface BuildDir {
  /** 열 폴더. 열 것이 없으면 '' */
  dir: string
  /** 프로필에 적은 결과 폴더가 없을 때 그 경로. 그 외 '' */
  missing: string
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

const two = (n: number): string => String(n).padStart(2, '0')

/** 납품 폴더 이름에 쓰는 시각: 20261204-153012 */
export function deliveryStamp(at: Date): string {
  return `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`
}

/** 한 번의 빌드 실행이 결과를 모아 두는 납품 폴더 {dataDir}\{업체}\builds\{시각}. 데이터 폴더가 미설정이면 '' */
export function deliveryDir(dataDir: string, client: string, at: Date): string {
  const builds = clientSubdir(dataDir, client, 'builds')
  return builds === '' ? '' : join(builds, deliveryStamp(at))
}

/** 같은 초에 만든 폴더가 이미 있으면 뒤에 -2, -3 … 을 붙인다 */
export function freeDeliveryDir(dir: string, exists: (path: string) => boolean = existsSync): string {
  if (!exists(dir)) return dir
  for (let n = 2; ; n++) if (!exists(`${dir}-${n}`)) return `${dir}-${n}`
}

/**
 * 빌드 결과 폴더를 정한다. buildPath 는 저장소 폴더 기준 상대 경로(절대 경로면 그대로).
 * 비워 뒀으면 저장소 폴더의 dist 가 있을 때만 그것을 쓴다.
 */
export function resolveBuildDir(config: ServiceConfig): BuildDir {
  const wanted = (config.buildPath ?? '').trim()
  if (wanted === '') {
    const dist = resolve(config.path, 'dist')
    return { dir: isDirectory(dist) ? dist : '', missing: '' }
  }
  const dir = resolve(config.path, wanted)
  return isDirectory(dir) ? { dir, missing: '' } : { dir: '', missing: dir }
}
