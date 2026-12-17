"""Create a separate Win32 staging tree from a prepared Quetta Office distribution."""
from pathlib import Path
import argparse
import shutil
import subprocess
import sys

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("work", type=Path, help="SDK build root containing core and desktop-sdk")
    parser.add_argument("prepared", type=Path, help="Directory containing the existing windows/prepare.py outputs")
    parser.add_argument("out", type=Path, help="New staging folder, outside the input")
    parser.add_argument("--hwp", type=Path, help="Isolated build of the patched HWPFile.dll")
    args = parser.parse_args()
    source = args.prepared.resolve()
    dest = args.out.resolve()
    if dest == source or source in dest.parents:
        parser.error("Choose a separate output directory")
    build = args.work.resolve()
    dll = args.hwp or build / 'core/build/lib/win_64/HWPFile.dll'
    if not dll.is_file():
        parser.error("Build HWPFile.dll after applying hwp-inline.patch")
    dest.mkdir(parents=True, exist_ok=False)
    original = source / 'stage'
    target = dest / 'stage'
    qt = shutil.ignore_patterns(
        'Qt*.dll','qt*.dll','DesktopEditors.exe','editors.exe','videoplayer.dll',
        'bearer','iconengines','imageformats','mediaservice','platforms',
        'platformthemes','playlistformats','printsupport','styles')
    shutil.copytree(original, target, ignore=lambda p, files: qt(p, files) if Path(p)==original else [])
    for name in ['LICENSE','NOTICE.md','HWP-HELP.txt']:
        shutil.copyfile(source / name, dest / name)
    for directory in [target,target / 'converter']:
        shutil.copyfile(dll, directory / dll.name)
    shutil.copyfile(source / 'package.config', target / 'converter/package.config')
    scroll_patch = Path(__file__).resolve().parents[1] / 'releases/pdf_scroll.py'
    subprocess.run([sys.executable, str(scroll_patch), str(target / 'editors/sdkjs/word/sdk-all.js')], check=True)
    subprocess.run(['cmd','/c',str(Path(__file__).with_name('build.cmd').resolve()),str(build),str(target)],check=True)
    audit(target)

def audit(target):
    import pefile
    failures = []
    for path in target.rglob('*'):
        if path.suffix.lower() not in ('.exe','.dll'): continue
        if path.name.lower().startswith('qt'):
            failures.append(path.name)
        with pefile.PE(str(path),fast_load=True) as image:
            image.parse_data_directories(directories=[1,13])
            for key in ('DIRECTORY_ENTRY_IMPORT','DIRECTORY_ENTRY_DELAY_IMPORT'):
                for lib in getattr(image,key,[]):
                    name = lib.dll.decode('ascii').lower()
                    if name.startswith('qt'):
                        failures.append(f'{path.name} imports {name}')
    if failures:
        raise SystemExit('Qt dependency found: '+', '.join(failures))

if __name__ == '__main__':
    main()
