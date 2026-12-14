@echo off
rem npm 으로 설치한 claude.cmd 처럼 셸을 거쳐야 실행되는 형태를 흉내 낸다
node "%~dp0fakeClaude.cjs" %*
