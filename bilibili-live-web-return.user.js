// ==UserScript==
// @name         Bilibili 直播首页 跳回 2021 旧版
// @namespace    https://github.com/ayakawachina-sudo/bilibili-live-web-return
// @version      2.0.0
// @description  打开 B 站直播首页时自动跳转到 2021 版首页（/nepgear）；2021 版页提供深色主题与“恢复新版”入口
// @author       ayakawachina-sudo
// @match        https://live.bilibili.com/*
// @updateURL    https://raw.githubusercontent.com/ayakawachina-sudo/bilibili-live-web-return/main/bilibili-live-web-return.user.js
// @downloadURL  https://raw.githubusercontent.com/ayakawachina-sudo/bilibili-live-web-return/main/bilibili-live-web-return.user.js
// @supportURL   https://github.com/ayakawachina-sudo/bilibili-live-web-return/issues
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * 背景（2026-12-11 B 站直播首页换新版）：
 *
 * v1.x 的做法是调用被删按钮背后的接口
 *   POST /xlive/web-interface/v1/index/setUserFeat  { new_ui: 0, platform: "web" }
 * 该接口现在仍返回 code: 0，但服务端照旧下发 window.FENICE.new_ui = 2，
 * 等于空壳；且强制把 window.FENICE.new_ui 改成 0/1 后页面布局完全不变，
 * 说明旧版首页是另一套前端构建，已经不再下发。
 *
 * 所以 v2 改成直接走 B 站仍在服务的 2021 版首页：https://live.bilibili.com/nepgear
 *
 * 行为：
 *   1. 只在直播首页（/ 或 /index.html）和 /nepgear 生效，直播间等页面完全不碰；
 *   2. 首页 → 立即 replace 到 /nepgear（5 秒防循环：刚跳转过就不再跳）；
 *   3. /nepgear → 注入深色主题（可关）+ 右下角“恢复新版”按钮；
 *   4. 点“恢复新版” → 本标签页记住“停留新版”，跳回首页；关掉标签页再打开又回到旧版。
 */

(function () {
  'use strict';

  /* ------------------------- 可调参数 ------------------------- */

  const DARK_THEME = true;                                  // 2021 版页面是否注入深色主题
  const OLD_HOME = '/nepgear';                              // 2021 版首页
  const NEW_HOME = '/';                                     // 新版首页（相对路径，保持在当前域名）
  const REDIRECT_KEY = 'blive-redirect-at:v2';              // localStorage：上次跳转时间（防循环）
  const BYPASS_KEY = 'blive-stay-new:v2';                   // sessionStorage：本标签页停留新版
  const LOOP_GAP = 5000;                                    // 5 秒内不重复跳转

  const PATH = location.pathname;
  const IS_HOME = PATH === '/' || PATH === '/index.html';
  const IS_OLD = PATH === '/nepgear';
  if (!IS_HOME && !IS_OLD) return;

  /* ------------------------- 小工具 ------------------------- */

  function log() {
    try {
      const args = Array.prototype.slice.call(arguments);
      console.log.apply(console, ['[直播旧版首页]'].concat(args));
    } catch (e) { /* 忽略 */ }
  }

  function ready(fn) {
    if (document.body) { fn(); return; }
    document.addEventListener('DOMContentLoaded', function () { fn(); }, { once: true });
  }

  function readLocal(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }

  function writeLocal(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* 忽略 */ }
  }

  function readSession(key) {
    try { return sessionStorage.getItem(key); } catch (e) { return null; }
  }

  function writeSession(key, value) {
    try { sessionStorage.setItem(key, value); } catch (e) { /* 忽略 */ }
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
        'color:#dcdcdc',
        'border:1px solid #3a3a3a',
        'border-radius:8px',
        'font:12px/1.6 "Microsoft YaHei",system-ui,sans-serif',
        'box-shadow:0 8px 24px rgba(0,0,0,.45)'
      ].join(';');
      root.appendChild(el);
    }
    el.textContent = text;
    el.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.style.display = 'none'; }, ms || 6000);
  }

  function mountRestoreButton() {
    const root = getUiRoot();
    if (document.getElementById('blive-old-home-restore')) return;

    const btn = document.createElement('button');
    btn.id = 'blive-old-home-restore';
    btn.type = 'button';
    btn.textContent = '恢复新版';
    btn.title = '本标签页回到新版首页（关闭标签页后重新打开仍会回到旧版）';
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
    btn.addEventListener('click', function () {
      writeSession(BYPASS_KEY, '1');   // 只在当前标签页生效
      log('本标签页切回新版首页');
      location.href = NEW_HOME;
    });
    root.appendChild(btn);
  }

  /* ------------------------- 深色主题 ------------------------- */

  // 2021 版页面的 DOM 结构不固定，用"整页反色 + 图片/视频再反回来"的通用做法：
  // 任何页面都能变暗，代价是配色会偏色。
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

  /* ------------------------- 入口 ------------------------- */

  log('脚本启动', location.href);

  if (IS_HOME) {
    if (readSession(BYPASS_KEY) === '1') {
      log('本标签页已选择停留新版，不再跳转');
      ready(function () { toast('本标签页停留新版；关闭标签页后重新打开会回到 2021 版', 8000); });
      return;
    }
    const last = Number(readLocal(REDIRECT_KEY) || 0);
    if (Date.now() - last < LOOP_GAP) {
      log('距上次跳转不足 ' + (LOOP_GAP / 1000) + ' 秒，跳过（防循环）');
      return;
    }
    writeLocal(REDIRECT_KEY, String(Date.now()));
    log('跳转到 2021 版首页 ' + OLD_HOME);
    location.replace(OLD_HOME);
    return;
  }

  // /nepgear：2021 版首页
  ready(function () {
    if (DARK_THEME) injectDarkTheme();
    mountRestoreButton();
    log('已在 2021 版首页，注入深色主题与“恢复新版”按钮');
  });
})();
