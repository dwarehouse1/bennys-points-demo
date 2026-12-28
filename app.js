'use strict';

const demo = window.bennyDemo;
const $ = selector => document.querySelector(selector);
const main = $('main');
const dialog = $('dialog');
const tablet = $('#tablet');
const toast = $('#toast');
const money = n => Number(n).toLocaleString('ja-JP');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[c]));
const rows = v => Array.isArray(v) ? v : [];
const number = n => Number(n);
const icons = {
  cars: 'M3 13l2-6h14l2 6v5H3zM3 13h18M6 15.5h2m8 0h2m-14 3V20m16-2v2',
  requests: 'M9 5H5v16h14V5h-4m-6-2h6v4H9zM8 12h8m-8 4h5',
  history: 'M3 5v5h5m-5 0a9 9 0 1 1 1.6 7M12 7v6l3 1',
  events: 'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16m-12 5h2m4 0h2',
  adjust: 'M4 5h16v14H4zM8 10h5m-2.5-2.5v5M14 15h3'
};
const menus = {
  citizen: { cars:'車両交換', requests:'申請状況', history:'ポイント履歴', events:'開催予定' },
  staff: { queue:'交換申請', adjust:'ポイント管理', catalog:'交換車両', schedule:'イベント', logs:'操作履歴' }
};
const tabIcon = { queue:'requests', catalog:'cars', schedule:'events', logs:'history' };
let home, section, tab, page, cursors, session = 0, busy = false, toastTimer;
let confirmAction;
// 端末を開いている間だけ、確定した理由と各一覧の検索条件を保持する。
let lastReason = '', filters = {};
const staffActions = new Set(['stock','unstock','reject']);
let dirty = new Set(), refreshTimer, inspected;
// 端末内の配置を固定したまま、ゲーム画面に収まる倍率を求める。
function fitTablet() {
  if (document.body.hidden || tablet.hidden) return;
  const height = demo ? demo.availableHeight : window.innerHeight * 0.93;
  tablet.style.zoom = Math.min(window.innerWidth * 0.95 / tablet.offsetWidth, height / tablet.offsetHeight);
}
window.addEventListener('resize', fitTablet);

function setBusy(value) {
  busy = value;
  tablet.setAttribute('aria-busy', String(value));
  // 照合中にIDや増減内容が書き換わると、確認した相手や金額を取り違える。
  const form = $('#adjust');
  if (form) for (const field of form.elements) field.disabled = value;
  for (const field of document.querySelectorAll('#filters button, #filters select')) field.disabled = value;
  if (dialog.open && dialog.querySelector('[type=submit]')) dialog.querySelector('[type=submit]').disabled = value;
}
function showToast(message, error = false) {
  clearTimeout(toastTimer);
  toast.hidden = false;
  toast.classList.toggle('error', error);
  toast.textContent = message;
  toastTimer = setTimeout(() => { toast.hidden = true; }, error ? 7000 : 3800);
}
function errorMessage(message) {
  const field = dialog.open && dialog.querySelector('#modal-error');
  if (field) field.textContent = message;
  else showToast(message, true);
}
function operationError(action, message) {
  if (action === 'adjust') {
    confirmAction = null;
    dialog.close();
  }
  errorMessage(message);
}
function post(route, body) {
  return fetch(`https://${GetParentResourceName()}/${route}`, {
    method:'POST', headers:{ 'Content-Type':'application/json; charset=UTF-8' },
    body: JSON.stringify(body)
  });
}
function hide() {
  session++;
  clearTimeout(refreshTimer);
  dirty.clear();
  inspected = null;
  document.body.hidden = true;
  dialog.close();
  toast.hidden = true;
  home = page = confirmAction = null;
  lastReason = '';
  filters = {};
  main.replaceChildren();
}
function closeTablet() {
  hide();
  if (demo) return demo.close();
  post('close', {}).catch(() => {});
}

async function rpc(input) {
  const sid = session;
  const result = demo ? await demo.rpc(input) : await (await post('rpc', input)).json();
  if (sid === session && home?.staff && result.staff === false) {
    dialog.close();
    confirmAction = page = null;
    cursors = [];
    setHome({...home, staff:false});
  }
  return result;
}

// 状態の競合時は古い確認内容を破棄して最新の申請を表示する。
async function reloadAfterError(sid, message) {
  dialog.close();
  showToast(message, true);
  if (!demo) await new Promise(resolve => setTimeout(resolve, 150)); // サーバーの連続受付制限は100ms
  if (sid !== session) return;
  const staff = tab === 'queue';
  const latest = await rpc(staff ? {action:'queue', ...filters.queue} : {action:'home'});
  if (sid !== session) return;
  if (latest.ok) {
    if (staff) { page = latest.data; cursors=[]; render(); }
    else setHome(latest.data);
  }
  else showToast('一覧を取得できません。更新してください。', true);
}

// 閉じた端末の応答は次に開いた画面へ反映しない。
async function run(action, payload, onSuccess, background = false) {
  if (busy) return;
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
      if (['request','claim','cancel'].includes(action) ||
          (staffActions.has(action) && message === '申請内容が変更されました。再確認してください。')) {
        await reloadAfterError(sid, message);
      }
      else operationError(action, message);
      return;
    }
    if (!background) dialog.close();
    onSuccess(result.data, result.committed ? result.error : undefined);
  } catch {
    if (sid === session) operationError(action, '結果を取得できません。再操作の前に更新して履歴をご確認ください。');
  } finally {
    if (sid === session) { setBusy(false); scheduleRefresh(); }
  }
}
function setHome(data) {
  home = { ...data, cars:rows(data.cars), events:rows(data.events), requests:rows(data.requests) };

  if (!home.staff) {
    lastReason = '';
    delete filters.queue;
    delete filters.logs;
    delete filters.catalog;
  }
  if (!home.staff && section === 'staff') {
    section = 'citizen';
    tab = 'cars';
  }
  render();
}
function save(action, payload, message) {
  if (staffActions.has(action)) payload.filter = filters.queue || {};
  run(action, payload, (data, refreshError) => {
    if (refreshError) return showToast(refreshError, true);
    if (staffActions.has(action)) {
      page = data;
      cursors = [];
      render();
    } else {
      setHome(data);
    }
    showToast(message);
  });
}

function navigate(target, stack = [], filter = filters[target] || {}) {
  if (!Object.hasOwn(menus[section], target)) return;
  const show = data => {
    filters[target] = filter;
    tab = target;
    page = data;
    cursors = stack;
    if (target === 'history') home.balance = data.balance;
    render();
    main.focus();
  };
  if (['history','logs','queue'].includes(target)) {
    const action = target === 'queue' ? 'queue' : 'history';
    const payload = { ...filter, before: stack.at(-1) };
    if (action === 'history') payload.all = target === 'logs';
    run(action, payload, show);
  } else show(null);
}
function selectSection(next) {
  if (!home?.staff || !Object.hasOwn(menus, next) || next === section) return;
  const staff = next === 'staff';
  run(staff ? 'queue' : 'home', staff ? filters.queue || {} : {}, data => {
    section = next;
    tab = staff ? 'queue' : 'cars';
    cursors = [];
    page = staff ? data : null;
    if (staff) render();
    else setHome(data);
    if (demo) demo.view = next;
  });
}

const btn = (act, name, id = '', style = '', disabled = false) =>
  `<button type="button" data-act="${act}" data-id="${esc(id)}" class="${style}" ${disabled ? 'disabled' : ''}>${esc(name)}</button>`;
const heading = (action = '') => `<div class="heading"><h1>${menus[section][tab]}</h1>${action}</div>`;
const empty = s => `<div class="empty">${esc(s)}</div>`;
const cost = n => `<span class="num">${money(n)} <span>pt</span></span>`;
const warning = () => home.delivery ? '' : '<div class="notice">車両交換は現在休止中です。</div>';
const pager = () => `<div class="pager">
  ${cursors.length ? btn('prev','前へ') : ''}${page.next ? btn('next','次へ') : ''}
</div>`;
function requestStatus(request) {
  return request.status === 'ready'
    ? '<span class="status ready">受取可能</span>'
    : '<span class="status pending">申請中</span>';
}
// 変更通知をまとめ、表示中の一覧だけを再取得する。処理中に届いた分は完了後に実行。
function scheduleRefresh() {
  if (!home || busy || !dirty.size) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (!home || busy) return;
    const queue = section === 'staff' && tab === 'queue' && dirty.has('queue');
    const own = section === 'citizen' && dirty.has('home');
    dirty.clear();
    if (!queue && !own) return;
    const scroll = main.scrollTop;
    const opened = dialog.open && inspected;
    const action = queue ? 'queue' : tab === 'history' ? 'history' : 'home';
    const payload = { ...(queue && filters.queue), before:cursors.at(-1) };
    // 履歴のページは維持し、次に申請状況を開くときのために本人の申請も同時に更新する。
    if (action === 'history') payload.includeRequests = true;
    run(action, payload, data => {
      const draft = $('#filters'), active = document.activeElement;
      if (queue || action === 'history') {
        page = data;
        if (!queue) {
          home.balance = data.balance;
          home.requests = rows(data.requests);
        }
        render();
      } else setHome(data);
      if (draft && $('#filters')) {
        $('#filters').replaceWith(draft);
        if (draft.contains(active)) active.focus({preventScroll:true});
      }
      main.scrollTop = scroll;
      if (!opened || !dialog.open || inspected !== opened) return;
      const updated = (queue ? rows(page.items) : home.requests).find(r=>r.id===opened.id);
      if (updated && opened.detail) requestDetail(updated.id);
      else if (!updated || opened.revision !== updated.revision) {
        dialog.close();
        showToast('申請内容が変更されました。再確認してください。',true);
      } else if (queue && dialog.querySelector('[name="plate"]')) {
        // 入庫確認中のナンバーはそのまま、最新の掲載写真だけを差し替える。
        dialog.querySelector('.car-summary').outerHTML = vehicleSummary(updated);
      }
    }, true);
  }, 180);
}
// サーバーから受け取った日本時間を表示用に整形する。日時の比較・送信には元の値を使う。
function displayDateTime(value) {
  const parts = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2})(?::\d{2})?$/.exec(value);
  if (!parts) return '—';
  const [, year, month, day, clock] = parts;
  return `<time datetime="${year}-${month}-${day}T${clock}+09:00"><span>${year} ${month}/${day}</span> ${clock}</time>`;
}
const table = (cls, headers, content, noRows) => content ?
  `<div class="list"><table class="${cls}"><thead><tr>${headers.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${content}</tbody></table></div>` : empty(noRows);
function imageUrl(raw) {
  try {
    const url = new URL(raw);
    // URLの正規化で消える空のポート指定も、元の文字列で検査する。
    if (/^https:\/\/[^:/?#@\[\]]+(?::\d+)?(?:[/?#]|$)/i.test(raw) && !/[\s\x00-\x1f\x7f\\<>"`]/.test(raw) &&
        !url.username && !url.password &&
        !url.hostname.includes(':') && Array.from(raw).length<=2048) return url.href;
  } catch {}
  return '';
}
function photo(raw, label, zoom = true) {
  const url = imageUrl(raw);
  const img = url ? `<img src="${esc(url)}" referrerpolicy="no-referrer" alt="${esc(label)}" loading="lazy">` : '';
  const missing = '<span class="missing" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M4 16l5-5 4 4 2-2 5 5"/><circle cx="16.5" cy="8.5" r="1.4"/></svg></span>';
  return url && zoom ? `<button type="button" class="photo" data-act="zoom" aria-label="${esc(label)}を拡大">${missing}${img}</button>`
    : `<div class="photo">${missing}${img}</div>`;
}
document.addEventListener('error', e => {
  if (e.target.tagName !== 'IMG') return;
  if (e.target.parentElement?.tagName==='BUTTON') e.target.parentElement.disabled = true;
  e.target.remove();
}, true);
const carCell = car => `<td class="vehicle"><div>${photo(car.image,car.name)}<b class="name">${esc(car.name)}</b></div></td>`;
const searchText = s => String(s ?? '').toLowerCase().replace(/[ 　]/g,'');
function searchBar() {
  const {query, sort} = filters[tab] || {};
  const logs = tab === 'logs', people = logs || tab === 'queue';
  const label = logs ? '対象者名・車両名・内容' : people ? '申請者名・車両名' : '車両名';
  const points = logs ? '増減pt' : '必要pt';
  return `<form id="filters" role="search" autocomplete="off">
    <input type="search" name="query" aria-label="${label}" placeholder="${label}" value="${esc(query)}">
    <button type="submit">検索</button>
    ${btn('clear-filters','クリア','','quiet')}
    <select name="sort" aria-label="並び順">
      <option value="default">${people ? '新しい順' : '登録順'}</option>
      <option value="asc" ${sort==='asc'?'selected':''}>${points} 昇順</option>
      <option value="desc" ${sort==='desc'?'selected':''}>${points} 降順</option>
    </select>
  </form>`;
}
function searchList(form) {
  const {query,sort} = form.elements;
  const filter = {query:query.value.trim(),sort:sort.value};
  if (Array.from(filter.query).length > 60) return errorMessage('検索キーワードは60文字以内で入力してください。');
  toast.hidden = true;
  navigate(tab,[],filter);
}
function noResults(fallback) {
  return filters[tab]?.query ? '該当するデータはありません' : fallback;
}
function visibleCars() {
  const {query,sort} = filters[tab] || {};
  const key = searchText(query);
  const cars = home.cars.filter(car => searchText(car.name).includes(key));
  if (sort === 'asc' || sort === 'desc') {
    const direction = sort === 'asc' ? 1 : -1;
    cars.sort((a,b) => direction * (a.cost - b.cost) || a.id - b.id);
  }
  return cars;
}
function carsScreen(edit) {
  const activeCars = new Set(home.requests.map(r=>r.carId));
  const contents = visibleCars().map(car => {
    const pending = activeCars.has(car.id);
    const low = !edit && !pending && home.balance < car.cost;
    const button = edit ? btn('edit-car','編集',car.id)
      : btn('apply','申請',car.id,'apply',pending || low || !home.delivery);
    return `<tr>${carCell(car)}
      <td class="right">${cost(car.cost)}${low ? '<small class="negative">残高不足</small>' : ''}</td>
      <td class="center act">${button}</td></tr>`;
  }).join('');
  const headers = ['車両','必要ポイント',''];
  return heading(searchBar() + (edit ? btn('edit-car','追加','','primary') : '')) + (edit?'':warning()) +
    table('vehicles',headers,contents,noResults('交換車両はありません'));
}
function requestsScreen(staff) {
  const data = staff ? rows(page.items) : home.requests;
  const cars = !staff && new Map(home.cars.map(c=>[c.id,c]));
  const headers = ['車両','申請日時', ...(staff ? ['申請者'] : []), 'ポイント','状況',''];
  const contents = data.map(r => {
    const ready = r.status === 'ready';
    const low = !staff && ready && r.paid === 0 && home.balance < r.cost;
    const action = staff
      ? (ready ? btn('unstock','入庫取消',r.id) : btn('stock','入庫',r.id,'primary',!home.delivery)) +
        btn('reject','却下',r.id,'danger')
      : btn('detail','詳細',r.id) + (ready ? btn('claim','受取',r.id,'primary',!home.delivery || low) : '');
    return `<tr>${carCell(staff ? r : {...r,image:cars.get(r.carId)?.image})}
      <td>${displayDateTime(r.created)}</td>
      ${staff ? '<td>'+esc(r.citizenName || '氏名未登録')+'</td>' : ''}
      <td class="right">${cost(r.cost)}${low ? '<small class="negative">残高不足</small>' : r.paid===0 ? '<small class="sub">未決済</small>' : ''}</td>
      <td class="center">${requestStatus(r)}</td>
      <td class="center act"><div class="request-actions">${action}</div></td></tr>`;
  }).join('');
  return heading(staff ? searchBar() : '')+warning()+table(staff?'orders queue':'orders',headers,contents,noResults('申請はありません'))+(staff?pager():'');
}
function eventsScreen(edit) {
  const events=home.events.filter(e=>edit || !home.now || e.starts>=home.now);
  return heading(edit?btn('edit-event','追加','','primary'):'') +
    (events.map(e=>`<article class="event">
      ${e.image ? photo(e.image,e.title) : ''}
      <div class="flex">${displayDateTime(e.starts)}
      <h3>${esc(e.title)}</h3><p>${esc(e.body)}</p></div>
      ${edit ? btn('edit-event','編集',e.id) : ''}
    </article>`).join('') || empty(edit?'イベントはありません':'開催予定はありません'));
}
function historyTitle(r) {
  return ({stock:'入庫',request:'交換申請',claim:'車両受取',cancel:'申請取消',reject:'申請却下',unstock:'入庫取消',
    saveCar:r.reason?.startsWith('車両追加')?'車両追加':'車両更新',deleteCar:'車両削除'})[r.kind] || r.reason;
}
function historyScreen(all) {
  const contents=rows(page.items).map(r=>{
    const title = historyTitle(r);
    const delta = r.delta===0 ? '—' : `${r.delta>0?'+':''}${money(r.delta)} pt`;
    return `<tr><td>${displayDateTime(r.at)}</td>
      ${all ? '<td>'+esc(r.citizenName || '—')+'</td>' : ''}
      <td class="reason">${esc(title)}${r.carName?'<small>'+esc(r.carName)+'</small>':''}${['reject','unstock'].includes(r.kind)?'<small>'+esc(r.reason)+'</small>':''}</td>
      <td class="right num ${r.delta>0?'positive':r.delta<0?'negative':'sub'}">${delta}</td></tr>`;
  }).join('');
  return heading(all ? searchBar() : '')+table('history '+(all?'full':''),all?['日時','対象者','内容','増減']:['日時','内容','増減'],contents,noResults('履歴はありません'))+pager();
}
const field = (title, key, max, value = '', attributes = '') =>
  `<label>${title}<input name="${key}" required data-limit="${max}" value="${esc(value)}" ${attributes}></label>`;
const area = (title, key, max, value = '') =>
  `<label>${title}<textarea name="${key}" required data-limit="${max}">${esc(value)}</textarea></label>`;
const amountField = (label, value) => field(label,'amount',8,value,'type="number" min="1" max="99999999" step="1"');
function adjustScreen() {
  return heading() +
    `<form id="adjust" autocomplete="off" class="form">
      <label>ID<input name="serverId" required type="text" inputmode="numeric" pattern="[0-9]{1,10}" value="${esc(lastReason ? '' : demo?.serverId)}"></label>
      <div class="inline"><label>区分<select name="sign"><option value="1">付与</option><option value="-1">消費</option></select></label>
        ${amountField('ポイント数（pt）')}</div>
      ${area('理由','reason',200,lastReason)}
      <div class="actions"><button type="submit" class="primary">確認</button></div>
    </form>`;
}
function render() {
  // 残高は本人のもの。スタッフ画面で操作対象の市民の残高と混同させない。
  $('.card').hidden = section !== 'citizen';
  $('#balance').textContent = section === 'citizen' ? money(home.balance) : '';
  $('#balance').classList.toggle('long',home.balance >= 1000000);
  $('#mode').hidden = !home.staff;
  for (const choice of document.querySelectorAll('#mode button')) {
    choice.setAttribute('aria-pressed', String(choice.dataset.id === section));
  }
  $('nav').innerHTML = Object.entries(menus[section]).map(([id,label]) => {
    const count = id === 'requests' && home.requests.length;
    return `<button data-act="tab" data-id="${id}" ${id === tab ? 'aria-current="page"' : ''}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[tabIcon[id] || id]}"/></svg>
      <span>${label}</span>${count ? `<span class="count">${count}</span>` : ''}
    </button>`;
  }).join('');
  main.innerHTML = ({
    cars: () => carsScreen(false), requests: () => requestsScreen(false),
    events: () => eventsScreen(false), history: () => historyScreen(false),
    queue: () => requestsScreen(true), adjust: adjustScreen, catalog: () => carsScreen(true),
    schedule: () => eventsScreen(true), logs: () => historyScreen(true)
  })[tab]();
  main.scrollTop = 0;
}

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
      ${submit ? btn(options.backAct || 'cancel',options.back || 'キャンセル','','quiet') +
        `<button type="submit" class="${options.style || 'primary'}">${esc(label)}</button>`
        : btn('cancel','閉じる')}
    </div>
  </form>`;
  if (!dialog.open) dialog.showModal();
}
const details = entries => `<dl>${entries.map(([label,value]) => `<dt>${label}</dt><dd>${esc(value)}</dd>`).join('')}</dl>`;
function previewPoints(values) {
  const serverId = number(values.serverId);
  if (!/^[0-9]{1,10}$/.test(values.serverId) || serverId < 1) {
    return errorMessage('IDは1以上、10桁以内の半角数字で入力してください。');
  }
  run('previewAdjust', {
    serverId,
    delta: number(values.sign) * number(values.amount),
    reason: values.reason
  }, reviewPoints);
}
function reviewPoints({serverId, citizenName, delta, reason, confirmationId}) {
  const op = delta > 0 ? '付与' : '消費';
  modal(`ポイント${op}`,details([
    ['ID',serverId],['氏名',citizenName],['増減',`${delta > 0 ? '+' : ''}${money(delta)} pt`],['理由',reason]
  ]),op,() => run('adjust',{confirmationId},(data, refreshError) => {
    // 確定済みなら再取得の成否にかかわらず、権限のあるスタッフにだけ理由を引き継ぐ。
    if (home.staff) lastReason = reason;
    if (refreshError) render();
    else setHome(data);
    $('#adjust [name=serverId]')?.focus();
    showToast(refreshError || `ポイントを${op}しました。`, Boolean(refreshError));
  }));
}
// 検索は取得済みの候補だけで行う。選択肢の値には表示用配列の添字を使う。
function setupVehiclePicker(options, obj) {
  const search = $('#vehicle-search'), list = $('#vehicle-list'), name = dialog.querySelector('[name="name"]');
  const listed = new Set(home.cars.filter(car=>car.id !== obj.id).map(car=>car.model));
  const choices = rows(options).filter(car=>!listed.has(car.model))
    .sort((a,b)=>a.name.localeCompare(b.name,'ja') || a.brand.localeCompare(b.brand,'ja'));
  if (obj.id && !choices.some(car=>car.model === obj.model)) {
    choices.unshift({model:obj.model, name:obj.name, brand:'登録情報なし'});
  }
  const normalize = s => s.normalize('NFKC').toLowerCase();
  const labels = choices.map(car=>car.brand ? `${car.name}（${car.brand}）` : car.name);
  const keys = labels.map(normalize);
  const selection = () => list.value === '' ? null : choices[Number(list.value)];
  function filter(selected) {
    const words = normalize(search.value).trim().split(/\s+/);
    const items = document.createDocumentFragment();
    for (const [i, label] of labels.entries()) {
      if (words.every(word=>keys[i].includes(word))) items.append(new Option(label, String(i)));
    }
    list.replaceChildren(items);
    if (!list.length) {
      const empty = new Option(choices.length ? '該当する車種はありません' : '選択できる車種はありません','');
      empty.disabled = true;
      list.add(empty);
    }
    list.value = String(choices.findIndex(car=>car.model === selected));
    list.selectedOptions[0]?.scrollIntoView({block:'nearest'});
  }
  filter(obj.model);
  search.addEventListener('input',()=>filter(selection()?.model));
  search.addEventListener('keydown',event=>{
    if (event.isComposing || !['Enter','ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    list.focus();
  });
  const image = dialog.querySelector('[name="image"]');
  let imageEdited = false;
  image.addEventListener('input', () => { imageEdited = true; });
  list.addEventListener('change',()=>{
    const car = selection();
    if (!car) return;
    name.value = car.model === obj.model ? obj.name : car.name;
    // 別車種の写真を残さない。手入力と明示的な削除は車種を切り替えても維持する。
    if (!imageEdited) {
      image.value = (car.model === obj.model ? obj.image : car.image) || '';
      previewImage(image);
    }
  });
  return selection;
}
function editor(type,id,options) {
  const car=type==='car';
  const obj=(car?home.cars:home.events).find(v=>v.id===id)||{};
  let selectedVehicle;
  const fields=car
    ? `<div class="vehicle-picker">
         <label>車種<input id="vehicle-search" type="search" placeholder="車名・メーカーで検索"></label>
         <select id="vehicle-list" size="5" aria-label="車種の候補" required></select>
       </div>`
      +'<div class="fields">'+field('掲載名','name',60,obj.name)+amountField('必要ポイント（pt）',obj.cost)+'</div>'
    : field('イベント名','title',100,obj.title)
      +field('開催日時（日本時間）','starts',16,obj.starts?.replace(' ','T'),'type="datetime-local" step="60" min="1000-01-01T00:00" max="9999-12-31T23:59"')
      +area('内容','body',1200,obj.body);
  const body=fields+`<div class="edit-image"><div id="preview">${photo(obj.image,obj.name || obj.title || '',false)}</div>
    <div><label>画像URL<input name="image" type="url" data-limit="2048" placeholder="https://" value="${esc(obj.image)}"></label>
    <button type="button" class="image-delete" data-act="clear-image" ${obj.image?'':'disabled'}>画像を削除</button></div></div>`;
  modal((car?'車両':'イベント')+(id?'編集':'追加'),body,'保存',values=>{
    const args={id:obj.id,...values};
    if (args.image && !imageUrl(args.image)) return errorMessage('画像は有効なHTTPSのURLを2048文字以内で入力してください。');
    if(car){
      const selected = selectedVehicle();
      if (!selected) return errorMessage('車種を選択してください。');
      args.model=selected.model;
      args.cost=number(args.amount);
      delete args.amount;
    } else args.starts=args.starts.replace('T',' ');
    save(car?'saveCar':'saveEvent',args,'保存しました');
  },{remove:id?btn('delete-'+type,'削除',id,'danger'):''});
  if (car) selectedVehicle = setupVehiclePicker(options, obj);
}
dialog.addEventListener('close',()=>{
  if (!dialog.open) confirmAction = null;
});
dialog.addEventListener('input',event=>{
  if(event.target.name==='image') dialog.querySelector('[data-act="clear-image"]').disabled=!event.target.value;
});
function previewImage(input) {
  dialog.querySelector('[data-act="clear-image"]').disabled = !input.value;
  $('#preview').innerHTML = photo(input.value.trim(),'',false);
}
dialog.addEventListener('change',event=>{
  if(event.target.name==='image') previewImage(event.target);
});
function confirmDelete(car,id) {
  const obj=(car?home.cars:home.events).find(v=>v.id===id);
  modal(car?'車両削除':'イベント削除',`<p>${esc(car?obj.name:obj.title)}</p>`,'削除',
    ()=>save(car?'deleteCar':'deleteEvent',{id},'削除しました'),{style:'danger'});
}
function vehicleSummary(item) {
  const car = section === 'citizen' && item.carId ? home.cars.find(c=>c.id===item.carId) : item;
  return `<div class="car-summary">${photo(car?.image,item.name,false)}<h3>${esc(item.name)}</h3></div>`;
}
function reviewRequest(id) {
  const car=home.cars.find(r=>r.id===id);
  const { name, model, cost } = car;
  const expectedBalance = home.balance;
  modal('交換申請',vehicleSummary(car)+details([['使用ポイント',money(cost)+' pt'],
    ['申請後残高',money(expectedBalance-cost)+' pt']]),'申請',
    ()=>save('request',{carId:id,name,model,cost,expectedBalance},'申請しました'),{style:'apply'});
}
function requestDetail(id) {
  const req=home.requests.find(r=>r.id===id);
  if (!req) return;
  const pending = req.status === 'requested';
  modal('申請詳細',vehicleSummary(req)+`<dl>
    <dt>申請日時</dt><dd>${displayDateTime(req.created)}</dd>
    <dt>${req.paid ? '支払済み' : '受取時に消費'}</dt><dd>${money(req.cost)} pt</dd>
    <dt>状況</dt><dd>${requestStatus(req)}</dd>
    ${pending ? '<dd class="pickup-note">車両の準備ができ次第、受取可能になります。</dd>' : ''}</dl>`,
    null,null,{order:{...req,detail:true}, remove:pending?btn('withdraw','申請取消',id,'danger'):''});
}
function reviewCancel(id) {
  const req=home.requests.find(r=>r.id===id);
  if (!req || req.status!=='requested') return;
  const refund = req.paid ? req.cost : 0;
  modal('申請取消',vehicleSummary(req)+details([['返還ポイント',money(refund)+' pt']]),'取消',
    ()=>save('cancel',{id,revision:req.revision},'申請を取り消しました'),{style:'danger',order:req,back:'戻る',backAct:'back-detail'});
}
function reviewClaim(id) {
  const req=home.requests.find(r=>r.id===id);
  if (!req) return;
  const payload = {id,revision:req.revision};
  if (!req.paid) payload.expectedBalance=home.balance;
  const lines = req.paid ? [['支払済み',money(req.cost)+' pt']] : [['使用ポイント',money(req.cost)+' pt'],
    ['受取後残高',money(home.balance-req.cost)+' pt']];
  modal('車両受取',vehicleSummary(req)+details(lines),'受取',
    ()=>save('claim',payload,'受け取りました'),{order:req});
}
function reviewStock(id) {
  const req=rows(page.items).find(r=>r.id===id);
  modal('車両入庫',vehicleSummary(req)+details([['申請者',req.citizenName||'氏名未登録']])
    +field('車両ナンバー','plate',15,demo?'EVT'+String(id).padStart(4,'0'):''),
    '譲渡承認',({plate})=>save('stock',{id,plate,revision:req.revision},'入庫しました'),{order:req});
}
function reviewDecision(action,id) {
  const req=rows(page.items).find(r=>r.id===id);
  const reject = action === 'reject';
  const lines = [['申請者',req.citizenName||'氏名未登録']];
  if (req.plate) lines.push(['車両ナンバー',req.plate]);
  if (reject) lines.push(['返還ポイント',money(req.paid ? req.cost : 0)+' pt']);
  else lines.push(['取消後の状況','申請中']);
  modal(reject?'申請却下':'入庫取消',`<h3>${esc(req.name)}</h3>`+details(lines)+area('理由','reason',200),
    reject?'却下':'入庫取消',({reason})=>save(action,{id,revision:req.revision,expectedStatus:req.status,reason},
      reject?'申請を却下しました':'入庫を取り消しました'),{style:'danger',order:req,back:reject?'キャンセル':'戻る'});
}
document.addEventListener('change', event => {
  if (event.target.matches('#filters select')) event.target.form.requestSubmit();
});
document.addEventListener('submit', event => {
  event.preventDefault();
  if (busy || !home) return;
  if (event.target.id === 'filters') return searchList(event.target);
  const values = {};
  for (const [key, raw] of new FormData(event.target)) {
    const value = raw.trim();
    if (!value && key !== "image") return errorMessage('空欄または空白のみの項目があります。');
    const max = Number(event.target.elements.namedItem(key)?.dataset.limit);
    if (max && Array.from(value).length > max) return errorMessage(key === 'image'
      ? '画像URLは2048文字以内で入力してください。' : '未入力または文字数の上限を超えています。');
    values[key] = value;
  }
  if (event.target.id === 'adjust') previewPoints(values);
  else if (event.target.id === 'modal' && dialog.open && confirmAction) confirmAction(values);
});
document.addEventListener('click', event => {
  const button = event.target.closest('[data-act]');
  if (!button || !home || button.disabled) return;
  const {act,id} = button.dataset;
  if (act === 'close') return closeTablet();
  if (act === 'cancel' && dialog.classList.contains('zoom')) return dialog.close();
  if (busy) return;
  toast.hidden = true;
  switch (act) {
    case 'back-detail': requestDetail(inspected.id); break;
    case 'cancel': dialog.close(); break;
    case 'clear-image': {
      const image = dialog.querySelector('[name="image"]');
      image.value = '';
      image.dispatchEvent(new Event('input', {bubbles:true}));
      previewImage(image);
      break;
    }
    case 'zoom': {
      const img=button.querySelector('img');
      if(!img) break;
      inspected = confirmAction = null;
      dialog.classList.add('zoom');
      dialog.innerHTML=`<div class="bar"><h2 id="modal-title">${esc(img.alt)}</h2>${btn('cancel','閉じる')}</div>
        ${photo(img.src,img.alt,false)}<div id="modal-error" role="alert"></div>`;
      dialog.showModal();
      break;
    }
    case 'mode': selectSection(id); break;
    case 'tab': navigate(id); break;
    case 'clear-filters': navigate(tab,[],{}); break;
    case 'next': navigate(tab, [...cursors,page.next]); break;
    case 'prev': navigate(tab, cursors.slice(0,-1)); break;
    case 'reload':
      if (['queue','logs','history'].includes(tab)) navigate(tab);
      else run('home',{},setHome);
      break;
    case 'apply': reviewRequest(number(id)); break;
    case 'detail': requestDetail(number(id)); break;
    case 'claim': reviewClaim(number(id)); break;
    case 'stock': reviewStock(number(id)); break;
    case 'withdraw': reviewCancel(number(id)); break;
    case 'reject': case 'unstock': reviewDecision(act,number(id)); break;
    case 'edit-car': run('vehicleOptions',{},options=>editor('car',number(id),options)); break;
    case 'edit-event': editor('event',number(id)); break;
    case 'delete-car': confirmDelete(true,number(id)); break;
    case 'delete-event': confirmDelete(false,number(id)); break;
  }
});
document.addEventListener('keydown', event => {
  if (document.body.hidden || event.key !== 'Escape') return;
  event.preventDefault();
  if (!dialog.open) closeTablet();
  else if (!busy || dialog.classList.contains('zoom')) dialog.close();
});
window.addEventListener('message', ({data}) => {
  if (data?.type === 'close') return hide();
  if (data?.type === 'changed') {
    if (home && ['home','queue'].includes(data.scope)) {
      dirty.add(data.scope);
      scheduleRefresh();
    }
    return;
  }
  if (data?.type !== 'open' || !data.data) return;
  hide();
  section = 'citizen';
  tab = 'cars';
  cursors = [];
  setBusy(false);
  setHome(data.data);
  if (demo) selectSection(demo.view);
  document.body.hidden = false;
  fitTablet();
  main.focus();
});


if (demo) {
  window.addEventListener('hashchange', () => {
    if (!home || busy) return;
    dialog.close();
    selectSection(demo.view);
  });
  demo.open();
}
