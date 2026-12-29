/**
 * 確認ダイアログと操作の確定
 *
 * 確認画面に表示した内容をもとに、ポイントの増減や車両交換の処理を呼び出す。
 * 確認中に申請が更新された場合は、古い内容のまま確定できないようにする。
 */

import { LIMIT, SERVER_ID_PATTERN, SERVER_ID_ERROR, REQUEST_CHANGED, orderFacts } from '../rules.js';
import {
  $,
  dialog,
  esc,
  rows,
  money,
  btn,
  requestStatus,
  displayDateTime,
  photo,
  details,
  field,
  area,
  errorMessage,
  showToast,
} from './components.js';
import { createEditor } from './editor.js';

/** 開いているダイアログの確定処理と照合対象 */
export function createDialogs({ current, run, save, onAdjustment }) {
  let confirmAction;
  let inspected;
  const { editor, confirmDelete, clearImage } = createEditor({ current, modal, save });

  /** 確認・編集ダイアログの共通表示処理 */
  function modal(title, body, label, submit, options = {}) {
    dialog.classList.remove('zoom');
    inspected = options.order;
    confirmAction = submit;
    dialog.innerHTML = `<form id="modal" autocomplete="off">
    <h2 id="modal-title">${esc(title)}</h2>
    ${body}
    <div id="modal-error" role="alert"></div>
    <div class="actions">
      ${options.remove || ''}
      ${
        submit
          ? btn(options.backAct || 'cancel', options.back || 'キャンセル', '', 'quiet') +
            `<button type="submit" class="${options.style || 'primary'}">${esc(label)}</button>`
          : btn('cancel', '閉じる')
      }
    </div>
  </form>`;
    if (!dialog.open) dialog.showModal();
  }

  /** ポイント付与・消費の対象者照会 */
  function previewPoints(values) {
    const serverId = Number(values.serverId);
    if (!new RegExp(`^${SERVER_ID_PATTERN}$`).test(values.serverId) || serverId < 1) {
      return errorMessage(SERVER_ID_ERROR);
    }
    run(
      'previewAdjust',
      {
        serverId,
        delta: Number(values.sign) * Number(values.amount),
        reason: values.reason,
      },
      reviewPoints
    );
  }

  /** ポイント付与・消費の確認と確定処理 */
  function reviewPoints({ serverId, citizenName, delta, reason, confirmationId }) {
    const op = delta > 0 ? '付与' : '消費';
    modal(
      `ポイント${op}`,
      details([
        ['ID', serverId],
        ['氏名', citizenName],
        ['増減', `${delta > 0 ? '+' : ''}${money(delta)} pt`],
        ['理由', reason],
      ]),
      op,
      () =>
        run('adjust', { confirmationId }, (data, refreshError) => {
          onAdjustment(reason, data, refreshError);
          $('#adjust [name=serverId]')?.focus();
          showToast(refreshError || `ポイントを${op}しました。`, Boolean(refreshError));
        })
    );
  }

  /** ダイアログ終了時の確定処理の破棄 */
  dialog.addEventListener('close', () => {
    if (!dialog.open) reset();
  });

  /** 申請・入庫・受取ダイアログの車両表示 */
  function vehicleSummary(item) {
    const { home, section } = current();
    const car = section === 'citizen' && item.carId ? home.cars.find((c) => c.id === item.carId) : item;
    return `<div class="car-summary">${photo(car?.image, item.name, false)}<h3>${esc(item.name)}</h3></div>`;
  }

  /** 車両交換申請の確認と確定処理 */
  function reviewRequest(id) {
    const { home } = current();
    const car = home.cars.find((r) => r.id === id);
    const { name, model, cost } = car;
    const expectedBalance = home.balance;
    modal(
      '交換申請',
      vehicleSummary(car) +
        details([
          ['使用ポイント', money(cost) + ' pt'],
          ['申請後残高', money(expectedBalance - cost) + ' pt'],
        ]),
      '申請',
      () => save('request', { carId: id, name, model, cost, expectedBalance }, '申請しました'),
      { style: 'apply' }
    );
  }

  /** 申請詳細ダイアログ */
  function requestDetail(id) {
    const { home } = current();
    const req = home.requests.find((r) => r.id === id);
    if (!req) return;
    const { pending, paid } = orderFacts(req);
    modal(
      '申請詳細',
      vehicleSummary(req) +
        `<dl>
    <dt>申請日時</dt><dd>${displayDateTime(req.created)}</dd>
    <dt>${paid ? '支払済み' : '受取時に消費'}</dt><dd>${money(req.cost)} pt</dd>
    <dt>状況</dt><dd>${requestStatus(req)}</dd>
    ${pending ? '<dd class="pickup-note">車両の準備ができ次第、受取可能になります。</dd>' : ''}</dl>`,
      null,
      null,
      { order: { ...req, detail: true }, remove: pending ? btn('withdraw', '申請取消', id, 'danger') : '' }
    );
  }

  /** 本人による申請取消の確認と確定処理 */
  function reviewCancel(id) {
    const { home } = current();
    const req = home.requests.find((r) => r.id === id);
    if (!req) return;
    const { pending, refund } = orderFacts(req);
    if (!pending) return;
    modal(
      '申請取消',
      vehicleSummary(req) + details([['返還ポイント', money(refund) + ' pt']]),
      '取消',
      () => save('cancel', { id, revision: req.revision }, '申請を取り消しました'),
      { style: 'danger', order: req, back: '戻る', backAct: 'back-detail' }
    );
  }

  /** 車両受取の確定と未決済分の精算処理 */
  function reviewClaim(id) {
    const { home } = current();
    const req = home.requests.find((r) => r.id === id);
    if (!req) return;
    const payload = { id, revision: req.revision };
    const { paid, charge } = orderFacts(req);
    if (!paid) payload.expectedBalance = home.balance;
    const lines = paid
      ? [['支払済み', money(req.cost) + ' pt']]
      : [
          ['使用ポイント', money(req.cost) + ' pt'],
          ['受取後残高', money(home.balance - charge) + ' pt'],
        ];
    modal(
      '車両受取',
      vehicleSummary(req) + details(lines),
      '受取',
      () => save('claim', payload, '受け取りました'),
      { order: req }
    );
  }

  /** 車両入庫・譲渡承認の確認と確定処理 */
  function reviewStock(id) {
    const { page, demoServerId } = current();
    const req = rows(page.items).find((r) => r.id === id);
    modal(
      '車両入庫',
      vehicleSummary(req) +
        details([['申請者', req.citizenName || '氏名未登録']]) +
        field('車両ナンバー', 'plate', LIMIT.plate, demoServerId ? 'EVT' + String(id).padStart(4, '0') : ''),
      '譲渡承認',
      ({ plate }) => save('stock', { id, plate, revision: req.revision }, '入庫しました'),
      { order: req }
    );
  }

  /** 申請却下・入庫取消の理由入力と確定処理 */
  function reviewDecision(action, id) {
    const { page } = current();
    const req = rows(page.items).find((r) => r.id === id);
    const reject = action === 'reject';
    const lines = [['申請者', req.citizenName || '氏名未登録']];
    if (req.plate) lines.push(['車両ナンバー', req.plate]);
    if (reject) lines.push(['返還ポイント', money(orderFacts(req).refund) + ' pt']);
    else lines.push(['取消後の状況', '申請中']);
    modal(
      reject ? '申請却下' : '入庫取消',
      `<h3>${esc(req.name)}</h3>` + details(lines) + area('理由', 'reason', LIMIT.reason),
      reject ? '却下' : '入庫取消',
      ({ reason }) =>
        save(
          action,
          { id, revision: req.revision, expectedStatus: req.status, reason },
          reject ? '申請を却下しました' : '入庫を取り消しました'
        ),
      { style: 'danger', order: req, back: reject ? 'キャンセル' : '戻る' }
    );
  }

  /** 車両・イベント画像の拡大 */
  function zoom(button) {
    const img = button.querySelector('img');
    if (!img) return;
    inspected = confirmAction = null;
    dialog.classList.add('zoom');
    dialog.innerHTML = `<div class="bar"><h2 id="modal-title">${esc(img.alt)}</h2>${btn('cancel', '閉じる')}</div>
  ${photo(img.src, img.alt, false)}<div id="modal-error" role="alert"></div>`;
    dialog.showModal();
  }

  /** 申請の更新通知とダイアログの整合性確認 */
  function reconcile(opened, queue) {
    const { home, page } = current();
    if (!opened || !dialog.open || inspected !== opened) return;
    const updated = (queue ? rows(page.items) : home.requests).find((r) => r.id === opened.id);
    if (updated && opened.detail) requestDetail(updated.id);
    else if (!updated || opened.revision !== updated.revision) {
      dialog.close();
      showToast(REQUEST_CHANGED, true);
    } else if (queue && dialog.querySelector('[name="plate"]')) {
      // 入庫確認中のナンバーはそのまま、最新の掲載写真だけを差し替える。
      dialog.querySelector('.car-summary').outerHTML = vehicleSummary(updated);
    }
  }

  /** 確認内容と継続中の申請照合の破棄 */
  function reset() {
    confirmAction = inspected = null;
  }

  return {
    reset,
    reconcile,
    previewPoints,
    editor,
    confirmDelete,
    clearImage,
    zoom,
    reviewRequest,
    requestDetail,
    reviewClaim,
    reviewStock,
    reviewCancel,
    reviewDecision,
    get currentOrder() {
      return dialog.open ? inspected : null;
    },
    submit(values) {
      if (dialog.open && confirmAction) confirmAction(values);
    },
  };
}
