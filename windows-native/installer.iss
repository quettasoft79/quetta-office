#define AppVersion "9.6.12"
[Setup]
AppId=QuettaSoft.QuettaOffice.Native
AppName=Quetta Office
AppVersion={#AppVersion}
AppPublisher=Quetta Soft
AppPublisherURL=https://quetta-soft.com/office/
AppSupportURL=https://github.com/quettasoft79/quetta-office
DefaultDirName={localappdata}\Programs\Quetta Office Native
DefaultGroupName=Quetta Office
OutputDir=out
OutputBaseFilename=QuettaOffice-x64
UninstallDisplayIcon={app}\DesktopEditors.exe
Compression=lzma2/fast
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
PrivilegesRequired=lowest
WizardStyle=modern
CloseApplications=no
RestartApplications=no
InfoBeforeFile=stage\NOTICE.txt

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "korean"; MessagesFile: "compiler:Languages\Korean.isl"

[Files]
Source: "stage\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\Quetta Office"; Filename: "{app}\DesktopEditors.exe"
Name: "{group}\License"; Filename: "{app}\LICENSE.txt"
Name: "{group}\HWP Help"; Filename: "{app}\HWP-HELP.txt"
Name: "{group}\Notices"; Filename: "{app}\NOTICE.txt"
