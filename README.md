# Quetta Office

Mac에서 HWP와 HWPX 문서를 열고 편집해 같은 형식으로 저장하는 ONLYOFFICE Desktop Editors 기반의 독립 수정판입니다. [제품 소개](https://quetta-soft.com/office/) · [원본 및 변경 고지](NOTICE.md) · [라이선스](LICENSE)

[Windows x64 커뮤니티판과 macOS 설치 파일](https://quetta-soft.com/office/#install)을 받을 수 있습니다. Windows 커뮤니티판은 미서명 사용자 설치본이며 시스템 인증서나 자동 업데이트 서비스를 설치하지 않습니다. 설치 전 [설치 파일의 SHA-256](INSTALLER-SHA256.txt)과 내려받은 파일의 해시를 비교할 수 있습니다. macOS에서는 `shasum -a 256 파일명`, Windows PowerShell에서는 `Get-FileHash -Algorithm SHA256 파일명`을 사용합니다.

기존 Mac 9.6.7은 이전 앱 번들을 기반으로 제작했습니다. 공개 패치와 현재 패키징 도구를 사용해 배포된 설치본 전체를 동일하게 재현할 수 있는지는 아직 검증하지 못했습니다.

## 주요 기능

- HWP·HWPX 저장 변환기와 한글 문서의 표 속성, 장평, 문단 간격 처리
- 문서·시트·프레젠테이션 편집과 로컬 문서 연동을 위한 MCP 브리지
- MinIO와 SharePoint Online 연동. 지원하는 형식은 저장 시 다시 업로드하며 충돌이 감지되면 별도 사본을 만듭니다. 클라우드의 HWP는 읽기 전용이고 HWPX는 동기화할 수 있습니다.

복잡한 양식은 변환 과정에서 배치가 달라질 수 있습니다. 원본을 보관하고 복사본에서 먼저 확인하세요.

## HWP 및 HWPX 문서 안내

본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.

HWPX는 OWPML 기반 문서 형식입니다. [한컴의 공개 규격 및 사용 조건](https://www.hancom.com/support/downloadCenter/hwpOwpml)을 참고하세요. 한컴 제품, SDK, 글꼴 또는 상표를 재배포할 권리는 이 안내에 포함되지 않습니다. 별도로 추가할 때에는 해당 권리자의 조건을 확인하세요.

[HWP·HWPX 사용 도움말](HWP-HELP.txt) · [저작권 고지](NOTICE.md)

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

## Windows x64 커뮤니티판

새 체크아웃에서 시작합니다. 기존 Mac 작업 폴더와 섞지 마세요. Git의 줄바꿈 자동 변환을 끄고 패치 원문을 유지합니다.

```powershell
python bootstrap.py --platform win
Copy-Item LICENSE,NOTICE.md,HWP-HELP.txt windows
```

1. work/build_tools에서 VS 2019 Build Tools, Qt 5.15.2 MSVC 64비트, Python 3을 사용해 desktop 모듈을 구성합니다. `python configure.py --module desktop --platform win_64 --update 0 --qt-dir "$env:QT_DIR"` 이후 `python make.py`를 실행합니다.
2. 완성된 work/build_tools/out/win_64/onlyoffice/desktopeditors 폴더와 클라우드 서비스 파일을 준비합니다. work/_cloud/pkg에 Windows x64용 Node.js 실행 파일(node.exe)과 mcp-bridge/server 폴더를 복사합니다. 배포하는 종속 항목의 라이선스도 포함하세요.
3. 루트에서 `python windows/prepare.py work`를 실행하고 Inno Setup 6의 `ISCC.exe windows/community.iss`로 패키징합니다. windows/out에 사용자 계정용 설치본이 생성됩니다. 기존 stage와 cloud 폴더가 있으면 중단하므로 별도 작업 폴더를 사용하세요.

Windows 패치는 9.6.6 빌드 작업 폴더에서 추출한 변경을 바탕으로 만들었습니다. 자동 생성 파일과 사내 업데이트 설정을 제외했고 원본 저작권 표기를 보존했습니다. 사전 빌드된 편집기, 서명용 인증서, 운영 서비스의 키는 저장소에 없습니다.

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

## 오류 제보와 기여

[오류 제보](https://github.com/quettasoft79/quetta-office/issues/new?template=bug.yml) · [포크 및 수정 제안 방법](CONTRIBUTING.md)
