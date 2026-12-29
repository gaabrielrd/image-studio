"""Stop only the Frame Python service identified by its own PID file."""
import sys
from pathlib import Path
import psutil

HERE=Path(__file__).resolve().parent
pid_file=HERE/'data/server.pid'
if not pid_file.exists():
    raise SystemExit('No Frame PID file found. Stop a foreground server with Ctrl+C.')
try:
    process=psutil.Process(int(pid_file.read_text()))
    command=process.cmdline()
    expected=(HERE/'server.py').resolve()
    matches=any((Path(arg) if Path(arg).is_absolute() else Path(process.cwd())/arg).resolve()==expected for arg in command if arg.endswith('server.py'))
    if not matches:
        raise SystemExit('PID now belongs to another process; it was left untouched.')
    process.terminate()
    print('Frame stopped. ComfyUI was left running.')
except psutil.NoSuchProcess:
    print('Frame is already stopped.')
