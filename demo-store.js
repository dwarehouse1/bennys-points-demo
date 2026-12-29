/**
 * 共有デモのデータ管理
 *
 * 同じタブ内で市民とスタッフの操作結果を共有し、変更内容を sessionStorage に保存する。
 * ポイントの増減や車両交換は試用データにだけ反映する。
 */

import {
  LIMIT,
  ERROR_CODE,
  REQUEST_CHANGED,
  IMAGE_URL_ERROR,
  SERVER_ID_ERROR,
  ORDER_STATUS,
  isCitizenAction,
  hasReviewReason,
  searchText,
  imageUrl,
  historyTitle,
  orderFacts,
} from './rules.js';
import { existing, vehicleOptions } from './demo-catalog.js';

/** 市民・ログインID・スタッフの試用データ */
const citizen = { citizenid: 'AN10482', citizenName: '青山 凪' };
export const serverId = 20;
const clerk = { staffId: 'STAFF01', staffName: '高瀬 玲' };

/** 日本時間の日時変換とサンプル日時の生成 */
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const JST_OFFSET_MS = 9 * HOUR_MS;
const dateJST = (ms = Date.now()) => new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ');
const onDay = (offset, time) => dateJST(Date.now() + DAY_MS * offset).slice(0, 10) + ' ' + time;

/** 一覧の表示件数とタブ内の操作状態 */
const PAGE_SIZE = 30;
let cars, requests, ledger, events, ids, balance;
// 確認中の取引は保存しない。初期化後にも同じ確認番号を再利用しない。
let adjustment,
  serial = 0;

/** 必須文字列とポイント数の共通検証 */
function check(ok, message, code) {
  if (ok) return;
  const error = new Error(message);
  if (code) error.code = code;
  throw error;
}

function text(value, max) {
  const s = typeof value === 'string' ? value.trim() : '';
  check(s && Array.from(s).length <= max && !s.includes('\0'), '未入力または文字数の上限を超えています。');
  return s;
}

function amount(n, max) {
  check(
    Number.isInteger(n) && n > 0 && n <= max,
    `ポイント数は1～${max.toLocaleString('ja-JP')}の整数で入力してください。`
  );
  return n;
}

/** 操作履歴への記録 */
function log(kind, reason, fields, at = dateJST()) {
  ledger.unshift({
    id: ++ids.log,
    kind,
    reason,
    at,
    delta: 0,
    actorId: isCitizenAction(kind) ? citizen.citizenid : clerk.staffId,
    ...fields,
  });
}

/** ポイント付与・消費と履歴登録 */
function changeBalance(delta, reason, at) {
  check(balance + delta >= 0, 'イベントポイントが不足しています。');
  balance += delta;
  log('adjust', reason, { ...clerk, ...citizen, delta }, at);
}

/** 車両交換申請の登録とポイント消費 */
function apply(car, at = dateJST()) {
  check(balance >= car.cost, 'イベントポイントが不足しています。');
  check(!requests.some((row) => row.carId === car.id), 'この車種はすでに申請済みです。');
  const { id: carId, name, model, cost } = car;
  const order = {
    id: ++ids.request,
    ...citizen,
    carId,
    name,
    model,
    cost,
    status: ORDER_STATUS.requested,
    created: at,
    paid: 1,
    revision: 0,
  };
  requests.unshift(order);
  balance -= cost;
  log('request', '車両交換申請', { ...citizen, requestId: order.id, carName: name, delta: -cost }, at);
  return order;
}

/** 車両ナンバーの重複判定と入庫登録 */
function stock(row, plate, at) {
  check(row.status === ORDER_STATUS.requested, 'この申請はすでに処理されています。');
  check(!requests.some((r) => r.plate === plate), 'この車両は別の申請に割り当て済みです。');
  Object.assign(row, clerk, { plate, status: ORDER_STATUS.ready, revision: row.revision + 1 });
  log('stock', '入庫・譲渡承認', { ...citizen, ...clerk, requestId: row.id, carName: row.name, plate }, at);
}

/** 車両受取と未決済申請のポイント精算 */
function claim(row, at) {
  check(row.status === ORDER_STATUS.ready, 'この申請は受取可能な状態ではありません。');
  const { charge } = orderFacts(row);
  check(balance >= charge, 'イベントポイントが不足しています。');
  balance -= charge;
  requests = requests.filter((r) => r.id !== row.id);
  log(
    'claim',
    '車両受取',
    { ...citizen, ...clerk, requestId: row.id, carName: row.name, plate: row.plate, delta: -charge },
    at
  );
}

/** 申請の状態・更新番号の照合と取消・却下時の返還処理 */
function changeRequest(payload) {
  const { action, id, revision, expectedStatus, expectedBalance } = payload;
  const row = requests.find((r) => r.id === id);
  check(row, '申請が見つかりません。');
  check(row.revision === revision, REQUEST_CHANGED, ERROR_CODE.requestConflict);
  if (action === 'claim') {
    if (!row.paid) check(balance === expectedBalance, 'ポイント残高が変更されました。再確認してください。');
    return claim(row);
  }
  // Luaと同じく半角英小文字だけを変換し、入力より長いナンバーを作らない。
  if (action === 'stock')
    return stock(
      row,
      text(payload.plate, LIMIT.plate).replace(/[a-z]/g, (c) => c.toUpperCase())
    );
  const cancel = action === 'cancel';
  const reason = cancel ? '交換申請取消' : text(payload.reason, LIMIT.reason);
  const entry = { ...citizen, ...(!cancel ? clerk : {}), requestId: id, carName: row.name, plate: row.plate };
  if (action === 'unstock') {
    check(row.status === ORDER_STATUS.ready, '入庫済みの申請が見つかりません。');
    Object.assign(row, {
      status: ORDER_STATUS.requested,
      revision: revision + 1,
      plate: null,
      staffId: null,
      staffName: null,
    });
  } else {
    if (cancel) check(row.status === ORDER_STATUS.requested, 'この申請は取り消せません。');
    else check(row.status === expectedStatus, REQUEST_CHANGED, ERROR_CODE.requestConflict);
    requests = requests.filter((r) => r.id !== id);
    entry.delta = orderFacts(row).refund;
    balance += entry.delta;
  }
  log(action, reason, entry);
}

/** 登録画像URLの検証・維持・解除 */
function imageField(value, previous) {
  const image = String(value ?? previous ?? '').trim();
  if (!image) return '';
  check(imageUrl(image), IMAGE_URL_ERROR);
  return image;
}

/** 交換車両の登録・変更・削除 */
function editCar(payload) {
  const { id, action } = payload;
  const previous = cars.find((c) => c.id === id);
  const remove = action === 'deleteCar';
  check(previous || (!remove && id == null), 'この車両はすでに削除されています。');
  const model = remove ? previous.model : text(payload.model, LIMIT.model).toLowerCase();
  check(
    previous?.model === model || vehicleOptions.some((c) => c.model === model),
    '車種を選び直してください。'
  );
  if (previous && (remove || model !== previous.model)) {
    check(!requests.some((r) => r.carId === id), '未完了の申請があるため、車種の変更や削除はできません。');
  }
  if (remove) {
    cars = cars.filter((c) => c.id !== id);
    log(action, '車両削除 ' + model, { ...clerk, carName: previous.name });
    return;
  }
  check(!cars.some((c) => c.model === model && c.id !== id), 'この車種はすでに登録されています。');
  const name = text(payload.name, LIMIT.carName);
  const cost = amount(payload.cost, LIMIT.exchangePoints);
  const image = imageField(payload.image, previous?.image);
  const data = { name, model, cost, image };
  if (previous) Object.assign(previous, data);
  else cars.push({ id: ++ids.car, ...data });
  log(action, (previous ? '車両更新 ' : '車両追加 ') + model + ' ' + cost + 'pt', { ...clerk, carName: name });
}

/** イベントの登録・変更・削除 */
function editEvent(payload) {
  const { id, action } = payload;
  const old = events.find((e) => e.id === id);
  if (action === 'deleteEvent') {
    check(old, 'このイベントはすでに削除されています。');
    events = events.filter((e) => e.id !== id);
    log(action, 'イベント削除 ' + old.title, clerk);
    return;
  }
  check(old || id == null, 'このイベントはすでに削除されています。');
  const title = text(payload.title, LIMIT.eventTitle);
  const body = text(payload.body, LIMIT.eventBody);
  const starts = text(payload.starts, LIMIT.eventDateTime);
  const dt = Date.parse(starts.replace(' ', 'T') + ':00+09:00');
  check(
    starts >= '1000-01-01 00:00' && Number.isFinite(dt) && dateJST(dt).slice(0, LIMIT.eventDateTime) === starts,
    '開催日時を確認してください。'
  );
  const image = imageField(payload.image, old?.image);
  if (old) Object.assign(old, { title, starts, body, image });
  else events.push({ id: ++ids.event, title, starts, body, image });
  log(action, (old ? 'イベント更新 ' : 'イベント登録 ') + title, clerk);
}

/** タブレットの表示データ取得 */
export function home() {
  return {
    ...citizen,
    staff: true,
    delivery: true,
    balance,
    now: dateJST().slice(0, LIMIT.eventDateTime),
    cars,
    requests,
    events: [...events].sort((a, b) => a.starts.localeCompare(b.starts) || a.id - b.id),
  };
}

/** 申請・履歴の検索、並べ替え、ページ抽出 */
function page(rows, before, filter = {}, field) {
  const key = searchText(filter.query);
  const direction = filter.sort === 'asc' ? 1 : filter.sort === 'desc' ? -1 : 0;
  const rest = rows.filter((r) => {
    if (key) {
      const values = [r.citizenName, r.carName, r.name, historyTitle(r)];
      if (hasReviewReason(r.kind)) values.push(r.reason);
      if (!values.some((value) => searchText(value).includes(key))) return false;
    }
    if (before == null) return true;
    if (!direction) return r.id < before;
    return direction * (r[field] - before.points) > 0 || (r[field] === before.points && r.id < before.id);
  });
  if (direction) rest.sort((a, b) => direction * (a[field] - b[field]) || b.id - a.id);
  const items = rest.slice(0, PAGE_SIZE);
  if (rest.length <= PAGE_SIZE) return { items };
  const last = items.at(-1);
  return { items, next: direction ? { points: last[field], id: last.id } : last.id };
}

/** 交換申請一覧の取得と最新の掲載画像の反映 */
function queue(before, filter) {
  const result = page(requests, before, filter, 'cost');
  const images = new Map(cars.map((car) => [car.id, car.image]));
  result.items = result.items.map((row) => ({ ...row, image: images.get(row.carId) || '' }));
  return result;
}

/** ポイント付与・消費の確認番号発行 */
function previewAdjustment(payload) {
  adjustment = null;
  check(
    Number.isInteger(payload.serverId) &&
      payload.serverId > 0 &&
      payload.serverId <= 10 ** LIMIT.serverIdDigits - 1,
    SERVER_ID_ERROR
  );
  check(payload.serverId === serverId, '指定したIDはオフラインです。');
  check(typeof payload.delta === 'number', 'ポイント数を確認してください。');
  amount(Math.abs(payload.delta), LIMIT.adjustmentPoints);
  adjustment = {
    serverId,
    citizenName: citizen.citizenName,
    delta: payload.delta,
    reason: text(payload.reason, LIMIT.reason),
    confirmationId: ++serial,
  };
  return adjustment;
}

/** 確認済みポイント操作の実行 */
function confirmAdjustment(payload) {
  check(adjustment && adjustment.confirmationId === payload.confirmationId, '入力内容を再確認してください。');
  const { delta, reason } = adjustment;
  adjustment = null;
  changeBalance(delta, reason);
}

export function discardAdjustment() {
  adjustment = null;
}

/** 画面からの要求に応じたデモ処理の振り分け */
function process(payload) {
  const { action, before } = payload;
  switch (action) {
    case 'home':
      break;
    case 'vehicleOptions':
      return vehicleOptions;
    case 'queue':
      return queue(before, payload);
    case 'history':
      if (payload.all) return page(ledger, before, payload, 'delta');
      return {
        ...page(
          ledger.filter((row) => row.delta !== 0),
          before
        ),
        balance,
        ...(payload.includeRequests && { requests }),
      };
    case 'request': {
      const car = cars.find((c) => c.id === payload.carId);
      check(
        car && car.cost === payload.cost && car.name === payload.name && car.model === payload.model,
        '車両情報が変更されました。再確認してください。'
      );
      check(balance === payload.expectedBalance, 'ポイント残高が変更されました。再確認してください。');
      apply(car);
      break;
    }
    case 'stock':
    case 'unstock':
    case 'reject':
      changeRequest(payload);
      return queue(undefined, payload.filter);
    case 'claim':
    case 'cancel':
      changeRequest(payload);
      break;
    case 'previewAdjust':
      return previewAdjustment(payload);
    case 'adjust':
      confirmAdjustment(payload);
      break;
    case 'saveCar':
    case 'deleteCar':
      editCar(payload);
      break;
    case 'saveEvent':
    case 'deleteEvent':
      editEvent(payload);
      break;
    default:
      throw new Error('この操作には対応していません。');
  }
  return home();
}

/** 共有デモの初期化 */
export function reset() {
  seed();
  persist();
}

const raceAward = 'Refloria Street Race 準優勝';

/** 試用データの初期化と取引例の生成 */
function seed() {
  adjustment = null;
  const initial = [
    [4, 200],
    [3, 300],
    [2, 150],
    [11, 450],
    [5, 100],
    [21, 540],
  ];
  cars = initial.map(([catalogId, cost], i) => {
    const { model, name, image } = vehicleOptions.find((car) => car.model === existing[catalogId]);
    return { id: i + 1, model, name, cost, image };
  });
  events = [
    {
      id: 1,
      title: 'ドレスアップコンテスト',
      starts: onDay(3, '21:00'),
      image: cars[5].image,
      body: 'ベニーズ前駐車場に20時45分集合。\n参加車両は1人1台。入賞者にはイベントポイントを進呈します。',
    },
    {
      id: 2,
      title: '街なかかくれんぼ',
      starts: onDay(6, '20:30'),
      body: '市役所前に集合。街に隠れたスタッフを制限時間内に探してください。徒歩で参加できます。',
    },
    {
      id: 3,
      title: 'ナイトドライブ交流会',
      starts: onDay(12, '22:00'),
      image: cars[3].image,
      body: 'べニーズを出発して海沿いを走ります。車種は自由です。終了後に展望台で集合写真を撮ります。',
    },
  ];
  ids = { event: events.length, car: cars.length, request: 0, log: 0 };
  requests = [];
  ledger = [];
  balance = 0;
  changeBalance(200, 'ドレスアップコンテスト 優勝', onDay(-26, '22:08:12'));
  changeBalance(50, '街なかかくれんぼ 参加賞', onDay(-21, '21:51:30'));
  const delivered = apply(cars[4], onDay(-19, '18:36:13'));
  stock(delivered, 'CAR001', onDay(-18, '19:03:30'));
  claim(delivered, onDay(-18, '19:26:20'));
  changeBalance(150, raceAward, onDay(-13, '23:46:29'));
  changeBalance(200, '街なかかくれんぼ 優勝', onDay(-7, '21:40:10'));
  changeBalance(250, 'ドレスアップコンテスト 優勝', onDay(-6, '21:20:10'));
  changeBalance(200, 'Refloria Street Race 優勝', onDay(-4, '22:50:10'));
  const reserved = apply(cars[1], onDay(-3, '20:35:10'));
  apply(cars[2], onDay(-2, '21:13:19'));
  stock(reserved, 'CAR002', onDay(-1, '17:48:05'));
}

const storeKey = 'bennysEventPoints';

/** タブ内の試用データ保存 */
function persist() {
  try {
    sessionStorage.setItem(storeKey, JSON.stringify({ cars, requests, ledger, events, ids, balance }));
  } catch {
    // 保存できない環境でも、タブを開いている間はメモリ上のデータで操作を続ける。
  }
}

/** タブ内の保存データ復元と未決済申請の引継ぎ */
try {
  const state = JSON.parse(sessionStorage.getItem(storeKey));
  if (Array.isArray(state?.cars) && state.ids && state.requests && state.ledger) {
    ({ cars, requests, ledger, events, ids, balance } = state);
    // すでに開いていたタブの未決済申請には、取消時にポイントを加算しない。
    for (const row of requests) {
      row.paid ??= 0;
      row.revision ??= 0;
    }
    const sample = ledger.find((r) => r.id === 6 && r.kind === 'adjust' && r.delta === 150);
    if (sample) sample.reason = raceAward;
  } else seed();
} catch {
  seed();
}

/** デモ処理の実行・保存と応答の生成 */
export async function rpc(payload) {
  try {
    const result = process(payload);
    persist();
    return { ok: true, data: JSON.parse(JSON.stringify(result)) };
  } catch (err) {
    return { ok: false, error: err.message, ...(err.code && { code: err.code }) };
  }
}
