/**
 * 共通の画面部品と表示書式
 *
 * 表、入力欄、車両画像を組み立て、日時とポイント数の表示形式をそろえる。
 */

import { orderFacts, imageUrl } from '../rules.js';

/** タブレットの共通要素 */
export const $ = (selector) => document.querySelector(selector);
export const main = $('main');
export const dialog = $('dialog');
export const tablet = $('#tablet');
export const toast = $('#toast');

/** 数値・配列の整形とHTMLエスケープ */
export const money = (n) => Number(n).toLocaleString('ja-JP');
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c]
  );
export const rows = (v) => (Array.isArray(v) ? v : []);

const TABLET_HEIGHT_RATIO = 0.93;
const TABLET_WIDTH_RATIO = 0.95;

/** タブレットの表示倍率調整 */
export function fitTablet(demo) {
  if (document.body.hidden || tablet.hidden) return;
  const height = demo ? demo.availableHeight : window.innerHeight * TABLET_HEIGHT_RATIO;
  tablet.style.zoom = Math.min(
    (window.innerWidth * TABLET_WIDTH_RATIO) / tablet.offsetWidth,
    height / tablet.offsetHeight
  );
}

const ERROR_DURATION_MS = 7000;
const NOTICE_DURATION_MS = 3800;
let toastTimer;

/** 画面下部の一時通知 */
export function showToast(message, error = false) {
  clearTimeout(toastTimer);
  toast.hidden = false;
  toast.classList.toggle('error', error);
  toast.textContent = message;
  toastTimer = setTimeout(
    () => {
      toast.hidden = true;
    },
    error ? ERROR_DURATION_MS : NOTICE_DURATION_MS
  );
}

/** エラーの表示先判定 */
export function errorMessage(message) {
  const field = dialog.open && dialog.querySelector('#modal-error');
  if (field) field.textContent = message;
  else showToast(message, true);
}

/** 一覧画面の共通表示部品 */
export const btn = (act, name, id = '', style = '', disabled = false) =>
  `<button type="button" data-act="${act}" data-id="${esc(id)}" class="${style}" ${disabled ? 'disabled' : ''}>${esc(name)}</button>`;

export const empty = (s) => `<div class="empty">${esc(s)}</div>`;
export const cost = (n) => `<span class="num">${money(n)} <span>pt</span></span>`;

/** 申請状況の表示 */
export function requestStatus(request) {
  return orderFacts(request).ready
    ? '<span class="status ready">受取可能</span>'
    : '<span class="status pending">申請中</span>';
}

/** 日本時間の表示形式変換 */
export function displayDateTime(value) {
  const parts = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})(?::\d{2})?$/.exec(value);
  if (!parts) return '—';
  const [, year, month, day, clock] = parts;
  return `<time datetime="${year}-${month}-${day}T${clock}+09:00"><span>${year} ${month}/${day}</span> ${clock}</time>`;
}

/** 一覧表とデータ未登録時の表示 */
export const table = (cls, headers, content, noRows) =>
  content
    ? `<div class="list"><table class="${cls}"><thead><tr>${headers.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${content}</tbody></table></div>`
    : empty(noRows);

/** 画像・拡大ボタン・代替アイコンの表示 */
export function photo(raw, label, zoom = true) {
  const url = imageUrl(raw);
  const img = url
    ? `<img src="${esc(url)}" referrerpolicy="no-referrer" alt="${esc(label)}" loading="lazy">`
    : '';
  const missing =
    '<span class="missing" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M4 16l5-5 4 4 2-2 5 5"/><circle cx="16.5" cy="8.5" r="1.4"/></svg></span>';
  return url && zoom
    ? `<button type="button" class="photo" data-act="zoom" aria-label="${esc(label)}を拡大">${missing}${img}</button>`
    : `<div class="photo">${missing}${img}</div>`;
}

/** 画像読込失敗時の代替表示 */
export function handleImageError(e) {
  if (e.target.tagName !== 'IMG') return;
  if (e.target.parentElement?.tagName === 'BUTTON') e.target.parentElement.disabled = true;
  e.target.remove();
}

/** 車両写真と車名の表示欄 */
export const carCell = (car) =>
  `<td class="vehicle"><div>${photo(car.image, car.name)}<b class="name">${esc(car.name)}</b></div></td>`;

/** テキスト・複数行・ポイント数の入力部品 */
export const field = (title, key, max, value = '', attributes = '') =>
  `<label>${title}<input name="${key}" required data-limit="${max}" value="${esc(value)}" ${attributes}></label>`;
export const area = (title, key, max, value = '') =>
  `<label>${title}<textarea name="${key}" required data-limit="${max}">${esc(value)}</textarea></label>`;
export function amountField(label, max, value) {
  return field(label, 'amount', String(max).length, value, `type="number" min="1" max="${max}" step="1"`);
}

/** 確認項目と値の表示欄 */
export const details = (entries) =>
  `<dl>${entries.map(([label, value]) => `<dt>${label}</dt><dd>${esc(value)}</dd>`).join('')}</dl>`;
