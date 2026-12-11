// ==UserScript==
// @name         Bilibili 直播首页 恢复旧版
// @namespace    https://github.com/ayakawachina-sudo/bilibili-live-web-return
// @version      1.0.1
// @description  自动把 B 站直播首页切回旧版（new_ui=0），失败时回退到 2021 版首页；旧版页提供深色主题与“恢复新版”入口
// @author       ayakawachina-sudo
// @match        https://live.bilibili.com/*
// @updateURL    https://raw.githubusercontent.com/ayakawachina-sudo/bilibili-live-web-return/main/bilibili-live-web-return.user.js
// @downloadURL  https://raw.githubusercontent.com/ayakawachina-sudo/bilibili-live-web-return/main/bilibili-live-web-return.user.js
// @supportURL   https://github.com/ayakawachina-sudo/bilibili-live-web-return/issues
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * 背景（2026-12-11 起 B 站直播首页换成新版）：
 *   首页 HTML 里有灰度开关 window.FENICE = { new_ui: 2, versionChange: true, ... }
 *   新版前端包里还留着"切回旧版"的原始代码：
 *     await n({ new_ui: 0, platform: "web" }); location.reload();
 *   其中 n 指向 POST https://api.live.bilibili.com/xlive/web-interface/v1/index/setUserFeat
 *   这个接口现在仍然可用（未登录访问返回 {"code":-101,"message":"账号未登录"}），
 *   只是页面上的按钮被删掉了。所以本脚本做的事就是：把那个按钮的逻辑重新接上。
 *
 * 行为：
 *   1. 只在直播首页（/ 或 /index.html）和旧版兜底页（/nepgear）生效；
 *   2. 首页、已登录、当前是新版（new_ui >= 2）时，自动调一次接口切到旧版并刷新；
 *   3. 切换成功后服务端按账号记住，之后不再重复调用（本地也留了 10 分钟防抖）；
 *   4. 接口失败 → 右下角提示，并自动回退到 /nepgear（30 分钟最多一次，避免死循环）；
 *   5. 旧版首页上注入深色主题，并提供一个“恢复新版”按钮（调 new_ui=2 切回去）；
 *   6. 未登录不切换（接口本来就要求登录）。
 */

(function () {
  'use strict';

  /* ------------------------- 可调参数 ------------------------- */

  const STORE_KEY = 'blive-old-home:v1';   // 本地状态
  const DARK_THEME = true;                 // 旧版页是否注入深色主题
  const RETRY_GAP = 10 * 60 * 1000;        // 两次切换尝试的最小间隔（防抖 / 防循环）
  const FALLBACK_GAP = 30 * 60 * 1000;     // 两次回退跳转的最小间隔
  const FALLBACK_DELAY = 2000;             // 提示后多久跳回退页

  const API = 'https://api.live.bilibili.com/xlive/web-interface/v1/index/setUserFeat';
  const FALLBACK_URL = 'https://live.bilibili.com/nepgear';

  const PATH = location.pathname;
  const IS_HOME = PATH === '/' || PATH === '/index.html';
  const IS_NEPGEAR = PATH === '/nepgear';
  if (!IS_HOME && !IS_NEPGEAR) return;

  /* ------------------------- 小工具 ------------------------- */

  function log() {
    try {
      const args = Array.prototype.slice.call(arguments);
      console.log.apply(console, ['[直播旧版首页]'].concat(args));
    } catch (e) { /* 忽略 */ }
  }

  function getCookie(name) {
    const m = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/([.*+?^${}()|[\]\\])/g, '\\$1') + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }

  function isLoggedIn() {
    // DedeUserID：登录后才有；bili_jct：POST 接口需要的 csrf
    return !!getCookie('DedeUserID') && !!getCookie('bili_jct');
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const obj = raw ? JSON.parse(raw) : null;
      return obj && typeof obj === 'object' ? obj : {};
    } catch (e) {
      return {};
    }
  }

  function saveState(next) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(next)); } catch (e) { /* 忽略 */ }
  }

  function clearState() {
    try { localStorage.removeItem(STORE_KEY); } catch (e) { /* 忽略 */ }
  }

  function ready(fn) {
    if (document.body) { fn(); return; }
    document.addEventListener('DOMContentLoaded', function () { fn(); }, { once: true });
  }

  /* ------------------------- 接口 ------------------------- */

  async function setUserFeat(newUi) {
    const jct = getCookie('bili_jct');
    const url = API + '?csrf=' + encodeURIComponent(jct);
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        new_ui: newUi,
        platform: 'web',
        csrf: jct,
        csrf_token: jct
      })
    });
    return await res.json();
  }

  function failMessage(res) {
    if (!res) return '未知错误';
    const msg = res.message || res.msg || '';
    const code = typeof res.code === 'number' ? '（' + res.code + '）' : '';
    return (msg || '接口返回异常') + code;
  }

  /* ------------------------- 提示条 / 按钮 ------------------------- */

  // 挂在 <html> 上，避免被深色主题的 body 滤镜二次反色
  let uiRoot = null;
  function getUiRoot() {
    if (uiRoot && uiRoot.isConnected) return uiRoot;
    uiRoot = document.createElement('div');
    uiRoot.id = 'blive-old-home-ui';
    uiRoot.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;display:flex;flex-direction:column;align-items:flex-end;gap:8px;';
    document.documentElement.appendChild(uiRoot);
    return uiRoot;
  }

  let toastTimer = 0;
  function toast(text, ms) {
    const root = getUiRoot();
    let el = document.getElementById('blive-old-home-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'blive-old-home-toast';
      el.style.cssText = [
        'max-width:320px',
        'padding:10px 14px',
        'background:#1f1f1f',
        'color:#ffd9d9',
        'border:1px solid #4a2b2b',
        'border-radius:8px',
        'font:12px/1.6 "Microsoft YaHei",system-ui,sans-serif',
        'box-shadow:0 8px 24px rgba(0,0,0,.45)'
      ].join(';');
      root.appendChild(el);
    }
    el.textContent = text;
    el.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.style.display = 'none'; }, ms || 8000);
  }

  function mountRestoreButton() {
    const root = getUiRoot();
    let btn = document.getElementById('blive-old-home-restore');
    if (btn) return btn;

    btn = document.createElement('button');
    btn.id = 'blive-old-home-restore';
    btn.type = 'button';
    btn.textContent = '恢复新版';
    btn.title = '把账号的直播首页切回新版（new_ui=2）';
    btn.style.cssText = [
      'padding:6px 12px',
      'border:1px solid #3a3a3a',
      'border-radius:999px',
      'background:rgba(30,30,30,.86)',
      'color:#d8d8d8',
      'font:12px/1.4 "Microsoft YaHei",system-ui,sans-serif',
      'cursor:pointer',
      'backdrop-filter:blur(6px)',
      'box-shadow:0 4px 14px rgba(0,0,0,.35)'
    ].join(';');
    btn.addEventListener('mouseenter', function () { btn.style.background = 'rgba(50,50,50,.95)'; });
    btn.addEventListener('mouseleave', function () { btn.style.background = 'rgba(30,30,30,.86)'; });
    btn.addEventListener('click', async function () {
      btn.disabled = true;
      btn.textContent = '切换中…';
      try {
        const res = await setUserFeat(2);
        if (res && res.code === 0) {
          clearState();
          location.reload();
          return;
        }
        toast('恢复新版失败：' + failMessage(res));
      } catch (e) {
        toast('恢复新版失败：' + ((e && e.message) || '网络错误'));
      }
      btn.disabled = false;
      btn.textContent = '恢复新版';
    });
    root.appendChild(btn);
    return btn;
  }

  /* ------------------------- 深色主题 ------------------------- */

  // 旧版首页的 DOM 结构未知，用"整页反色 + 图片再反回来"的通用做法，
  // 好处是任何页面都能变暗，代价是配色会偏色，个别背景图可能看起来奇怪。
  function injectDarkTheme() {
    if (document.getElementById('blive-old-home-dark')) return;
    const style = document.createElement('style');
    style.id = 'blive-old-home-dark';
    style.textContent = [
      'html { background:#101010 !important; }',
      'body {',
      '  filter: invert(0.90) hue-rotate(180deg) !important;',
      '  background:#fff !important;',
      '}',
      'body img, body video, body canvas, body iframe, body embed, body object,',
      'body [style*="background-image"], body [style*="background: url"], body [style*="background:url"] {',
      '  filter: invert(1) hue-rotate(180deg) !important;',
      '}',
      'body ::selection { background:#3a6df0 !important; color:#fff !important; }'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  /* ------------------------- 旧版页处理 ------------------------- */

  function handleOldPage() {
    ready(function () {
      if (DARK_THEME) injectDarkTheme();
      mountRestoreButton();
      log('已在旧版首页，注入深色主题与“恢复新版”按钮');
    });
  }

  /* ------------------------- 自动切换 ------------------------- */

  function handleFail(res) {
    const msg = failMessage(res);
    log('切换失败：' + msg);
    ready(function () {
      toast('切换旧版首页失败：' + msg + '，即将回退到 2021 版首页');
    });
    const st = loadState();
    if (Date.now() - (st.fallbackAt || 0) > FALLBACK_GAP) {
      saveState(Object.assign({}, st, { fallbackAt: Date.now() }));
      setTimeout(function () {
        location.replace(FALLBACK_URL);
      }, FALLBACK_DELAY);
    }
  }

  async function trySwitch() {
    if (!isLoggedIn()) {
      log('未登录，不切换');
      return;
    }
    const st = loadState();
    if (Date.now() - (st.lastAttempt || 0) < RETRY_GAP) {
      log('距上次尝试不足 ' + Math.round(RETRY_GAP / 60000) + ' 分钟，跳过');
      return;
    }
    saveState(Object.assign({}, st, { lastAttempt: Date.now() }));

    let res = null;
    try {
      res = await setUserFeat(0);
    } catch (e) {
      res = { code: -1, message: (e && e.message) || '网络错误' };
    }

    if (res && res.code === 0) {
      saveState(Object.assign({}, loadState(), { lastSuccess: Date.now() }));
      log('切换成功，刷新页面');
      location.reload();
      return;
    }
    handleFail(res);
  }

  /**
   * 读取页面灰度标记 new_ui。
   * 优先 window.FENICE；如果脚本处在隔离环境里读不到页面的 window，
   * 就退而解析 <script id="__FENICE__"> 的文本（DOM 是共享的，一定能读到）。
   */
  function readNewUi() {
    try {
      const f = window.FENICE;
      if (f && typeof f.new_ui === 'number') return { ui: f.new_ui, from: 'window.FENICE' };
    } catch (e) { /* 隔离环境 */ }
    try {
      const tag = document.getElementById('__FENICE__');
      const text = tag && tag.textContent;
      if (text) {
        const m = /"new_ui"\s*:\s*(\d+)/.exec(text);
        if (m) return { ui: Number(m[1]), from: '#__FENICE__' };
      }
    } catch (e) { /* 忽略 */ }
    return null;
  }

  function waitUi(cb) {
    let timer = null;
    let ticks = 0;
    const probe = function () {
      const got = readNewUi();
      if (!got) return false;
      if (timer) clearInterval(timer);
      cb(got);
      return true;
    };
    if (probe()) return;
    timer = setInterval(function () {
      ticks += 1;
      if (probe()) return;
      if (ticks > 60) {   // 3 秒还没读到就放弃
        clearInterval(timer);
        timer = null;
        cb(null);
      }
    }, 50);
  }

  /* ------------------------- 入口 ------------------------- */

  log('脚本启动', location.href, '登录=' + isLoggedIn());

  if (IS_NEPGEAR) {
    handleOldPage();
    return;
  }

  waitUi(function (got) {
    if (!got) {
      log('未能读取 new_ui（window.FENICE 与 #__FENICE__ 都不存在），跳过');
      ready(function () {
        toast('旧版脚本：未识别到页面版本标记，已跳过切换。请把控制台 [直播旧版首页] 日志发给作者');
      });
      return;
    }
    log('当前 new_ui = ' + got.ui + '（来源 ' + got.from + '）');

    if (got.ui <= 1) {
      handleOldPage();
      return;
    }

    // 上次接口明明返回成功，现在却还是新版 —— 说明接口没生效，别再空转
    const st = loadState();
    if (st.lastSuccess && Date.now() - st.lastSuccess < 24 * 60 * 60 * 1000) {
      log('上次切换成功但当前仍是新版，接口可能未生效');
      ready(function () {
        toast('上次切换接口返回成功，但页面仍是新版（可能被强制灰度），暂不重复尝试');
      });
      return;
    }

    trySwitch();
  });
})();
