"""
预览 FlowTask Mobile H5 页面
- 截图 5 个 TabBar 页面 + 登录页
- 使用 iPhone 14 移动端视口
"""
from playwright.sync_api import sync_playwright
import os

OUT_DIR = '/Users/devil/软件/FlowTask/.tmp-preview'
os.makedirs(OUT_DIR, exist_ok=True)

BASE = 'http://localhost:5175'
PAGES = [
    ('task', '/pages/task/index', '任务'),
    ('project', '/pages/project/index', '项目'),
    ('schedule', '/pages/schedule/index', '日程'),
    ('message', '/pages/message/index', '消息'),
    ('profile', '/pages/profile/index', '我的'),
    ('login', '/pages/login/index', '登录'),
]

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    context = browser.new_context(
        viewport={'width': 390, 'height': 844},
        device_scale_factor=3,
        is_mobile=True,
        has_touch=True,
    )
    page = context.new_page()

    for slug, path, name in PAGES:
        url = f'{BASE}{path}'
        print(f'Navigating: {name} -> {url}')
        try:
            page.goto(url, wait_until='networkidle', timeout=15000)
        except Exception as e:
            print(f'  warn: {e}')
        page.wait_for_timeout(800)
        out = os.path.join(OUT_DIR, f'{slug}.png')
        page.screenshot(path=out, full_page=False)
        print(f'  saved: {out}')

    browser.close()

print('\nAll screenshots saved to:', OUT_DIR)
