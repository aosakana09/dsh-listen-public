from pathlib import Path
import runpy

looks = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts' / 'soundtry.py'))['looks_hallucinated']
for item in ('优优独播剧场——Example Channel', '優優獨播劇場 — Example', '字幕由示例製作', '感謝收看！'):
    assert looks(item), item
for item in ('一个人的剧场', '走在路上看见字幕', '我喜欢这首歌', '感谢一路有你'):
    assert not looks(item), item
print('字幕过滤与正常唱词反例通过')
