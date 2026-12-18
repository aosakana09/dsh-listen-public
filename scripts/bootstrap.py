"""Runtime checks for the standalone listener. Only `download` may use the network."""
import json
import sys
from pathlib import Path


def probe():
    info = {'python': sys.executable, 'compatible': (3, 10) <= sys.version_info[:2] <= (3, 13),
            'core': False, 'speech': False, 'ffmpeg': None}
    try:
        import librosa
        import numpy
        import soundfile
        import scipy.signal
        from PIL import Image, ImageDraw, ImageFont
        # librosa imports lazily; a broken numba/llvmlite install can pass `import librosa`.
        _ = librosa.load, librosa.feature.rms, librosa.beat.beat_track
        info['core'] = True
    except Exception as error:
        info['coreError'] = type(error).__name__
    try:
        from faster_whisper import WhisperModel
        from huggingface_hub import snapshot_download
        info['speech'] = True
    except Exception as error:
        info['speechError'] = type(error).__name__
    try:
        from imageio_ffmpeg import get_ffmpeg_exe
        info['ffmpeg'] = get_ffmpeg_exe()
    except Exception:
        pass
    return info


def validate(path):
    if not all((path / name).is_file() and (path / name).stat().st_size
               for name in ('model.bin', 'config.json', 'tokenizer.json')):
        raise ValueError('incomplete model')
    if not any(p.is_file() and p.stat().st_size for p in path.glob('vocabulary.*')):
        raise ValueError('missing vocabulary')
    from faster_whisper import WhisperModel
    WhisperModel(str(path), device='cpu', compute_type='int8', local_files_only=True, cpu_threads=1)


def main():
    command = sys.argv[1]
    if command == 'probe':
        return probe()
    path = Path(sys.argv[2])
    if command == 'download':
        name = sys.argv[3]
        if name not in ('tiny', 'base', 'small', 'medium', 'large-v3'):
            raise ValueError('unknown model')
        from huggingface_hub import snapshot_download
        snapshot_download(repo_id='Systran/faster-whisper-' + name, local_dir=str(path),
                          token=False, max_workers=2, allow_patterns=[
                              'model.bin', 'config.json', 'tokenizer.json',
                              'vocabulary.*', 'preprocessor_config.json'])
    elif command != 'validate':
        raise ValueError('unknown command')
    validate(path)
    return {'ready': True}


if __name__ == '__main__':
    try:
        print(json.dumps(main(), ensure_ascii=True))
    except Exception as exc:
        # Avoid echoing proxy URLs, credentials or signed download URLs in plugin logs.
        print(json.dumps({'error': type(exc).__name__}))
        sys.exit(1)
