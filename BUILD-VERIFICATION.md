# 공개 소스와 설치본 비교

## 2026-12-15 r2 패키지 수정

- Mac 두 종류는 기존 9.6.7 r1 앱의 복사본에서 [리소스 수정 스크립트](releases/prepare_mac_r2.py)를 실행했습니다. Intel의 오류 보고 스크립트 5개와 HTML 참조 5개를 제거했습니다. 두 아키텍처에 Node.js 라이선스를 추가하고 고지를 갱신했습니다.
- 두 DMG 모두 Apple 공증, 티켓 검증과 Gatekeeper 검사를 통과했습니다. 각 DMG를 읽기 전용으로 열어 앱 서명과 CPU 아키텍처, HWP 고지, Node.js 라이선스를 확인했습니다. 각 앱의 JS와 HTML 파일 1,421개에서 기존 오류 보고 파일명과 참조가 발견되지 않았습니다.
- [Mac 배포 절차](releases/package_mac_r2.sh)는 자체 서명 인증서와 공증용 키체인 프로필을 사용하는 예시입니다. 원본 r1 앱이 필요합니다. 일반 개발 빌드는 README의 절차를 따릅니다.
- Windows는 아래에 기록한 218093e 빌드의 설치 파일을 r2로 이름을 바꿔 배포합니다. 설치 파일의 내용은 동일합니다. 패키징 폴더에서 quetta-sentry.js 파일과 HTML 및 JS 참조는 발견되지 않았습니다.
- 기존 엔진 산출물을 재사용했습니다. 이번 수정은 전체 엔진을 원본 소스에서 재빌드한 결과를 검증한 것이 아닙니다.

## Apple Silicon 개발 빌드 검증

2026-12-15에 별도 작업 폴더에서 고정한 원본 11개와 Mac 패치를 사용해 변환기, 편집기 엔진과 앱을 빌드했습니다. 기존 앱과 이전 빌드의 엔진 산출물은 복사하지 않았습니다. 외부 도구와 사전 빌드된 종속 항목은 build_tools의 절차를 따랐습니다.

- Qt 5.15.19와 CMake 3.31.6을 사용했습니다. CMake 4.4.0에서는 x265 구성이 실패했습니다.
- Apple Clang에서 Boost.Numeric 열거형 오류가 발생했습니다. fix_mac_boost.py로 헤더 3개를 수정했습니다. web-apps/build/node_modules/.bin을 PATH에 추가해 grunt를 실행했습니다.
- x2t와 HWPFile.framework 생성, Xcode 빌드, 이전 앱을 지정하지 않은 stage_mac.sh arm64 실행과 codesign --verify --deep --strict 검사를 확인했습니다.

이 개발 빌드는 배포한 r2 DMG와 별도로 만들었습니다. 서명된 배포본과의 바이너리 일치나 앱의 모든 기능을 검증한 것은 아닙니다. Intel과 Windows는 전체 엔진 재빌드를 검증하지 않았습니다.

## r1 검증 기록

2026-12-15 기준 [설치 파일 목록](INSTALLER-SHA256.txt)의 r1을 확인했습니다. 원본 저장소 11개의 버전은 [upstream.json](upstream.json)에 고정했습니다. 새 작업 폴더에서 Mac과 Windows 패치를 각각 적용했습니다.

## macOS 9.6.7 r1

기존 배포본은 이전 앱 번들에 변경 사항을 반영해 만들었습니다. 공개 소스로 Apple Silicon과 Intel의 Xcode 앱을 각각 컴파일하고, 이전 앱을 복사하지 않고 개발용 앱을 구성했습니다. 두 앱 모두 로컬 서명 검사를 통과했습니다. 변환기와 편집기 엔진 등은 기존 중간 산출물을 사용했습니다. 이후 Apple Silicon에서 별도로 진행한 빌드는 위의 개발 빌드 검증 절에 기록했습니다.

두 배포본에는 선택형 AI 공급자 설정이 있습니다. 공개 빌드는 기본적으로 이를 생략합니다. 자체 서버를 사용하는 경우 README의 설정을 참고하세요. Intel 배포본에는 개발 빌드에 있는 HWP 관련 SVG 3개가 없습니다.

### Intel용 오류 보고 기능

Intel r1의 문서, 스프레드시트, 프레젠테이션, PDF, Visio 편집기에서 오류가 발생하면 오류 메시지, 파일명, 행과 열, 호출 경로, 브라우저와 운영체제 정보 등이 외부로 전송될 수 있습니다. 오류 메시지에 민감한 정보가 포함될 수 있습니다. 실제 전송 여부는 확인하지 못했습니다. Apple Silicon과 Windows r1의 비교 대상에서는 같은 스크립트를 발견하지 못했습니다.

[기존 오류 보고 코드](releases/intel-9.6.7-r1/quetta-sentry.js)는 운영 키와 수집 주소, 프로젝트 주석을 제거하고 키가 비어 있으면 즉시 종료하도록 변경했습니다. 기존 설치본에는 이 변경이 적용되지 않습니다. Mac 패키징 스크립트는 기존 번들에 해당 파일이나 HTML 참조가 남아 있으면 중단합니다.

기존 파일은 editors/web-apps/apps 아래 documenteditor, spreadsheeteditor, presentationeditor, pdfeditor, visioeditor 각각의 main/index.html에서 같은 폴더의 quetta-sentry.js를 불러옵니다. 원래 스크립트 5개의 SHA-256은 모두 `811b107bc7f39ee45dcedc1af1253054cee711097b093fc90976d46d8411638c`입니다.

## Windows x64 9.6.6 r1

패키징 폴더의 DesktopEditors.exe, ascdocumentscore.dll, x2t.exe, HWPFile.dll 및 두 편집기 JS 파일을 기존 빌드 출력과 대조했습니다. 공개 서버와 MinIO, SharePoint 공급자 코드도 줄바꿈을 정규화해 비교했습니다. 공개 커밋 218093e에서 기존 빌드 출력을 사용해 Windows용 패키징을 실행했고 Inno Setup으로 634,946,383바이트의 테스트 설치 파일을 생성했습니다. 검증 당시에는 배포하지 않았으며 이후 r2로 채택했습니다. 이 검사는 전체 엔진을 공개 소스로 다시 컴파일한 결과를 보장하지 않습니다.

## 이후 개발 빌드

현재 패키징 스크립트는 Node.js 라이선스를 포함합니다. 이 변경은 이미 배포된 설치 파일에는 소급 적용되지 않습니다. 개발용 서명, 배포 서명, 공증과 패키징 시각에 따라 파일 해시가 달라질 수 있습니다.
