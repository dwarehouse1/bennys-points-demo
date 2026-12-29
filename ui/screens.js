/**
 * 市民用・スタッフ用の画面描画
 *
 * 車両やイベントの一覧、申請状況、履歴、ポイント管理画面を組み立てる。
 * 利用者区分と申請状態に応じて、表示するボタンを切り替える。
 */

import { LIMIT, SERVER_ID_PATTERN, hasReviewReason, historyTitle, orderFacts, searchText } from '../rules.js';
import {
  $,
  main,
  money,
  esc,
  rows,
  btn,
  empty,
  cost,
  requestStatus,
  displayDateTime,
  table,
  photo,
  carCell,
  amountField,
  area,
} from './components.js';

const LARGE_BALANCE = 1_000_000;
const VEHICLES_PER_PAGE = 4;
const COMPACT_NAME_LENGTH = 18;

/** 市民用・スタッフ用のメニューとアイコン */
const icons = {
  cars: 'M3 13l2-6h14l2 6v5H3zM3 13h18M6 15.5h2m8 0h2m-14 3V20m16-2v2',
  requests: 'M9 5H5v16h14V5h-4m-6-2h6v4H9zM8 12h8m-8 4h5',
  history: 'M3 5v5h5m-5 0a9 9 0 1 1 1.6 7M12 7v6l3 1',
  events: 'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16m-12 5h2m4 0h2',
  adjust: 'M4 5h16v14H4zM8 10h5m-2.5-2.5v5M14 15h3',
};
export const menus = {
  citizen: { cars: '車両交換', requests: '申請状況', history: 'ポイント履歴', events: '開催予定' },
  staff: {
    queue: '交換申請',
    adjust: 'ポイント管理',
    catalog: '交換車両',
    schedule: 'イベント',
    logs: '操作履歴',
  },
};
const tabIcon = { queue: 'requests', catalog: 'cars', schedule: 'events', logs: 'history' };

const heading = ({ section, tab }, action = '') =>
  `<div class="heading"><h1>${menus[section][tab]}</h1>${action}</div>`;

const warning = ({ home }) => (home.delivery ? '' : '<div class="notice">車両交換は現在休止中です。</div>');
const pager = ({ cursors, page }) => `<div class="pager">
  ${cursors.length ? btn('prev', '前へ') : ''}${page.next ? btn('next', '次へ') : ''}
</div>`;

/** 一覧の検索欄と並べ替え条件 */
function searchBar({ filters, tab }) {
  const { query, sort } = filters[tab] || {};
  const logs = tab === 'logs',
    people = logs || tab === 'queue';
  const label = logs ? '対象者名・車両名・内容' : people ? '申請者名・車両名' : '車両名';
  const points = logs ? '増減pt' : '必要pt';
  return `<form id="filters" role="search" autocomplete="off">
    <input type="search" name="query" aria-label="${label}" placeholder="${label}" value="${esc(query)}">
    <button type="submit">検索</button>
    ${btn('clear-filters', 'クリア', '', 'quiet')}
    <select name="sort" aria-label="並び順">
      <option value="default">${people ? '新しい順' : '登録順'}</option>
      <option value="asc" ${sort === 'asc' ? 'selected' : ''}>${points} 昇順</option>
      <option value="desc" ${sort === 'desc' ? 'selected' : ''}>${points} 降順</option>
    </select>
  </form>`;
}

/** 検索結果が空の場合のメッセージ判定 */
function noResults({ filters, tab }, fallback) {
  return filters[tab]?.query ? '該当するデータはありません' : fallback;
}

/** 掲載車両の絞り込みと必要ポイント順の並べ替え */
function visibleCars({ filters, tab, home }) {
  const { query, sort } = filters[tab] || {};
  const key = searchText(query);
  const cars = home.cars.filter((car) => searchText(car.name).includes(key));
  if (sort === 'asc' || sort === 'desc') {
    const direction = sort === 'asc' ? 1 : -1;
    cars.sort((a, b) => direction * (a.cost - b.cost) || a.id - b.id);
  }
  return cars;
}

/** 車両のページ分割（検索と並べ替えは全掲載車両が対象） */
export function vehiclePage(view) {
  const cars = visibleCars(view);
  const total = Math.max(1, Math.ceil(cars.length / VEHICLES_PER_PAGE));
  const index = Math.min(view.cursors.length + 1, total);
  const start = (index - 1) * VEHICLES_PER_PAGE;
  return {
    items: cars.slice(start, start + VEHICLES_PER_PAGE),
    index,
    total,
    next: index < total ? index + 1 : null,
  };
}

/** 車両一覧のページ送り */
function vehiclePager({ index, total }) {
  if (total <= 1) return '';
  return `<div class="vehicle-pager">
    ${btn('prev', '前へ', '', '', index === 1)}
    <span aria-live="polite">${index} / ${total}</span>
    ${btn('next', '次へ', '', '', index === total)}
  </div>`;
}

/** 車両交換・交換車両の一覧画面 */
function carsScreen(view) {
  const { home, tab, page } = view;
  const edit = tab === 'catalog';
  const requestsByCar = new Map(home.requests.map((request) => [request.carId, request]));
  const contents = page.items
    .map((car) => {
      const request = requestsByCar.get(car.id);
      const low = !edit && !request && home.balance < car.cost;
      const compact = Array.from(car.name).length > COMPACT_NAME_LENGTH;
      const action = edit
        ? btn('edit-car', '編集', car.id)
        : request
          ? requestStatus(request)
          : btn('apply', '申請', car.id, 'apply', low || !home.delivery);
      return `<article class="vehicle-card">
        ${photo(car.image, car.name)}
        <div class="vehicle-info${compact ? ' compact' : ''}">
          <h2 class="name">${esc(car.name)}</h2>
          <div class="vehicle-cost">${cost(car.cost)}${low ? '<small class="negative">残高不足</small>' : ''}</div>
          ${action}
        </div>
      </article>`;
    })
    .join('');
  return (
    heading(view, searchBar(view) + (edit ? btn('edit-car', '追加', '', 'primary') : '')) +
    (edit ? '' : warning(view)) +
    (contents ? `<div class="vehicle-grid">${contents}</div>` : empty(noResults(view, '交換車両はありません'))) +
    vehiclePager(page)
  );
}

/** 申請状況・交換申請の一覧画面 */
function requestsScreen(view) {
  const { home, page, tab } = view;
  const staff = tab === 'queue';
  const data = staff ? rows(page.items) : home.requests;
  const cars = !staff && new Map(home.cars.map((c) => [c.id, c]));
  const headers = ['車両', '申請日時', ...(staff ? ['申請者'] : []), 'ポイント', '状況', ''];
  const contents = data
    .map((r) => {
      const { ready, paid, insufficient } = orderFacts(r, home.balance);
      const low = !staff && insufficient;
      const action = staff
        ? (ready ? btn('unstock', '入庫取消', r.id) : btn('stock', '入庫', r.id, 'primary', !home.delivery)) +
          btn('reject', '却下', r.id, 'danger')
        : btn('detail', '詳細', r.id) +
          (ready ? btn('claim', '受取', r.id, 'primary', !home.delivery || low) : '');
      return `<tr>${carCell(staff ? r : { ...r, image: cars.get(r.carId)?.image })}
      <td>${displayDateTime(r.created)}</td>
      ${staff ? '<td>' + esc(r.citizenName || '氏名未登録') + '</td>' : ''}
      <td class="right">${cost(r.cost)}${low ? '<small class="negative">残高不足</small>' : !paid ? '<small class="sub">未決済</small>' : ''}</td>
      <td class="center">${requestStatus(r)}</td>
      <td class="center act"><div class="request-actions">${action}</div></td></tr>`;
    })
    .join('');
  return (
    heading(view, staff ? searchBar(view) : '') +
    warning(view) +
    table(staff ? 'orders queue' : 'orders', headers, contents, noResults(view, '申請はありません')) +
    (staff ? pager(view) : '')
  );
}

/** 開催予定・イベントの一覧画面 */
function eventsScreen(view) {
  const { home, tab } = view;
  const edit = tab === 'schedule';
  const events = home.events.filter((e) => edit || !home.now || e.starts >= home.now);
  return (
    heading(view, edit ? btn('edit-event', '追加', '', 'primary') : '') +
    (events
      .map(
        (e) => `<article class="event">
      ${e.image ? photo(e.image, e.title) : ''}
      <div class="flex">${displayDateTime(e.starts)}
      <h3>${esc(e.title)}</h3><p>${esc(e.body)}</p></div>
      ${edit ? btn('edit-event', '編集', e.id) : ''}
    </article>`
      )
      .join('') || empty(edit ? 'イベントはありません' : '開催予定はありません'))
  );
}

/** ポイント履歴・操作履歴の一覧画面 */
function historyScreen(view) {
  const { page, tab } = view;
  const all = tab === 'logs';
  const contents = rows(page.items)
    .map((r) => {
      const title = historyTitle(r);
      const delta = r.delta === 0 ? '—' : `${r.delta > 0 ? '+' : ''}${money(r.delta)} pt`;
      return `<tr><td>${displayDateTime(r.at)}</td>
      ${all ? '<td>' + esc(r.citizenName || '—') + '</td>' : ''}
      <td class="reason">${esc(title)}${r.carName ? '<small>' + esc(r.carName) + '</small>' : ''}${hasReviewReason(r.kind) ? '<small>' + esc(r.reason) + '</small>' : ''}</td>
      <td class="right num ${r.delta > 0 ? 'positive' : r.delta < 0 ? 'negative' : 'sub'}">${delta}</td></tr>`;
    })
    .join('');
  return (
    heading(view, all ? searchBar(view) : '') +
    table(
      'history ' + (all ? 'full' : ''),
      all ? ['日時', '対象者', '内容', '増減'] : ['日時', '内容', '増減'],
      contents,
      noResults(view, '履歴はありません')
    ) +
    pager(view)
  );
}

/** ポイント管理画面 */
function adjustScreen(view) {
  const { lastReason, demoServerId } = view;
  return (
    heading(view) +
    `<form id="adjust" autocomplete="off" class="form">
      <label>ID<input name="serverId" required type="text" inputmode="numeric" pattern="${SERVER_ID_PATTERN}" value="${esc(lastReason ? '' : demoServerId)}"></label>
      <div class="inline"><label>区分<select name="sign"><option value="1">付与</option><option value="-1">消費</option></select></label>
        ${amountField('ポイント数（pt）', LIMIT.adjustmentPoints)}</div>
      ${area('理由', 'reason', LIMIT.reason, lastReason)}
      <div class="actions"><button type="submit" class="primary">確認</button></div>
    </form>`
  );
}

/** メニューごとの画面描画処理 */
const screens = {
  cars: carsScreen,
  requests: requestsScreen,
  events: eventsScreen,
  history: historyScreen,
  queue: requestsScreen,
  adjust: adjustScreen,
  catalog: carsScreen,
  schedule: eventsScreen,
  logs: historyScreen,
};

export function render(view) {
  const { home, section, tab } = view;
  // 残高は本人のもの。スタッフ画面で操作対象の市民の残高と混同させない。
  $('.card').hidden = section !== 'citizen';
  $('#balance').textContent = section === 'citizen' ? money(home.balance) : '';
  $('#balance').classList.toggle('long', home.balance >= LARGE_BALANCE);
  $('#mode').hidden = !home.staff;
  for (const choice of document.querySelectorAll('#mode button')) {
    choice.setAttribute('aria-pressed', String(choice.dataset.id === section));
  }
  $('nav').innerHTML = Object.entries(menus[section])
    .map(([id, label]) => {
      const count = id === 'requests' && home.requests.length;
      return `<button data-act="tab" data-id="${id}" ${id === tab ? 'aria-current="page"' : ''}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[tabIcon[id] || id]}"/></svg>
    <span>${label}</span>${count ? `<span class="count">${count}</span>` : ''}
  </button>`;
    })
    .join('');
  main.innerHTML = screens[tab](view);
  main.classList.toggle('vehicle-catalog', screens[tab] === carsScreen);
  main.scrollTop = 0;
}
