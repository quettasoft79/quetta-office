# 공개 소스와 설치본 비교

2026-12-15 기준 [설치 파일 목록](INSTALLER-SHA256.txt)의 r1을 확인했습니다. 원본 저장소 11개의 버전은 [upstream.json](upstream.json)에 고정했습니다. 새 작업 폴더에서 Mac과 Windows 패치를 각각 적용했습니다.

## macOS 9.6.7 r1

기존 배포본은 이전 앱 번들에 변경 사항을 반영해 만들었습니다. 공개 소스로 Apple Silicon과 Intel의 Xcode 앱을 각각 컴파일하고, 이전 앱을 복사하지 않고 개발용 앱을 구성했습니다. 두 앱 모두 로컬 서명 검사를 통과했습니다. 변환기와 편집기 엔진 등은 기존 중간 산출물을 사용했습니다. 모든 의존성을 처음부터 빌드해 배포본과 대조하는 검증은 완료되지 않았습니다.

두 배포본에는 선택형 AI 공급자 설정이 있습니다. 공개 빌드는 기본적으로 이를 생략합니다. 자체 서버를 사용하는 경우 README의 설정을 참고하세요. Intel 배포본에는 개발 빌드에 있는 HWP 관련 SVG 3개가 없습니다.

### Intel용 오류 보고 기능

Intel r1의 문서, 스프레드시트, 프레젠테이션, PDF, Visio 편집기에서 오류가 발생하면 오류 메시지, 파일명, 행과 열, 호출 경로, 브라우저와 운영체제 정보 등이 외부로 전송될 수 있습니다. 오류 메시지에 민감한 정보가 포함될 수 있습니다. 실제 전송 여부는 확인하지 못했습니다. Apple Silicon과 Windows r1의 비교 대상에서는 같은 스크립트를 발견하지 못했습니다.

[기존 오류 보고 코드](releases/intel-9.6.7-r1/quetta-sentry.js)는 운영 키와 수집 주소, 프로젝트 주석을 제거하고 키가 비어 있으면 즉시 종료하도록 변경했습니다. 기존 설치본에는 이 변경이 적용되지 않습니다. 새 빌드에 이 보관용 파일을 복사할 필요가 없습니다.

기존 파일은 editors/web-apps/apps 아래 documenteditor, spreadsheeteditor, presentationeditor, pdfeditor, visioeditor 각각의 main/index.html에서 같은 폴더의 quetta-sentry.js를 불러옵니다. 원래 스크립트 5개의 SHA-256은 모두 `811b107bc7f39ee45dcedc1af1253054cee711097b093fc90976d46d8411638c`입니다.

## Windows x64 9.6.6 r1

패키징 폴더의 DesktopEditors.exe, ascdocumentscore.dll, x2t.exe, HWPFile.dll 및 두 편집기 JS 파일을 기존 빌드 출력과 대조했습니다. 공개 서버와 MinIO, SharePoint 공급자 코드도 줄바꿈을 정규화해 비교했습니다. 이 검사는 전체 엔진을 공개 소스로 다시 컴파일한 결과를 보장하지 않습니다.

## 이후 개발 빌드

현재 패키징 스크립트는 Node.js 라이선스를 포함합니다. 이 변경은 이미 배포된 설치 파일에는 소급 적용되지 않습니다. 개발용 서명, 배포 서명, 공증과 패키징 시각에 따라 파일 해시가 달라질 수 있습니다.
