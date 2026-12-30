# Quetta Office

Windows와 Mac에서 HWP와 HWPX 문서를 열고 편집하는 ONLYOFFICE Desktop Editors 기반의 독립 수정판입니다. [제품 소개](https://quetta-soft.com/office/) · [원본 및 변경 고지](NOTICE.md) · [라이선스](LICENSE)

**[Windows x64용 Microsoft Store에서 설치](https://apps.microsoft.com/detail/9N32M28SNL2T)** · Windows 10 빌드 19041 이상 또는 Windows 11에서 사용할 수 있습니다. 기존 EXE판은 별도 설치본입니다. 이전 버전 사용자는 [Qt 고지, 라이선스와 소스 안내](third-party/qt-5.15.2/README.md)를 확인해 주세요. 공개 소스와 이전 설치본의 해시는 계속 제공합니다.

[macOS 설치 파일](https://quetta-soft.com/office/#install)을 받을 수 있습니다. 설치 전 [설치 파일의 SHA-256](INSTALLER-SHA256.txt)과 내려받은 파일의 해시를 비교할 수 있습니다. macOS에서는 `shasum -a 256 파일명`, Windows PowerShell에서는 `Get-FileHash -Algorithm SHA256 파일명`을 사용합니다.

**9.6.12**에서 여러 문단이 있는 표 셀을 HWP로 저장했을 때 글자가 겹치는 문제를 수정했습니다. [macOS 및 Windows x64 직접 다운로드](https://github.com/quettasoft79/quetta-office/releases/tag/office-9.6.12)에서 설치 파일과 SHA-256을 받으세요. Windows EXE는 서명되지 않았고 Store판과 별도로 설치됩니다.

**Mac 9.6.10**은 HWPX의 줄 높이와 그림이 차지하는 공간을 반영합니다. 표 뒤에서 쪽을 나눌 때 불필요한 빈 줄이 생기는 문제도 수정했습니다. [테스트 범위](BUILD-VERIFICATION.md)

**Mac 9.6.9**의 시작 탭에는 QUETTA OFFICE가 표시됩니다. 왼쪽 **도움말 및 라이선스**에서 HWP 도움말과 저작권 고지를 확인할 수 있습니다. 내부 테스트용 임시 문서와 폴더는 최근 목록에서 숨깁니다.

**Mac 9.6.8**은 HWP·HWPX의 연속된 표 사이에 자동으로 생기던 빈 줄을 줄이고 PDF를 빠르게 스크롤할 때 지나가는 페이지의 렌더링을 미룹니다. macOS 종료 처리도 보완했습니다. Intel 9.6.7 r1 사용자는 외부 오류 보고 스크립트를 제거한 최신 버전으로 업데이트하세요. [검증 범위와 알려진 제한](BUILD-VERIFICATION.md)을 확인하세요.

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

1. [ONLYOFFICE build_tools](https://github.com/ONLYOFFICE/build_tools) 절차에 맞춰 Xcode, Qt (Intel 5.15.2, Apple Silicon 5.15.19)와 빌드 도구를 준비합니다. work/build_tools에서 desktop 모듈을 구성합니다. 패치가 유지되도록 업데이트를 끕니다. Intel은 아래 명령을 사용합니다. Apple Silicon에서는 mac_64를 mac_arm64로 바꾸세요.

   ```sh
   # x265 구성 시 CMake 4.4.0에서 CMP0025와 CMP0054 오류가 발생합니다.
   python3 -m venv work/cmake-env
   work/cmake-env/bin/python -m pip install cmake==3.31.6
   export PATH="$PWD/work/cmake-env/bin:$PWD/work/web-apps/build/node_modules/.bin:$PATH"
   cd work/build_tools
   python3 configure.py --module desktop --platform mac_64 --update 0 --clean 0 --qt-dir "$QT_DIR"
   python3 make.py
   cd ../..
   ```

   Apple Clang에서 Boost.Numeric의 열거형 범위 오류가 나면, Boost 헤더가 생성된 후 저장소 루트에서 `python3 fix_mac_boost.py mac_arm64`를 실행하고 work/build_tools에서 `python3 make.py`를 다시 실행합니다. Intel은 mac_64를 사용합니다.

2. Pillow를 설치한 뒤 저장소 루트에서 Apple Silicon은 `./build_mac_arm.sh && ./stage_mac.sh arm64`, Intel은 `./build_mac_x64.sh && ./stage_mac.sh x86_64`를 실행합니다.
3. 기본값은 방금 빌드한 Xcode 앱입니다. 기존 번들을 사용하려는 경우에만 두 번째 인수로 경로를 지정합니다. 스크립트는 Node.js의 SHA-256을 확인하고 개발용 앱을 로컬 서명한 뒤 서명을 검사합니다. 이 서명은 Apple 배포 서명이나 공증을 대신하지 않습니다.
4. AI 공급자는 선택 사항입니다. QUETTA_AI_BASE에 직접 관리하는 HTTPS 주소를 지정한 경우에만 설정합니다. 키는 소스에 넣지 마세요.

## Windows x64 커뮤니티판

새 체크아웃에서 시작합니다. 기존 Mac 작업 폴더와 섞지 마세요. Git의 줄바꿈 자동 변환을 끄고 패치 원문을 유지합니다.

```powershell
python bootstrap.py --platform win
New-Item -ItemType Directory -Force work/_cloud/pkg | Out-Null
Invoke-WebRequest -Uri https://nodejs.org/dist/v26.14.0/win-x64/node.exe -OutFile work/_cloud/pkg/node.exe
```

1. work/build_tools에서 VS 2019 Build Tools, Qt 5.15.2 MSVC 64비트, Python 3을 사용해 desktop 모듈을 구성합니다. `python configure.py --module desktop --platform win_64 --update 0 --qt-dir "$env:QT_DIR"` 이후 `python make.py`를 실행합니다.
2. work/build_tools/out/win_64/onlyoffice/desktopeditors에 결과물이 있는지 확인합니다. 다음 단계에서 Node.js의 SHA-256을 검증하고 이 저장소의 클라우드 서버, MinIO와 SharePoint 공급자, 라이선스 파일을 함께 복사합니다.
3. 루트에서 `python windows/prepare.py work`를 실행하고 Inno Setup 6의 `ISCC.exe windows/community.iss`로 패키징합니다. windows/out에 사용자 계정용 설치본이 생성됩니다. 기존 stage와 cloud 폴더가 있으면 중단하므로 별도 작업 폴더를 사용하세요.

Windows 패치는 9.6.6 빌드 작업 폴더에서 추출한 변경을 바탕으로 만들었습니다. 자동 생성 파일과 사내 업데이트 설정을 제외했고 원본 저작권 표기를 보존했습니다. 사전 빌드된 편집기, 서명용 인증서, 운영 서비스의 키는 저장소에 없습니다.

## Windows x64 네이티브 호스트

Store판은 Qt를 사용하지 않습니다. 업데이트는 Microsoft Store에서 받습니다. 기존 EXE판의 자동 업데이트나 설정 이전은 지원하지 않습니다. 문서 편집기를 Win32 창에서 실행하며 기존 커뮤니티판과 기능 범위가 다릅니다.

앱을 제거하려면 문서를 저장하고 앱을 닫은 뒤 Windows 설정의 앱 목록에서 QUETTA OFFICE를 선택하세요. 기존 EXE판과 Store판을 함께 설치했다면 각각 별도로 관리됩니다. Store판은 PowerShell에서 `Get-AppxPackage -Name QUETTASOFT.QUETTAOFFICE`로 현재 계정의 등록 상태를 확인할 수 있습니다.

1. 위 Windows 빌드에서 `python windows/prepare.py work`까지 진행합니다. Visual Studio 2022 Community C++ 도구와 Windows SDK, Python의 Pillow, pefile, python-docx가 필요합니다.
2. 저장소 루트에서 `git -C work/core apply ../../windows-native/hwp-inline.patch`와 `git -C work/core apply --ignore-space-change ../../windows-native/hwpx-pagination.patch`를 순서대로 실행한 뒤 Windows x64용 HWPFile.dll을 다시 빌드합니다. 같은 변경을 이미 포함한 경우 중복 적용하지 않습니다.
3. 저장소 루트에서 다음 명령을 실행합니다. 출력 경로는 새 디렉터리여야 합니다. MakeAppx.exe를 PATH에 추가하고 네 개의 PowerShell 변수에는 본인이 예약한 제품의 정보를 사용합니다.

```powershell
python windows-native/stage.py work windows ..\native-build --hwp work\core\build\lib\win_64\HWPFile.dll
python windows-native/test_tables.py ..\native-build\stage\converter\x2t.exe
python windows-native/store_package.py --build ..\native-build --logo brand/assets/q-logo.png --identity "$PackageName" --publisher "$Publisher" --publisher-name "$PublisherDisplayName" --display-name "$ReservedAppName"
```

빌드 과정에서 Qt 파일과 가져오기 테이블을 검사합니다. 출력물은 Store 제출용 미서명 MSIX입니다. 파일 메뉴에서 Microsoft Store의 다운로드 및 업데이트 화면을 열 수 있습니다. 실제 Store 설치 및 업데이트는 아직 검증하지 못했습니다.

## 이전 Microsoft Store 패키징 예시 (9.6.6.0)

기존 Windows EXE는 미서명 커뮤니티판입니다. 아래 명령은 Store 심사에 제출할 미서명 MSIX를 생성합니다. Store 게시나 서명은 별도 단계입니다.

1. Windows x64 환경에서 위의 `python windows/prepare.py work`까지 실행합니다. Pillow와 Windows SDK가 필요합니다.
2. [Microsoft Store 개발자 포털](https://storedeveloper.microsoft.com/)에서 게시자 등록과 이름 예약을 완료합니다. Partner Center의 제품 ID 화면에서 패키지 이름, 게시자 문자열과 게시자 표시 이름을 확인합니다.
3. Windows SDK의 x64 MakeAppx.exe가 PATH에 있는 PowerShell에서 아래 변수를 실제 제품 정보로 설정한 뒤 실행합니다. 게시자 문자열은 `CN=`을 포함한 전체 값입니다.

```powershell
python windows/store_package.py --identity "$PackageName" --publisher "$Publisher" --publisher-name "$PublisherDisplayName" --display-name "$ReservedAppName"
```

생성한 `windows/out/QuettaOffice-9.6.6.0-x64.msix`는 Store 제출용입니다. 업데이트할 때는 매니페스트 버전을 높이세요. 데스크톱 편집기를 실행하기 위해 runFullTrust를 선언합니다. Store의 패키지 배포 환경에서는 앱 설치 위치에 쓸 수 없으므로 심사 전에 문서 열기·저장, 설정 유지, 클라우드 연동 및 제거를 별도로 테스트하세요.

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

## 9.6.12 저장 변환기와 설치 파일 빌드

패치를 적용한 core에서 X2tConverter의 ASCConverters.cpp를 다시 컴파일하고 x2t를 링크합니다. HWP 저장 코드는 이 파일이 포함하는 헤더에 있습니다.

- Mac에서는 해당 아키텍처의 x2t에 `@executable_path` 검색 경로를 추가합니다. `QUETTA_X2T`에 x2t의 절대 경로를 지정하고 `VERSION=9.6.12`, `BUILD=552`, `SIGN_ID`, `QUETTA_WORK`를 설정한 뒤 `releases/package_mac.sh <arm64 또는 x86_64> <서명된 9.6.10 앱 경로> <새 출력 경로>`를 실행합니다.
- Windows에서 네이티브 호스트의 stage 폴더에 새 converter/x2t.exe를 넣습니다. Store 빌드의 파일 매핑과 동일하게 LICENSE.txt, NOTICE.txt, HWP-HELP.txt를 루트에 두고 패키지 메타데이터와 Store 전용 아이콘은 제외합니다. stage의 상위 폴더에 `windows-native/installer.iss`를 복사하고 Inno Setup 6에서 `ISCC.exe installer.iss`를 실행합니다.
