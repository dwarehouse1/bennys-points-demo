/**
 * 共有デモの起動と利用者切替
 *
 * URLに応じて市民用またはスタッフ用の画面を開き、枠外に切替とリセットのボタンを置く。
 */

import { serverId, home, rpc, discardAdjustment, reset } from './demo-store.js';

const TABLET_MARGIN_PX = 38;

/** タブレット枠外の画面切替・リセット・再表示ボタン */
const tablet = document.getElementById('tablet');
const controls = document.createElement('div');
controls.id = 'preview-controls';
controls.setAttribute('role', 'group');
controls.setAttribute('aria-label', '画面操作');
controls.innerHTML = `
  <button id="reset" type="button">リセット</button>
  <div id="reset-confirm" hidden>
    <span>初期状態に戻しますか？</span>
    <button type="button" id="reset-cancel">キャンセル</button>
    <button type="button" id="reset-ok" class="danger">リセット</button>
  </div>`;
controls.prepend(document.getElementById('mode'));
const reopen = document.createElement('button');
reopen.textContent = 'タブレットを開く';
reopen.hidden = true;
tablet.before(controls, reopen);
const resetButton = document.getElementById('reset');
const confirmation = document.getElementById('reset-confirm');
const cancel = document.getElementById('reset-cancel');

/** リセット確認欄の表示切替 */
function toggleConfirm(show) {
  controls.classList.toggle('confirming', show);
  confirmation.hidden = !show;
  (show ? cancel : resetButton).focus();
}

/** リセットの確認・取消・確定処理 */
resetButton.addEventListener('click', () => toggleConfirm(true));
cancel.addEventListener('click', () => toggleConfirm(false));
document.getElementById('reset-ok').addEventListener('click', () => {
  toggleConfirm(false);
  reset();
  open();
});

/** Escキー・枠外クリックによるリセット確認の取消 */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !confirmation.hidden) {
    e.preventDefault();
    e.stopImmediatePropagation();
    toggleConfirm(false);
  }
});
document.addEventListener('pointerdown', (e) => {
  if (!confirmation.hidden && !controls.contains(e.target)) toggleConfirm(false);
});
reopen.addEventListener('click', open);

/** タブレットの起動・再表示 */
function open() {
  reopen.hidden = true;
  tablet.hidden = controls.hidden = false;
  window.postMessage({ type: 'open', data: home() }, '*');
}

/** 共通画面と共有デモの連携 */
window.bennyDemo = {
  serverId,

  /** URLに応じた市民用・スタッフ用の選択 */
  get view() {
    return location.hash === '#staff' ? 'staff' : 'citizen';
  },
  set view(name) {
    history.replaceState(null, '', '#' + name);
  },

  /** 操作欄を除いたタブレットの表示可能な高さ */
  get availableHeight() {
    return Math.max(1, window.innerHeight - controls.offsetHeight - TABLET_MARGIN_PX);
  },

  rpc,

  /** タブレットの終了と再表示ボタンへの切替 */
  close() {
    discardAdjustment();
    tablet.hidden = controls.hidden = true;
    reopen.hidden = document.body.hidden = false;
    reopen.focus();
  },
  open,
};
