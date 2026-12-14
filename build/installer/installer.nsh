; KIRI IDE 설치 프로그램에 덧붙이는 NSIS 스크립트(electron-builder.yml 의 nsis.include)
; 문구는 한국어가 기본이고, 한국어가 아닌 Windows 에서는 영어로 나온다.

; 항상 현재 사용자에게만 설치한다(관리자 권한을 묻지 않고, "모든 사용자/나만" 고르는 페이지를 건너뛴다)
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; 제거할 때 설치 프로그램이 남겨 둔 자기 사본(%LOCALAPPDATA%\kiri-ide-updater\installer.exe)도 지운다.
; 자동 업데이트를 쓰지 않으므로 필요 없는 파일이다. 사용자 설정·데이터 폴더는 건드리지 않는다. 업데이트(덮어 설치) 중에는 그대로 둔다.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
    RMDir "$LOCALAPPDATA\kiri-ide-updater"
  ${endIf}
!macroend

; 설치 폴더를 지울 때 그 안의 data 폴더(데이터 폴더를 설치 폴더 안에 둔 사람의 업체별 자료)는 남긴다.
; 제거할 때도, 새 버전을 덮어 설치할 때도(먼저 예전 제거 프로그램이 돈다) data 는 건드리지 않는다.
!macro customRemoveFiles
  SetOutPath $TEMP
  FindFirst $R1 $R2 "$INSTDIR\*.*"
  kiriRemoveLoop:
    StrCmp $R2 "" kiriRemoveDone
    StrCmp $R2 "." kiriRemoveNext
    StrCmp $R2 ".." kiriRemoveNext
    StrCmp $R2 "data" kiriRemoveNext
    ${if} ${FileExists} "$INSTDIR\$R2\*.*"
      RMDir /r "$INSTDIR\$R2"
    ${else}
      Delete "$INSTDIR\$R2"
    ${endIf}
  kiriRemoveNext:
    FindNext $R1 $R2
    Goto kiriRemoveLoop
  kiriRemoveDone:
  FindClose $R1
  ; 비었을 때만 지워진다(data 가 있으면 설치 폴더는 남는다)
  RMDir "$INSTDIR"
!macroend

!ifndef BUILD_UNINSTALLER
  ; 환영 페이지(electron-builder 의 기본 설치 화면에는 없다)
  !macro customWelcomePage
    !define MUI_WELCOMEPAGE_TITLE "$(kiriWelcomeTitle)"
    !define MUI_WELCOMEPAGE_TEXT "$(kiriWelcomeText)"
    !insertmacro MUI_PAGE_WELCOME
  !macroend

  ; 완료 페이지
  !define MUI_FINISHPAGE_TITLE "$(kiriFinishTitle)"
  !define MUI_FINISHPAGE_TEXT "$(kiriFinishText)"
  !define MUI_FINISHPAGE_RUN_TEXT "$(kiriRunText)"
!endif

; 언어를 불러온 뒤에 문구를 정한다
!macro customHeader
  !ifndef BUILD_UNINSTALLER
    LangString kiriWelcomeTitle 1042 "KIRI IDE 설치"
    LangString kiriWelcomeText 1042 "업체별 개발 환경을 한곳에서 전환합니다.$\r$\n$\r$\n다음을 눌러 설치를 시작하세요."
    LangString kiriFinishTitle 1042 "설치를 마쳤습니다"
    LangString kiriFinishText 1042 "KIRI IDE 를 시작할 수 있습니다.$\r$\n업체별 자료는 문서\KIRI IDE 에 모입니다."
    LangString kiriRunText 1042 "KIRI IDE 실행"

    LangString kiriWelcomeTitle 1033 "Install KIRI IDE"
    LangString kiriWelcomeText 1033 "Switch per-client development environments in one place.$\r$\n$\r$\nClick Next to start."
    LangString kiriFinishTitle 1033 "Installation complete"
    LangString kiriFinishText 1033 "KIRI IDE is ready.$\r$\nClient data is kept in Documents\KIRI IDE."
    LangString kiriRunText 1033 "Run KIRI IDE"
  !endif
!macroend
