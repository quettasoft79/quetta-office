#define AppVersion "9.6.6"
#define SrcDir "stage"
[Setup]
AppId=QuettaSoft.QuettaOffice.Community
AppName=Quetta Office
AppVersion={#AppVersion}
AppPublisher=Quetta Soft
AppPublisherURL=https://quetta-soft.com/office/
AppSupportURL=https://github.com/quettasoft79/quetta-office
DefaultDirName={localappdata}\Programs\Quetta Office Community
DefaultGroupName=Quetta Office Community
OutputDir=out
OutputBaseFilename=QuettaOffice-Community-{#AppVersion}-x64-r2
SetupIconFile={#SrcDir}\app.ico
UninstallDisplayIcon={app}\DesktopEditors.exe
Compression=lzma2/fast
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
WizardStyle=modern
CloseApplications=no
RestartApplications=no
InfoBeforeFile=NOTICE.md

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "korean"; MessagesFile: "compiler:Languages\Korean.isl"

[Files]
Source: "{#SrcDir}\*"; DestDir: "{app}"; Excludes: "*\help\*,*.orig,*.bak*,*.pdb,*.log,*.key,*.p12,*.pfx,updatesvc.exe,quetta.js,quetta-sentry.js"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "cloud\*"; DestDir: "{app}\quetta-cloud"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "package.config"; DestDir: "{app}\converter"; Flags: ignoreversion
Source: "LICENSE"; DestDir: "{app}"; DestName: "LICENSE.txt"; Flags: ignoreversion
Source: "HWP-HELP.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "NOTICE.md"; DestDir: "{app}"; DestName: "NOTICE.txt"; Flags: ignoreversion

[Icons]
Name: "{group}\Quetta Office"; Filename: "{app}\DesktopEditors.exe"
Name: "{group}\License"; Filename: "{app}\LICENSE.txt"
Name: "{group}\HWP Help"; Filename: "{app}\HWP-HELP.txt"
Name: "{group}\Notices"; Filename: "{app}\NOTICE.txt"
