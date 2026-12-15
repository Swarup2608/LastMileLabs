# Cuts docs/demo/control-tower-30s.mp4 (about 30 s) from the full recording. Run from the repo root after npm run demo:video:
#   python3 tests/e2e/demo/cut-short.py
# Segment times follow docs/demo/timestamps.json; re-check them if the walkthrough changes.
import subprocess, sys
src = "docs/demo/control-tower-demo.mp4"; out = "docs/demo/control-tower-30s.mp4"
# (start, end, speed) in source seconds
segs = [(0.5,3.0,1), (6.5,9.5,1), (34.5,46.0,2.5), (47.5,51.5,1), (66.8,72.8,2), (83.0,87.0,1), (115.0,128.0,3), (176.5,180.8,1)]
F = 0.18; parts = []; total = 0
for i,(a,b,s) in enumerate(segs):
    d = (b-a)/s; total += d
    parts.append(f"[0:v]trim={a}:{b},setpts=(PTS-STARTPTS)/{s},fps=30,fade=in:st=0:d={F}:color=0xF4F1EA,fade=out:st={d-F:.3f}:d={F}:color=0xF4F1EA[v{i}]")
fc = ";".join(parts) + ";" + "".join(f"[v{i}]" for i in range(len(segs))) + f"concat=n={len(segs)}:v=1:a=0,format=yuv420p[out]"
cmd = ["/opt/homebrew/bin/ffmpeg","-y","-loglevel","error","-i",src,"-filter_complex",fc,"-map","[out]","-c:v","libx264","-preset","slow","-crf","22","-movflags","+faststart",out]
subprocess.run(cmd, check=True); print(f"planned {total:.1f}s")
