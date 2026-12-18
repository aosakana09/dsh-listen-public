# -*- coding: utf-8 -*-
"""读歌表：把「时间 / 段落 / 我读成什么」画成一张对齐的图。

用法：
  python table.py <rows.json> <输出.png>

rows.json 格式（数组，每行 = [时间, 段落名, 我读成什么]）：
[
  ["0:00-0:17", "前奏", "钢琴和弦先立住，-21.6，人声轨全空"],
  ["0:17-0:52", "主歌一", "女声 -24.9 贴着乐队唱，低音 31% 压着"],
  ...
]

字体自动搜索系统中文字体，也可通过 LISTEN_FONT 指定字体文件。
"""
import json
import os
from pathlib import Path
import sys

from PIL import Image, ImageDraw, ImageFont


def chart_font(size=17):
    override = os.environ.get("LISTEN_FONT")
    if override:
        return ImageFont.truetype(override, size)
    for name in ("msyh.ttc", "msyh.ttf", "simhei.ttf", "PingFang.ttc", "NotoSansCJK-Regular.ttc",
                 "NotoSansSC-Regular.ttf", "SourceHanSansSC-Regular.otf", "wqy-zenhei.ttc"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    raise OSError("找不到中文字体，请通过 LISTEN_FONT 指定本地中文字体文件。")


def wrap(text, width, font):
    for paragraph in text.split("\n"):
        line = ""
        for char in paragraph:
            if line and font.getlength(line + char) > width:
                yield line
                line = ""
            line += char
        yield line


def render(rows, out):
    if not isinstance(rows, list) or not rows:
        raise ValueError("至少需要一行表格数据")
    font = chart_font()
    width, padding, gap = 800, 22, 12
    line_height = max(24, sum(font.getmetrics()) + 2)
    columns = (150, 130, width - 2 * padding - 280)
    colors = ((210, 210, 210), (240, 200, 120), (225, 225, 225))
    blocks, height = [], padding * 2
    for row in rows:
        if not isinstance(row, list) or len(row) != 3 or not all(isinstance(x, str) for x in row):
            raise ValueError("每行需要时间、段落名和说明三段文字")
        cells = [list(wrap(text, w - gap, font)) for text, w in zip(row, columns)]
        size = line_height * max(map(len, cells)) + 4
        height += size
        if height > 32768:
            raise ValueError("表格太长，请分开导出")
        blocks.append((cells, size))
    img = Image.new("RGB", (width, height), (18, 18, 18))
    d = ImageDraw.Draw(img)
    y = padding
    for cells, size in blocks:
        x = padding
        for lines, col_width, color in zip(cells, columns, colors):
            for i, line in enumerate(lines):
                d.text((x, y + i * line_height), line, font=font, fill=color)
            x += col_width
        y += size
    img.save(out)
    return img.size


if __name__ == "__main__":
    rows = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8-sig"))
    width, height = render(rows, sys.argv[2])
    print(f"saved {sys.argv[2]} ({width}, {height})")
