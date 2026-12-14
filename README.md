# KIRI IDE

여러 업체의 소스와 DB를 관리하는 SI 개발자를 위한 윈도우용 IDE입니다.
업체를 클릭 한 번으로 바꾸면 소스 브랜치와 로컬 DB가 그 업체 것으로 함께 전환됩니다.

## 주요 기능

- **업체 전환**: 하던 작업을 보관하고, 프론트엔드·백엔드 브랜치를 바꾸고, 로컬 MySQL을 그 업체의 덤프로 교체합니다. 실패하면 되돌립니다.
- **업체별 데이터 폴더**: DB 덤프, 작업 중인 DB, 빌드 결과, 메모가 업체마다 한 폴더에 모입니다.
- **모두 빌드**: 프론트엔드와 백엔드를 빌드해 납품 폴더 하나와 zip으로 만들고, 원하면 현재 DB를 테이블별 `.sql`로 함께 내보냅니다.
- **터미널**: PowerShell 탭과 Claude Code 탭(링크 열기, Shift+Enter 줄바꿈).
- **Git 탭**: 변경 확인, 커밋, 변경 취소.
- **업체 노트**: 업체별 메모와 작업 기록(옵시디언 폴더와 연결 가능).

## 설치

[Releases](https://github.com/dongmyoungLee/KIRE_IDE/releases)에서 `KIRI-IDE-Setup-x.y.z.exe`를 받아 실행합니다.
코드 서명이 없어 처음 실행할 때 Windows SmartScreen 경고가 나올 수 있습니다.

필요한 것:

- Windows 10/11 (64비트)
- Git
- MySQL 서버와 클라이언트 도구(`mysql`, `mysqldump`) — DB 전환·내보내기를 쓸 때
- Claude Code — Claude 탭을 쓸 때

## 개발

```bash
npm install
npm run dev        # 개발 실행
npm run typecheck  # 타입 검사
npm test           # 테스트
npm run dist       # 설치 파일 만들기 (dist/)
```

Electron, Vue 3, TypeScript, Pinia, xterm.js, node-pty를 사용합니다.

## 라이선스

[MIT](LICENSE)
