@echo off
setlocal
if "%~2"=="" exit /b 2
set "SDKROOT=%~f1"
set "OUT=%~f2"
if not exist "%OUT%\ascdocumentscore.dll" exit /b 3
if not defined VCToolsInstallDir call "%ProgramFiles%\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 4
cl /nologo /MD /EHsc /std:c++17 /utf-8 /O2 /DUNICODE /D_UNICODE /DWIN32 /DNOMINMAX /I"%SDKROOT%\core\Common" /I"%SDKROOT%\desktop-sdk\ChromiumBasedEditors\lib\include" "%~dp0main.cpp" /Fo"%~dp0host.obj" /Fe"%OUT%\DesktopEditors.exe" /link /SUBSYSTEM:WINDOWS "%SDKROOT%\core\build\lib\win_64\ascdocumentscore.lib" shell32.lib comdlg32.lib ole32.lib user32.lib gdi32.lib comctl32.lib
exit /b %errorlevel%
