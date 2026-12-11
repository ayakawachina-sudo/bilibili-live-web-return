# Bilibili 直播首页 跳回 2021 旧版（油猴脚本）

2026-12-11 B 站把网页版**直播首页**换成了新版，并且删掉了「切回旧版」的入口。
这个脚本让你打开直播首页时**自动跳到 B 站仍在服务的 2021 版首页**（`/nepgear`）。

## 为什么不是"切回 12/11 之前的首页"

那个版本已经拿不到了。我试过两条路，都被堵死：

**① 调用被删按钮背后的接口**（v1.x 的做法）

```js
POST https://api.live.bilibili.com/xlive/web-interface/v1/index/setUserFeat
     { "new_ui": 0, "platform": "web" }
```

接口确实还在（未登录访问返回 `{"code":-101,"message":"账号未登录"}`），登录后调用也返回
`code: 0`，但服务端下发的 HTML 里依然是 `window.FENICE = { "new_ui": 2, ... }` ——
**接受了参数，但不再生效**。

**② 在前端强制改灰度标记**

把 `window.FENICE.new_ui` 在页面启动前强制改成 `0` / `1`，截图对比：

| new_ui | 页面布局 |
| --- | --- |
| 2（正常） | 新版 |
| 0（强制） | 完全一样 |
| 1（强制） | 完全一样 |

说明旧版首页是**另一套前端构建**，已经不在下发的 bundle 里了，改参数没有任何作用。

所以只剩"2021 版首页"这一条还在服务的旧路。

## 行为

| 场景 | 脚本行为 |
| --- | --- |
| 打开 `live.bilibili.com/`（或 `/index.html`） | 立即 `location.replace('/nepgear')` |
| 落在 `/nepgear`（2021 版首页） | 注入深色主题 + 右下角「恢复新版」按钮 |
| 点「恢复新版」 | 本标签页记为"停留新版"并回到 `/`；关掉标签页重开又会回到旧版 |
| 5 秒内重复触发 | 不再重复跳转（防循环） |
| 直播间、分区页、番剧直播等 | 完全不处理 |

## 安装

1. 浏览器装 [Tampermonkey](https://www.tampermonkey.net/)；
2. 打开安装地址点「安装」：

```
https://raw.githubusercontent.com/ayakawachina-sudo/bilibili-live-web-return/main/bilibili-live-web-return.user.js
```

3. 打开 <https://live.bilibili.com/>，会自动跳到 2021 版首页。

## 可调参数

脚本开头的常量：

```js
const DARK_THEME = true;      // 2021 版页面是否注入深色主题，嫌难看就改 false
const OLD_HOME   = '/nepgear';
const LOOP_GAP   = 5000;      // 防循环间隔（毫秒）
```

## 已知限制

- **2021 版首页比较老**：部分新版才有的入口/玩法在这里没有，属于正常现象；
- **这是 B 站还留着的历史页面**，哪天被下线脚本就没得跳了（届时会停在首页，可以改装）；
- **深色主题是"整页反色 + 图片再反回"**的通用方案，2021 版页面配色会偏色，个别区块可能看着怪，
  关掉 `DARK_THEME` 即可恢复原生配色；
- **只有桌面端**：没有做窄屏适配。

## 文件

```
bilibili-live-web-return/
├─ bilibili-live-web-return.user.js   脚本本体
├─ README.md
└─ .gitignore
```

## 版本记录

### v2.0.0

- **改为直接跳转 2021 版首页 `/nepgear`**：`setUserFeat` 接口虽然返回成功但已不生效
  （前端强制改 `new_ui` 也不改变布局），确认旧版首页不再下发；
- 去掉接口调用、登录判断、失败提示等整套逻辑，脚本只剩"跳转 + 旧版页增强"；
- 「恢复新版」改为按标签页生效（`sessionStorage`），关掉标签页即恢复跳转。

### v1.0.1

- 版本标记检测兜底（读 `#__FENICE__`）、启动日志、跳过时可见提示。

### v1.0.0

- 尝试通过 `setUserFeat` 接口切回旧版首页。
