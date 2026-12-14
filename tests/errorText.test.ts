import { describe, it, expect } from 'vitest'
import { errorText } from '../src/shared/errorText'

describe('errorText', () => {
  it('Electron IPC 접두사를 떼어 낸다', () => {
    const e = new Error("Error invoking remote method 'note:write': Error: 다른 곳에서 파일이 수정되었습니다. 다시 불러온 뒤 저장해 주세요.")
    expect(errorText(e)).toBe('다른 곳에서 파일이 수정되었습니다. 다시 불러온 뒤 저장해 주세요.')
  })
  it('TypeError 등 다른 오류 이름 접두사도 뗀다', () => {
    expect(errorText(new Error("Error invoking remote method 'a:b': TypeError: 이상함"))).toBe('이상함')
  })
  it('접두사가 없으면 그대로', () => {
    expect(errorText(new Error('업체 폴더를 찾지 못했습니다.'))).toBe('업체 폴더를 찾지 못했습니다.')
    expect(errorText('문자열 오류')).toBe('문자열 오류')
  })
  it('메시지가 없으면 기본 문구', () => {
    expect(errorText(undefined)).toBe('알 수 없는 오류가 발생했습니다.')
    expect(errorText(new Error(''))).toBe('알 수 없는 오류가 발생했습니다.')
  })
})
