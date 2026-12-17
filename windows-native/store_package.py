"""Build an unsigned MSIX for Partner Center from windows/prepare.py output."""
import argparse
import fnmatch
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from xml.sax.saxutils import escape, quoteattr

from PIL import Image
from stage import audit


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--build', type=Path, required=True)
parser.add_argument('--logo', type=Path, required=True)
parser.add_argument('--identity', required=True, help='Package/Identity/Name')
parser.add_argument('--publisher', required=True, help='Package/Identity/Publisher including CN=')
parser.add_argument('--publisher-name', required=True, help='Package/Properties/PublisherDisplayName')
parser.add_argument('--display-name', required=True, help='Reserved Store name')
parser.add_argument('--makeappx', default='MakeAppx.exe')
args = parser.parse_args()
base = args.build.resolve()
audit(base / 'stage')
if not args.publisher.startswith('CN='):
    parser.error('Copy the full publisher identity from Partner Center.')
version = '9.6.11.0'
output = base / 'out' / f'QuettaOffice-{version}-x64.msix'
output.parent.mkdir(exist_ok=True)
if output.exists():
    raise SystemExit('Move the previous MSIX before building.')
display = quoteattr(args.display_name)
manifest = f"""<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
 xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
 xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
 IgnorableNamespaces="uap rescap">
 <Identity Name={quoteattr(args.identity)} Publisher={quoteattr(args.publisher)} Version="{version}" ProcessorArchitecture="x64"/>
 <Properties>
  <DisplayName>{escape(args.display_name)}</DisplayName>
  <PublisherDisplayName>{escape(args.publisher_name)}</PublisherDisplayName>
  <Logo>Assets/StoreLogo.png</Logo>
 </Properties>
 <Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0"/></Dependencies>
 <Resources><Resource Language="ko-KR"/><Resource Language="en-US"/></Resources>
 <Applications>
  <Application Id="Office" Executable="DesktopEditors.exe" EntryPoint="Windows.FullTrustApplication">
   <uap:VisualElements DisplayName={display} Description={display} BackgroundColor="transparent"
    Square150x150Logo="Assets/Square150.png" Square44x44Logo="Assets/Square44.png"/>
   <Extensions>
    <uap:Extension Category="windows.fileTypeAssociation">
     <uap:FileTypeAssociation Name="quettaoffice">
      <uap:SupportedFileTypes>
       <uap:FileType>.hwp</uap:FileType>
       <uap:FileType>.hwpx</uap:FileType>
       <uap:FileType>.docx</uap:FileType>
       <uap:FileType>.pptx</uap:FileType>
       <uap:FileType>.xlsx</uap:FileType>
       <uap:FileType>.pdf</uap:FileType>
      </uap:SupportedFileTypes>
     </uap:FileTypeAssociation>
    </uap:Extension>
   </Extensions>
  </Application>
 </Applications>
 <Capabilities><rescap:Capability Name="runFullTrust"/></Capabilities>
</Package>
""".replace('Assets/', 'Assets\\')
files = {}
for folder, prefix in [('stage', Path())]:
    root = base / folder
    if not root.is_dir():
        raise SystemExit('Run stage.py first.')
    for item in root.rglob('*'):
        if not item.is_file():
            continue
        relative = item.relative_to(root)
        if 'help' in [part.lower() for part in relative.parts[:-1]]:
            continue
        if any(fnmatch.fnmatch(item.name.lower(), pattern) for pattern in (
            '*.orig', '*.bak*', '*.pdb', '*.log', '*.key', '*.p12', '*.pfx', '*.pem',
            'updatesvc.exe', 'quetta.js', 'quetta-sentry.js', '.git*')):
            continue
        files[str(prefix / relative)] = item
for required in ('DesktopEditors.exe', 'editors_helper.exe', 'converter/HWPFile.dll', 'converter/x2t.exe'):
    if not (base / 'stage' / required).is_file():
        raise SystemExit('Missing ' + required)
for source, target in [('LICENSE','LICENSE.txt'), ('NOTICE.md','NOTICE.txt'), ('HWP-HELP.txt','HWP-HELP.txt')]:
    files[target] = base / source
with TemporaryDirectory(dir=output.parent) as tmp:
    work = Path(tmp)
    app = work / 'AppxManifest.xml'
    app.write_text(manifest, encoding='utf-8')
    files[app.name] = app
    for name, size in [('StoreLogo', 50), ('Square150', 150), ('Square44', 44)]:
        logo = Image.open(args.logo).convert('RGBA')
        logo.thumbnail((size, size), Image.Resampling.LANCZOS)
        canvas = Image.new('RGBA', (size, size))
        canvas.alpha_composite(logo, ((size-logo.width)//2, (size-logo.height)//2))
        icon = work / (name + '.png')
        canvas.save(icon)
        files[str(Path('Assets') / icon.name)] = icon
    mapping = work / 'mapping.txt'
    mapping.write_text('[Files]\n' + ''.join(f'"{source}" "{dest}"\n' for dest, source in sorted(files.items())), encoding='utf-8-sig')
    package = work / output.name
    subprocess.run([args.makeappx, 'pack', '/f', str(mapping), '/p', str(package), '/o'], check=True)
    package.rename(output)
    print('Unsigned package for Store submission only:', output)
