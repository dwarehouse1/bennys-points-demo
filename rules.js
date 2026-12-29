/**
 * 入力条件と申請状態の判定
 *
 * 入力上限を定義し、画像URLを検査する。
 * 申請状態と決済状況に応じて、受取時の消費額と取消・却下時の返還額を求める。
 */

/** 入力上限（文字数とポイント数） */
export const LIMIT = Object.freeze({
  serverIdDigits: 10,
  adjustmentPoints: 99_999_999,
  exchangePoints: 99_999_999,
  reason: 200,
  query: 60,
  carName: 60,
  model: 60,
  plate: 15,
  image: 2048,
  eventTitle: 100,
  eventBody: 1200,
  eventDateTime: 16,
});

export const SERVER_ID_PATTERN = `[0-9]{1,${LIMIT.serverIdDigits}}`;
export const SERVER_ID_ERROR = `IDは1以上、${LIMIT.serverIdDigits}桁以内の半角数字で入力してください。`;
export const IMAGE_URL_ERROR = `画像は有効なHTTPSのURLを${LIMIT.image}文字以内で入力してください。`;
export const REQUEST_CHANGED = '申請内容が変更されました。再確認してください。';
export const ERROR_CODE = Object.freeze({ requestConflict: 'REQUEST_CONFLICT' });
export const ORDER_STATUS = Object.freeze({ requested: 'requested', ready: 'ready' });

/** 申請の操作区分・再取得条件 */
const staffActions = new Set(['stock', 'unstock', 'reject']);
const citizenActions = new Set(['request', 'claim', 'cancel']);
export const isStaffAction = (action) => staffActions.has(action);
export const isCitizenAction = (action) => citizenActions.has(action);
export const hasReviewReason = (kind) => kind === 'reject' || kind === 'unstock';

export function needsRefresh(action, code) {
  return isCitizenAction(action) || (isStaffAction(action) && code === ERROR_CODE.requestConflict);
}

/** 申請一覧・確認ダイアログの表示判定と決済額 */
// 受取時精算の旧申請には、取消・却下時に返還するポイントがない。
export function orderFacts(order, balance) {
  const ready = order.status === ORDER_STATUS.ready;
  const pending = order.status === ORDER_STATUS.requested;
  const paid = Boolean(order.paid);
  const charge = paid ? 0 : order.cost;
  return {
    ready,
    pending,
    paid,
    charge,
    refund: paid ? order.cost : 0,
    insufficient: ready && !paid && balance < charge,
  };
}

/** ASCII制御文字の判定（空白より前の文字とDEL） */
const isAsciiControl = (char) => char < ' ' || char === '\u007f';

/** 画像URLの検証・正規化 */
export function imageUrl(raw) {
  if (typeof raw !== 'string') return '';
  // URLの正規化で消える空のポート指定や制御文字は、変換前に検査する。
  if (!/^https:\/\/[^:/?#@[\]]+(?::\d+)?(?:[/?#]|$)/i.test(raw)) return '';
  const chars = Array.from(raw);
  if (chars.length > LIMIT.image || chars.some(isAsciiControl) || /[\s\\<>"`]/.test(raw)) return '';

  try {
    const url = new URL(raw);
    if (url.username || url.password || url.hostname.includes(':')) return '';
    return url.href;
  } catch {
    return '';
  }
}

/** 検索語の正規化（半角・全角スペースを除去） */
export const searchText = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[ \u3000]/g, '');

/** 操作区分別の履歴表示名 */
export function historyTitle(r) {
  return (
    {
      stock: '入庫',
      request: '交換申請',
      claim: '車両受取',
      cancel: '申請取消',
      reject: '申請却下',
      unstock: '入庫取消',
      saveCar: r.reason?.startsWith('車両追加') ? '車両追加' : '車両更新',
      deleteCar: '車両削除',
    }[r.kind] || r.reason
  );
}
