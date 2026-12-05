#!/usr/bin/env python3
"""Build the FormFerry demo video (1080p, Ken Burns push, xfade, subtitle bar).

Pipeline: 5 slide frames (slides/*.html -> frames/*.png via headless Chromium)
+ 4 narration segments (audio/segN.mp3, edge-tts en-GB-RyanNeural -5%).
Segment 3's narration spans two frames (3a registration, 3b shipping + audit).
Output: ../demo.mp4
"""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
FPS = 30
FADE = 0.6
W, H = 1920, 1080


def probe_duration(path: Path) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "json", str(path)],
        capture_output=True, text=True, check=True)
    return float(json.loads(out.stdout)["format"]["duration"])


def ass_time(sec: float) -> str:
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = sec % 60
    return f"{h}:{m:02d}:{s:05.2f}"


def main() -> int:
    audio = [HERE / "audio" / f"seg{i}.mp3" for i in range(1, 5)]
    durs = [probe_duration(p) for p in audio]
    total = sum(durs)
    (HERE / "audio" / "durations.txt").write_text(
        "\n".join(f"seg{i + 1}: {d:.3f}s" for i, d in enumerate(durs))
        + f"\ntotal: {total:.3f}s\n")

    a1, a2, a3, a4 = durs
    # Shot durations: every shot after the first absorbs one fade length so
    # the xfade chain lands exactly on the audio total.
    shots = [a1, a2 + FADE, a3 / 2 + FADE, a3 / 2 + FADE, a4 + FADE]
    frames = [max(1, round(d * FPS)) for d in shots]
    frames_png = [HERE / "frames" / n for n in
                  ("slide1.png", "slide2.png", "slide3a.png", "slide3b.png", "slide4.png")]

    # Subtitles (bottom bar, ASS opaque-box style)
    texts = [(HERE / f"seg{i}.txt").read_text().strip() for i in range(1, 5)]
    bounds = [0.0, a1, a1 + a2, a1 + a2 + a3, total]
    ass = ["[Script Info]", "ScriptType: v4.00+", f"PlayResX: {W}", f"PlayResY: {H}",
           "", "[V4+ Styles]",
           "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
           "Style: Bar,DejaVu Sans,32,&H00FFFFFF,&H00FFFFFF,&H00000000,&H9A000000,0,0,0,0,100,100,0,0,3,16,0,2,240,240,46,1",
           "", "[Events]",
           "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"]
    for i, text in enumerate(texts):
        start = bounds[i] + (0.30 if i == 0 else 0.10)
        end = bounds[i + 1] - (0.30 if i == 3 else 0.20)
        ass.append(f"Dialogue: 0,{ass_time(start)},{ass_time(end)},Bar,,0,0,0,,{text}")
    subs = HERE / "work" / "subs.ass"
    subs.write_text("\n".join(ass) + "\n")

    cmd = ["ffmpeg", "-y"]
    for png in frames_png:
        cmd += ["-i", str(png)]
    for mp3 in audio:
        cmd += ["-i", str(mp3)]

    filt = []
    for i, n in enumerate(frames):
        filt.append(
            f"[{i}:v]scale={W}:{H},zoompan="
            f"z='min(1.10,1+0.00025*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'"
            f":d={n}:s={W}x{H}:fps={FPS},format=yuv420p,setsar=1[v{i}]")
    # xfade chain with running offsets
    offsets = []
    acc = shots[0]
    for i in range(1, 5):
        offsets.append(acc - FADE)
        acc = acc + shots[i] - FADE
    prev = "v0"
    for i, off in enumerate(offsets, start=1):
        label = f"x{i}"
        filt.append(f"[{prev}][v{i}]xfade=transition=fade:duration={FADE}:offset={off:.3f}[{label}]")
        prev = label
    filt.append(f"[{prev}]subtitles={subs}:fontsdir=/usr/share/fonts[vout]")
    for j in range(4):
        filt.append(f"[{5 + j}:a]aresample=24000[a{j}]")
    filt.append("[a0][a1][a2][a3]concat=n=4:v=0:a=1[aout]")

    out = HERE.parent / "demo.mp4"
    cmd += ["-filter_complex", ";".join(filt),
            "-map", "[vout]", "-map", "[aout]",
            "-c:v", "libx264", "-preset", "medium", "-crf", "18",
            "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart",
            str(out)]
    print("audio total:", round(total, 3), "s; shots:", [round(s, 3) for s in shots])
    print("running ffmpeg...")
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stderr[-3000:])
        return r.returncode
    print("wrote", out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
