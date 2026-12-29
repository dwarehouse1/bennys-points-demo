/**
 * 操作要求の送信と応答管理
 *
 * ゲーム内では NUI 経由でサーバーに要求を送り、共有デモではタブ内で処理する。
 * 二重送信を防ぎ、前回の起動時に送った要求への応答を破棄する。
 */

import { needsRefresh } from './rules.js';
import { $, tablet, dialog, showToast, errorMessage } from './ui/components.js';

// サーバー側の連続受付制限（100 ms）が終わってから最新情報を取得する。
const RETRY_DELAY_MS = 150;

/** FiveMのNUIコールバック呼出処理 */
function post(route, body) {
  return fetch(`https://${GetParentResourceName()}/${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(body),
  });
}

/** 通信中の操作制御と端末の起動単位での応答管理 */
export function createApi({ demo, onStaffLoss, reloadTarget, applyReload, onIdle }) {
  let session = 0;
  let busy = false;

  /** 処理中の入力制御と二重送信防止 */
  function setBusy(value) {
    busy = value;
    tablet.setAttribute('aria-busy', String(value));
    // 照合中にIDや増減内容が書き換わると、確認した相手や金額を取り違える。
    const form = $('#adjust');
    if (form) for (const field of form.elements) field.disabled = value;
    for (const field of document.querySelectorAll('#filters button, #filters select')) field.disabled = value;
    if (dialog.open && dialog.querySelector('[type=submit]'))
      dialog.querySelector('[type=submit]').disabled = value;
  }

  /** 操作失敗時のダイアログ制御 */
  function operationError(action, message) {
    if (action === 'adjust') {
      dialog.close();
    }
    errorMessage(message);
  }

  /** 操作要求と権限喪失時の切替 */
  async function rpc(input) {
    const sid = session;
    const result = demo ? await demo.rpc(input) : await (await post('rpc', input)).json();
    if (sid === session && result.staff === false) onStaffLoss();
    return result;
  }

  /** 申請の競合・エラー発生時の一覧再取得 */
  async function reloadAfterError(sid, message) {
    dialog.close();
    showToast(message, true);
    if (!demo) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    if (sid !== session) return;
    const target = reloadTarget();
    const latest = await rpc(target);
    if (sid !== session) return;
    if (latest.ok) applyReload(target.action, latest.data);
    else showToast('一覧を取得できません。更新してください。', true);
  }

  /** 共通の処理受付・応答判定 */
  async function run(action, payload, onSuccess, background = false) {
    if (busy) return;
    // 前回の起動時に送った要求の応答を、開き直した画面に反映しないための識別子。
    const sid = session;
    try {
      setBusy(true);
      const field = dialog.open && dialog.querySelector('#modal-error');
      if (field) field.textContent = '';
      const result = await rpc({ action, ...payload });
      if (sid !== session) return;
      // 保存済みで一覧だけ取得できない場合も、送信済みの確認画面を閉じる。
      if (!result.ok && !result.committed) {
        const message = result.error || '処理を完了できませんでした。';
        if (needsRefresh(action, result.code)) {
          await reloadAfterError(sid, message);
        } else operationError(action, message);
        return;
      }
      if (!background) dialog.close();
      onSuccess(result.data, result.committed ? result.error : undefined);
    } catch {
      if (sid === session)
        operationError(action, '結果を取得できません。再操作の前に更新して履歴をご確認ください。');
    } finally {
      if (sid === session) {
        setBusy(false);
        onIdle();
      }
    }
  }

  /** 前回の起動中に送った要求の破棄と終了通知 */
  function invalidate() {
    session++;
  }
  function close() {
    if (demo) return demo.close();
    post('close', {}).catch(() => {});
  }
  return {
    run,
    invalidate,
    close,
    get busy() {
      return busy;
    },
    reset: () => setBusy(false),
  };
}
