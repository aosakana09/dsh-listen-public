import ast
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
import numpy as np
import soundfile as sf
from audio_common import load_audio, band_power, interval

for p in SCRIPTS.glob("*.py"):
    ast.parse(p.read_text(encoding="utf-8"))
with tempfile.TemporaryDirectory(prefix="dsh-listen-audio-test-") as temp:
    root = Path(temp)
    t = np.arange(22050 * 3) / 22050
    wave = .2 * np.sin(2 * np.pi * 3000 * t)
    wav = root / "中文 有空格.wav"
    sf.write(wav, wave, 22050)
    y, sr = load_audio(wav)
    assert len(y) == len(wave)
    low, mid, high = band_power(y, sr)
    assert mid > 99, (low, mid, high)
    assert abs(low+mid+high-100) < .0001
    for a,b in [(-1,None),(2,1),(1,1),(float("nan"),None)]:
        try:
            interval(a,b)
            raise AssertionError("invalid interval accepted")
        except ValueError:
            pass
    ff = os.environ.get("FFMPEG_PATH") or shutil.which("ffmpeg")
    assert ff, "Set FFMPEG_PATH or add ffmpeg to PATH"
    for suffix, fmt in [(".m4a",["-c:a","aac"]),(".mp4",["-c:a","aac"])]:
        path = root / ("中文 有空格"+suffix)
        subprocess.run([ff,"-v","error","-y","-i",str(wav),*fmt,str(path)],check=True,capture_output=True)
        audio, rate = load_audio(path, start=.5, end=1.5)
        assert abs(len(audio)/rate-1) < .05
    stem = root / "stems"
    stem.mkdir()
    sf.write(stem / "vocals.wav",wave[:22050],22050)
    secs = root / "sections.json"
    secs.write_text(json.dumps({"sections":[{"a":0,"b":2,"name":"test"}]}),encoding="utf-8")
    bad = subprocess.run([sys.executable,str(SCRIPTS/"分段量.py"),str(wav),str(stem),str(secs)],capture_output=True,text=True,encoding="utf-8",errors="replace")
    assert bad.returncode != 0, bad.stderr
    sf.write(stem / "vocals.wav",wave,22050)
    secs.write_text(json.dumps({"sections":[{"a":0,"b":4,"name":"test"}]}),encoding="utf-8")
    bad = subprocess.run([sys.executable,str(SCRIPTS/"分段量.py"),str(wav),str(stem),str(secs)],capture_output=True,text=True,encoding="utf-8",errors="replace")
    assert bad.returncode != 0, bad.stderr
    # Same length and timestamp must not allow two inputs to share a stem cache.
    os.environ.update(LISTEN_ASSETS=str(root), SOUNDTRY_DEVICE="cpu", SOUNDTRY_TRACKER="pyin",
                      PYTHONDONTWRITEBYTECODE="1", PYTHONUTF8="1", FFMPEG_PATH=ff)
    import soundtry
    copy = root / "same.wav"
    shutil.copy2(wav, copy)
    assert soundtry._stems_dir(wav, "hpss") != soundtry._stems_dir(copy, "hpss")
    assert soundtry._stems_dir(wav, "hpss") != soundtry._stems_dir(wav, "onnx")
    t = np.arange(16000 * 12) / 16000
    sf.write(wav, np.sin(440*t*2*np.pi)*(.1+.4*np.exp(-50*(t%.5))), 16000)
    def analyze(cmd, *args):
        run = subprocess.run([sys.executable, "-B", str(SCRIPTS / "soundtry.py"), cmd, str(wav), *args],
                             capture_output=True, text=True, encoding="utf8", timeout=240)
        assert run.returncode == 0, run.stderr
        return json.loads(run.stdout.rsplit("@@JSON@@", 1)[1])
    result = analyze("all", "--no-separate", "--model", "tiny")
    assert result["transcript"]["ok"] is False
    assert result["rhythm"]["bpm"] > 0 and result["melody"]["range"]
    assert abs(sum(c["seconds"] for c in result["chords"]["histogram"]) - 12) < .2
    assert not (root / "cache" / "stems").exists()
    assert analyze("structure", "--separator", "hpss")["sections"]
    from table import chart_font, wrap
    from PIL import ImageFont
    try:
        font = chart_font()
    except OSError:
        font = ImageFont.load_default()
    lines = list(wrap("test"*40, 150, font))
    assert len(lines) > 1 and all(font.getlength(line) <= 150 for line in lines)
print("PASS: syntax, decoding, intervals, band power, sections, cache separation, missing ASR, tempo, melody, chords, HPSS and table layout.")
