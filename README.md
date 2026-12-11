# Bilibili 直播首页 恢复旧版（油猴脚本）

2026-12-11 B 站把网页版**直播首页**换成了新版，同时把「切回旧版」的入口删掉了。
这个脚本把被删掉的入口逻辑重新接回来：**打开首页自动切回旧版，切一次服务端记住**。

## 为什么这样能行

首页 HTML 里保留了灰度标记：

```js
window.FENICE = { new_ui: 2, resourceName: "home-next", versionChange: true, ... }
```

`new_ui: 2` 就是新版。而新版的前端包里，「切回旧版」的原始代码还在：

```js
async function i() {
  if (!t.isLogin) return
  await n({ new_ui: 0, platform: "web" })   // ← 切换旧版
  window.location.reload()
}
// n 即 POST https://api.live.bilibili.com/xlive/web-interface/v1/index/setUserFeat
```

这个接口**现在依然可用**（未登录访问会返回 `{"code":-101,"message":"账号未登录"}`），
只是页面上不再渲染按钮。脚本做的就是补上这一步。

## 行为

| 场景 | 脚本行为 |
| --- | --- |
| 首页、已登录、当前是**新版**（`new_ui >= 2`） | 自动 POST `{new_ui:0}` → 刷新 → 变成旧版 |
| 首页、**已登录但已经是旧版**（`new_ui <= 1`） | 不动页面，只注入深色主题 + 「恢复新版」按钮 |
| 首页、**未登录** | 什么都不做（接口本来就要求登录） |
| 接口失败（风控 / 接口下线 / 断网） | 右下角提示失败原因，2 秒后自动回退到 `live.bilibili.com/nepgear`（2021 版首页） |
| 已经是旧版，点「恢复新版」 | POST `{new_ui:2}` → 刷新 → 回到新版 |

防循环：

- 切换尝试之间至少间隔 **10 分钟**（`RETRY_GAP`）；
- 回退跳转之间至少间隔 **30 分钟**（`FALLBACK_GAP`）；
- 切换成功后设置是**服务端按账号记住**的，正常情况不会反复调用。

## 安装

1. 浏览器装 [Tampermonkey](https://www.tampermonkey.net/)；
2. 打开安装地址，点「安装」：

```
https://raw.githubusercontent.com/ayakawachina-sudo/bilibili-live-web-return/main/bilibili-live-web-return.user.js
```

3. 打开 <https://live.bilibili.com/>，登录状态下会自动切换并刷新一次；
4. 之后每次打开首页都会是旧版（服务端记住），不再重复请求。

## 可调参数

脚本开头有几个常量，改完保存即可：

```js
const DARK_THEME   = true;              // 旧版页是否注入深色主题
const RETRY_GAP    = 10 * 60 * 1000;    // 两次切换尝试的最小间隔
const FALLBACK_GAP = 30 * 60 * 1000;    // 两次回退跳转的最小间隔
const FALLBACK_URL = 'https://live.bilibili.com/nepgear';  // 回退页
```

想彻底关掉深色主题，把 `DARK_THEME` 改成 `false`。

## 已知限制

- **必须登录**：接口要求登录态，未登录脚本不会做任何事；
- **深色主题是通用方案**：「整页反色 + 图片再反色」，好处是任何旧版 DOM 都能变暗，
  代价是配色会偏色、少数用 CSS 背景图的区块可能看起来奇怪。如果某块显示异常，
  可以把 `DARK_THEME` 关掉，或者提 issue 给我选择器；
- **依赖接口存活**：如果 B 站哪天把 `setUserFeat` 也下线，脚本会自动回退到
  `nepgear`（2021 版首页），但那是很旧的页面；
- **仅桌面端**：按 1920 宽度设计，没有做窄屏适配。

## 文件

```
bilibili-live-web-return/
├─ bilibili-live-web-return.user.js   脚本本体
├─ README.md
└─ .gitignore
```

## 版本记录

### v1.0.1

- 版本标记检测更稳：`window.FENICE` 读不到时改为解析 `<script id="__FENICE__">` 的文本，
  应对脚本运行在隔离环境、拿不到页面 `window` 的情况；
- 启动即打印日志（`[直播旧版首页] 脚本启动 …`），「跑了但没动作」时有据可查；
- 跳过时不再静默：读不到版本标记会在右下角给出提示；
- 若上次接口返回成功、页面却仍是新版，会明确提示“可能被强制灰度”，不再无声空转。

### v1.0.0

- 首个版本：首页自动切旧版（服务端记忆）、失败提示 + 回退 nepgear、旧版深色主题、恢复新版按钮。
