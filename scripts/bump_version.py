#!/usr/bin/env python3
"""Cache busting: stamp every local asset URL (?v=...) in web/index.html and web/js/*.js."""
import re
from datetime import datetime
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / 'web'
ver = datetime.now().strftime('%Y%m%d%H%M%S')
pat = re.compile(r'(\.(?:js|css))\?v=[0-9A-Za-z]+')

for f in [WEB / 'index.html', *sorted((WEB / 'js').glob('*.js'))]:
    old = f.read_text(encoding='utf-8')
    new = pat.sub(lambda m: f'{m.group(1)}?v={ver}', old)
    if new != old:
        f.write_text(new, encoding='utf-8')

print(ver)
