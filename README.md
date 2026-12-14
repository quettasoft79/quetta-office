# Quetta Office

Mac에서 HWP와 HWPX 문서를 열고 편집해 같은 형식으로 저장하는 ONLYOFFICE Desktop Editors 기반의 독립 수정판입니다. [제품 소개](https://quetta-soft.com/office/) · [원본 및 변경 고지](NOTICE.md) · [라이선스](LICENSE)

**현재 공개 범위**는 개발용 소스와 패치입니다. 기존 9.6.7 설치본은 이전 버전 앱에 변경분을 합쳐 제작했습니다. 이 저장소만으로 해당 설치본 전체를 재현하는 절차는 검증되지 않았습니다. 서명된 설치본과 Windows 패키지는 포함하지 않습니다.

## 주요 기능

- HWP·HWPX 저장 변환기와 한글 문서의 표 속성, 장평, 문단 간격 처리
- 문서·시트·프레젠테이션 편집과 로컬 문서 연동을 위한 MCP 브리지
- MinIO와 SharePoint Online 연동. 지원하는 형식은 저장 시 다시 업로드하며 충돌이 감지되면 별도 사본을 만듭니다. 클라우드의 HWP는 읽기 전용이고 HWPX는 동기화할 수 있습니다.

복잡한 양식은 변환 과정에서 배치가 달라질 수 있습니다. 원본을 보관하고 복사본에서 먼저 확인하세요.

## 소스 준비

Git과 Python 3을 설치하고 충분한 디스크 공간을 확보하세요. 다음 명령은 upstream.json에 지정한 11개 저장소를 work 아래에 내려받고 5개 패치를 적용합니다. 작업 중 오류가 나면 중단합니다. 기존 작업 디렉터리를 자동 삭제하지 않습니다.

```sh
git clone https://github.com/quettasoft79/quetta-office.git
cd quetta-office
python3 bootstrap.py
```

| 경로 | 내용 |
|---|---|
| patches/core.patch | HWP 불러오기와 HWP·HWPX 저장 |
| patches/sdkjs.patch | 편집기에서 한글 문서 속성 유지 |
| patches/desktop-apps.patch, patches/desktop-sdk.patch | 저장 형식, 앱과 클라우드 서비스의 기동 및 종료 |
| patches/web-apps.patch | 저장 메뉴, 아이콘과 표시 문구 |
| mcp-bridge | Node.js 서버, 플러그인, 클라우드 연동과 테스트 |
| brand | 앱 아이콘, 시작 화면, 라이선스 표시 |

## Mac 개발 빌드

1. [ONLYOFFICE build_tools](https://github.com/ONLYOFFICE/build_tools) 절차에 맞춰 Xcode, 아키텍처에 맞는 Qt 5.15.2와 빌드 도구를 준비합니다. work/build_tools에서 desktop 모듈을 구성합니다. 패치가 유지되도록 업데이트를 끕니다. Intel 예시는 다음과 같습니다.

   ```sh
   cd work/build_tools
   python3 configure.py --module desktop --platform mac_64 --update 0 --qt-dir "$QT_DIR"
   python3 make.py
   cd ../..
   ```

2. 변환기와 편집기 리소스가 있는 완전한 앱 번들을 준비합니다. Xcode 셸은 Apple Silicon에서 ./build_mac_arm.sh, Intel에서 ./build_mac_x64.sh로 빌드합니다.
3. Pillow를 설치한 Python 환경에서 ./stage_mac.sh arm64 "/path/to/ONLYOFFICE.app"을 실행합니다. Intel은 x86_64를 사용합니다. 이 단계는 기존 번들의 복사본에 셸, 변환기, SDK, 브랜드, 법적 고지와 클라우드 서비스를 반영합니다. Node.js는 SHASUMS256.txt로 확인합니다. 결과는 서명되지 않은 개발용 번들입니다.
4. AI 공급자는 선택 사항입니다. QUETTA_AI_BASE에 직접 관리하는 HTTPS 주소를 지정한 경우에만 설정합니다. 키는 소스에 넣지 마세요.

## 브리지 테스트

Node.js 26에서 아래 명령으로 외부 클라우드 계정 없이 실행할 수 있습니다.

```sh
for suite in cloud-forget cloud-minio cloud-security cloud-sharepoint cloud-sigv4 cloud-spweb serve-lifeline; do
  node "mcp-bridge/test/$suite.mjs" || exit 1
done
```

AI 플러그인 테스트는 앱 번들의 사본을 사용합니다. node mcp-bridge/test/ai-plugin.mjs --app "/path/to/Quetta Office.app"으로 실행합니다.

## 라이선스

원본은 Ascensio System SIA가 개발한 ONLYOFFICE Desktop Editors입니다. 2026년 12월 15일까지 Quetta Soft가 수정한 코드에는 [GNU AGPLv3와 추가 조건](LICENSE)이 적용됩니다. 일부 원본 아이콘, 그림, 문서는 CC BY-SA 4.0 조건을 따릅니다. 재배포 시 원본 고지와 변경 내역을 유지하고 배포하는 바이너리에 대응하는 소스를 함께 제공하세요.
