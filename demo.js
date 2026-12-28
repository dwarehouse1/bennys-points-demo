/** 共有デモ専用のタブ内データ管理 */
(() => {
  'use strict';

  /** 市民・ログインID・スタッフの試用データ */
  const citizen = { citizenid: 'AN10482', citizenName: '青山 凪' };
  const serverId = 20;
  const clerk = { staffId: 'STAFF01', staffName: '高瀬 玲' };

  /** 日本時間の日時変換とサンプル日時の生成 */
  const day = 86400000;
  const dateJST = (ms = Date.now()) => new Date(ms + 9 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
  const onDay = (offset, time) => dateJST(Date.now() + day * offset).slice(0, 10) + ' ' + time;

  /** 一覧の表示件数とタブ内の操作状態 */
  const pageSize = 30;
  let cars, requests, ledger, events, ids, balance;
  // 確認中の取引は保存しない。初期化後にも同じ確認番号を再利用しない。
  let adjustment, serial = 0;

  /** 必須文字列とポイント数の共通検証 */
  const check = (ok, msg) => { if (!ok) throw new Error(msg); };
  const text = (value, max) => {
    const s = typeof value === 'string' ? value.trim() : '';
    check(s && Array.from(s).length <= max && !s.includes('\0'), '未入力または文字数の上限を超えています。');
    return s;
  };
  const amount = n => {
    check(Number.isInteger(n) && n > 0 && n <= 99999999, 'ポイント数は1～99,999,999の整数で入力してください。');
    return n;
  };

  /** 操作履歴への記録 */
  function log(kind, reason, fields, at = dateJST()) {
    ledger.unshift({
      id: ++ids.log, kind, reason, at, delta: 0,
      actorId: ['request', 'claim', 'cancel'].includes(kind) ? citizen.citizenid : clerk.staffId,
      ...fields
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
    check(!requests.some(row => row.carId === car.id), 'この車種はすでに申請済みです。');
    const { id: carId, name, model, cost } = car;
    const order = { id: ++ids.request, ...citizen, carId, name, model, cost,
      status: 'requested', created: at, paid: 1, revision: 0 };
    requests.unshift(order);
    balance -= cost;
    log('request', '車両交換申請', { ...citizen, requestId: order.id, carName: name, delta:-cost }, at);
    return order;
  }

  /** 車両ナンバーの重複判定と入庫登録 */
  function stock(row, plate, at) {
    check(row.status === 'requested', 'この申請はすでに処理されています。');
    check(!requests.some(r => r.plate === plate), 'この車両は別の申請に割り当て済みです。');
    Object.assign(row, clerk, { plate, status:'ready', revision:row.revision+1 });
    log('stock', '入庫・譲渡承認', { ...citizen, ...clerk, requestId: row.id, carName: row.name, plate }, at);
  }

  /** 車両受取と未決済申請のポイント精算 */
  function claim(row, at) {
    check(row.status === 'ready', 'この申請は受取可能な状態ではありません。');
    const charge = row.paid ? 0 : row.cost;
    check(balance >= charge, 'イベントポイントが不足しています。');
    balance -= charge;
    requests = requests.filter(r => r.id !== row.id);
    log('claim', '車両受取', { ...citizen, ...clerk, requestId: row.id, carName: row.name, plate: row.plate, delta: -charge }, at);
  }

  /** 申請の状態・更新番号の照合と取消・却下時の返還処理 */
  function changeRequest(payload) {
    const {action,id,revision,expectedStatus,expectedBalance} = payload;
    const row = requests.find(r=>r.id === id);
    check(row, '申請が見つかりません。');
    check(row.revision === revision, '申請内容が変更されました。再確認してください。');
    if (action === 'claim') {
      if (!row.paid) check(balance === expectedBalance, 'ポイント残高が変更されました。再確認してください。');
      return claim(row);
    }
    // Luaと同じく半角英小文字だけを変換し、入力より長いナンバーを作らない。
    if (action === 'stock') return stock(row, text(payload.plate,15).replace(/[a-z]/g, c => c.toUpperCase()));
    const cancel = action === 'cancel';
    const reason = cancel ? '交換申請取消' : text(payload.reason,200);
    const entry = { ...citizen, ...(!cancel ? clerk : {}), requestId:id, carName:row.name, plate:row.plate };
    if (action === 'unstock') {
      check(row.status === 'ready','入庫済みの申請が見つかりません。');
      Object.assign(row,{status:'requested',revision:revision+1,plate:null,staffId:null,staffName:null});
    } else {
      if (cancel) check(row.status === 'requested','この申請は取り消せません。');
      else check(row.status === expectedStatus,'申請内容が変更されました。再確認してください。');
      requests = requests.filter(r=>r.id !== id);
      entry.delta = row.paid ? row.cost : 0;
      balance += entry.delta;
    }
    log(action,reason,entry);
  }

  /** 登録画像URLの検証・維持・解除 */
  function imageField(value, previous) {
    const image = String(value ?? previous ?? '').trim();
    if (!image) return '';
    check(imageUrl(image), '画像は有効なHTTPSのURLを2048文字以内で入力してください。');
    return image;
  }

  /** 公開カタログからの車種候補作成 */
  // 以前の掲載・申請データと照合できるよう、既存の車種識別子を維持する。
  const existing = { 2:'brioso2', 3:'issi7', 4:'kanjosj', 5:'blista', 11:'granger2', 21:'comet6', 39:'adder' };
  const makers = { 2:'Grotti', 3:'Weeny', 4:'Dinka', 5:'Dinka', 11:'Declasse', 21:'Pfister', 39:'Truffade' };
  const vehicleOptions = catalogRows().map(([id,name,category,url]) => ({
    model: existing[id] || 'catalog_' + id,
    name,
    brand: makers[id] || category,
    image: url || 'https://sigukoma.github.io/benny-catalog/images/' + encodeURIComponent(name) + '.png'
  }));

  /** 交換車両の登録・変更・削除 */
  function editCar(payload) {
    const { id, action } = payload;
    const previous = cars.find(c => c.id === id);
    const remove = action === 'deleteCar';
    check(previous || (!remove && id == null), 'この車両はすでに削除されています。');
    const model = remove ? previous.model : text(payload.model, 60).toLowerCase();
    check(previous?.model === model || vehicleOptions.some(c=>c.model === model), '車種を選び直してください。');
    if (previous && (remove || model !== previous.model)) {
      check(!requests.some(r => r.carId === id), '未完了の申請があるため、車種の変更や削除はできません。');
    }
    if (remove) {
      cars = cars.filter(c => c.id !== id);
      log(action, '車両削除 ' + model, { ...clerk, carName: previous.name });
      return;
    }
    check(!cars.some(c => c.model === model && c.id !== id), 'この車種はすでに登録されています。');
    const name = text(payload.name, 60);
    const cost = amount(payload.cost);
    const image = imageField(payload.image, previous?.image);
    const data = { name, model, cost, image };
    if (previous) Object.assign(previous, data);
    else cars.push({ id: ++ids.car, ...data });
    log(action, (previous ? '車両更新 ' : '車両追加 ') + model + ' ' + cost + 'pt', { ...clerk, carName: name });
  }

  /** イベントの登録・変更・削除 */
  function editEvent(payload) {
    const { id, action } = payload;
    const old = events.find(e => e.id === id);
    if (action === 'deleteEvent') {
      check(old, 'このイベントはすでに削除されています。');
      events = events.filter(e => e.id !== id);
      log(action, 'イベント削除 ' + old.title, clerk);
      return;
    }
    check(old || id == null, 'このイベントはすでに削除されています。');
    const title = text(payload.title, 100);
    const body = text(payload.body, 1200);
    const starts = text(payload.starts, 16);
    const dt = Date.parse(starts.replace(' ', 'T') + ':00+09:00');
    check(starts >= '1000-01-01 00:00' && Number.isFinite(dt) && dateJST(dt).slice(0, 16) === starts, '開催日時を確認してください。');
    const image = imageField(payload.image, old?.image);
    if (old) Object.assign(old, { title, starts, body, image });
    else events.push({ id: ++ids.event, title, starts, body, image });
    log(action, (old ? 'イベント更新 ' : 'イベント登録 ') + title, clerk);
  }

  /** タブレットの表示データ取得 */
  function home() {
    return {
      ...citizen, staff: true, delivery: true, balance, now: dateJST().slice(0, 16),
      cars,
      requests,
      events: [...events].sort((a, b) => a.starts.localeCompare(b.starts) || a.id - b.id)
    };
  }

  /** 申請・履歴の検索、並べ替え、ページ抽出 */
  function page(rows, before, filter = {}, field) {
    const key = searchText(filter.query);
    const direction = filter.sort === 'asc' ? 1 : filter.sort === 'desc' ? -1 : 0;
    const rest = rows.filter(r => {
      if (key) {
        const values = [r.citizenName, r.carName, r.name, historyTitle(r)];
        if (['reject','unstock'].includes(r.kind)) values.push(r.reason);
        if (!values.some(value => searchText(value).includes(key))) return false;
      }
      if (before == null) return true;
      if (!direction) return r.id < before;
      return direction * (r[field] - before.points) > 0 || (r[field] === before.points && r.id < before.id);
    });
    if (direction) rest.sort((a,b) => direction * (a[field] - b[field]) || b.id - a.id);
    const items = rest.slice(0, pageSize);
    if (rest.length <= pageSize) return {items};
    const last = items.at(-1);
    return {items, next:direction ? {points:last[field], id:last.id} : last.id};
  }

  /** 交換申請一覧の取得と最新の掲載画像の反映 */
  function queue(before, filter) {
    const result = page(requests, before, filter, 'cost');
    const images = new Map(cars.map(car => [car.id, car.image]));
    result.items = result.items.map(row => ({ ...row, image:images.get(row.carId) || '' }));
    return result;
  }

  /** 画面からの要求に応じたデモ処理の振り分け */
  function process(payload) {
    const { action, id, before } = payload;
    switch (action) {
      case 'home': break;
      case 'vehicleOptions': return vehicleOptions;
      case 'queue': return queue(before, payload);
      case 'history':
        if (payload.all) return page(ledger, before, payload, 'delta');
        return { ...page(ledger.filter(row => row.delta !== 0), before), balance,
          ...(payload.includeRequests && { requests }) };
      case 'request': {
        const car = cars.find(c => c.id === payload.carId);
        check(car && car.cost === payload.cost && car.name === payload.name && car.model === payload.model,
          '車両情報が変更されました。再確認してください。');
        check(balance === payload.expectedBalance, 'ポイント残高が変更されました。再確認してください。');
        apply(car);
        break;
      }
      case 'stock': case 'unstock': case 'reject':
        changeRequest(payload);
        return queue(undefined, payload.filter);
      case 'claim': case 'cancel':
        changeRequest(payload);
        break;
      case 'previewAdjust': {
        adjustment = null;
        check(Number.isInteger(payload.serverId) && payload.serverId > 0 && payload.serverId <= 9999999999,
          'IDは1以上、10桁以内の半角数字で入力してください。');
        check(payload.serverId === serverId, '指定したIDはオフラインです。');
        check(typeof payload.delta === 'number', 'ポイント数を確認してください。');
        amount(Math.abs(payload.delta));
        adjustment = {
          serverId, citizenName: citizen.citizenName, delta: payload.delta,
          reason: text(payload.reason, 200), confirmationId: ++serial
        };
        return adjustment;
      }
      case 'adjust': {
        check(adjustment && adjustment.confirmationId === payload.confirmationId, '入力内容を再確認してください。');
        const { delta, reason } = adjustment;
        adjustment = null;
        changeBalance(delta, reason);
        break;
      }
      case 'saveCar': case 'deleteCar': editCar(payload); break;
      case 'saveEvent': case 'deleteEvent': editEvent(payload); break;
      default: throw new Error('この操作には対応していません。');
    }
    return home();
  }

  const raceAward = 'Refloria Street Race 準優勝';

  /** 試用データの初期化と取引例の生成 */
  function seed() {
    adjustment = null;
    const initial = [[4,200], [3,300], [2,150], [11,450], [5,100], [21,540]];
    cars = initial.map(([catalogId,cost],i) => {
      const {model,name,image} = vehicleOptions.find(car=>car.model === existing[catalogId]);
      return {id:i+1,model,name,cost,image};
    });
    events = [
      { id: 1, title: 'ドレスアップコンテスト', starts: onDay(3, '21:00'), image: cars[5].image,
        body: 'ベニーズ前駐車場に20時45分集合。\n参加車両は1人1台。入賞者にはイベントポイントを進呈します。' },
      { id: 2, title: '街なかかくれんぼ', starts: onDay(6, '20:30'),
        body: '市役所前に集合。街に隠れたスタッフを制限時間内に探してください。徒歩で参加できます。' },
      { id: 3, title: 'ナイトドライブ交流会', starts: onDay(12, '22:00'), image: cars[3].image,
        body: 'べニーズを出発して海沿いを走ります。車種は自由です。終了後に展望台で集合写真を撮ります。' }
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
    try { sessionStorage.setItem(storeKey, JSON.stringify({cars,requests,ledger,events,ids,balance})); } catch {}
  }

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
    seed();
    persist();
    open();
  });

  /** Escキー・枠外クリックによるリセット確認の取消 */
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !confirmation.hidden) {
      e.preventDefault();
      e.stopImmediatePropagation();
      toggleConfirm(false);
    }
  });
  document.addEventListener('pointerdown', e => {
    if (!confirmation.hidden && !controls.contains(e.target)) toggleConfirm(false);
  });
  reopen.addEventListener('click', open);

  /** タブレットの起動・再表示 */
  function open() {
    reopen.hidden = true;
    tablet.hidden = controls.hidden = false;
    window.postMessage({ type: 'open', data: home() }, '*');
  }

  /** タブ内の保存データ復元と未決済申請の引継ぎ */
  try {
    const state = JSON.parse(sessionStorage.getItem(storeKey));
    if (Array.isArray(state?.cars) && state.ids && state.requests && state.ledger) {
      ({cars,requests,ledger,events,ids,balance} = state);
      // すでに開いていたタブの未決済申請には、取消時にポイントを加算しない。
      for (const row of requests) { row.paid ??= 0; row.revision ??= 0; }
      const sample = ledger.find(r=>r.id===6 && r.kind==='adjust' && r.delta===150);
      if (sample) sample.reason = raceAward;
    } else seed();
  } catch { seed(); }

  /** 共通画面と共有デモの連携 */
  window.bennyDemo = {
    serverId,

    /** URLに応じた市民用・スタッフ用の選択 */
    get view() { return location.hash === '#staff' ? 'staff' : 'citizen'; },
    set view(name) { history.replaceState(null, '', '#' + name); },

    /** 操作欄を除いたタブレットの表示可能な高さ */
    get availableHeight() { return Math.max(1, window.innerHeight - controls.offsetHeight - 38); },

    /** デモ処理の実行・保存と応答の生成 */
    async rpc(payload) {
      try { const result = process(payload); persist(); return { ok:true, data:JSON.parse(JSON.stringify(result)) }; }
      catch (err) { return { ok: false, error: err.message }; }
    },

    /** タブレットの終了と再表示ボタンへの切替 */
    close() {
      adjustment = null;
      tablet.hidden = controls.hidden = true;
      reopen.hidden = document.body.hidden = false;
      reopen.focus();
    },
    open
  };

  // https://sigukoma.github.io/benny-catalog/ のカタログ番号、車名、分類、個別指定の画像URL。
  // 同名の「240 Custom Drift」2件は掲載価格で区別する。
  /** 掲載候補の車両カタログ */
  function catalogRows() {
    return [
      [1,"Asbo","コンパクト"],
      [2,"Brioso 300","コンパクト"],
      [3,"Issi Sport","コンパクト"],
      [4,"Kanjo SJ","コンパクト"],
      [5,"Blista Hatchback","コンパクト"],
      [6,"Hakuchou Panto","コンパクト"],
      [7,"Elegy RH5 Pocket Missile","コンパクト"],
      [8,"Pico","コンパクト"],
      [9,"Dice","コンパクト"],
      [10,"Weevil","コンパクト"],
      [11,"Granger 3600LX","SUV"],
      [12,"Contender","SUV"],
      [13,"Baller ST-D","SUV"],
      [14,"Cavalcade XL","SUV"],
      [15,"Draugur","オフロード"],
      [16,"Vagrant","オフロード"],
      [17,"Winky","オフロード"],
      [18,"Kalahari","オフロード"],
      [19,"Swinger","クラシックスポーツ"],
      [20,"Merula","セダン"],
      [21,"Comet S2","スポーツ"],
      [22,"I-Wagen","スポーツ"],
      [23,"Paragon S","スポーツ"],
      [24,"Jester","スポーツ"],
      [25,"Jester RR Widebody","スポーツ"],
      [26,"Elegy RH8 Custom","スポーツ"],
      [27,"S95 Custom","スポーツ"],
      [28,"Vectre Custom","スポーツ"],
      [29,"Neon","スポーツ"],
      [30,"Paragon R","スポーツ"],
      [31,"Flash GT","スポーツ"],
      [32,"Jester Custom","スポーツ"],
      [33,"Paragon Custom","スポーツ"],
      [34,"Revolter","スポーツ"],
      [35,"Itali RSX","スポーツ"],
      [36,"Cartuccia GT","スポーツ"],
      [37,"La Coureuse","スポーツ"],
      [38,"Sheavas","スポーツ"],
      [39,"Adder","スーパーカー"],
      [40,"Ignus","スーパーカー"],
      [41,"Tyrant","スーパーカー"],
      [42,"Osiris FR-Works","スーパーカー"],
      [43,"Severo","スーパーカー"],
      [44,"Zentorno","スーパーカー"],
      [45,"Thrax","スーパーカー"],
      [46,"S80RR","スーパーカー"],
      [47,"Deveste","スーパーカー"],
      [48,"Nero Custom","スーパーカー"],
      [49,"Virtue","スーパーカー"],
      [50,"Furia Widebody","スーパーカー"],
      [51,"Cyclone V10 Custom","スーパーカー"],
      [52,"Turismo 180 Custom","スーパーカー"],
      [53,"Zentorno CTX","スーパーカー"],
      [54,"Thrax Venuum","スーパーカー"],
      [55,"Nero CTX","スーパーカー"],
      [56,"Krieger Type II","スーパーカー"],
      [57,"Reaper Custom","スーパーカー"],
      [58,"FMJ MK V","スーパーカー"],
      [59,"X80 Proto","スーパーカー"],
      [60,"Torero XO HR","スーパーカー"],
      [61,"Tezeract","スーパーカー"],
      [62,"Emerus","スーパーカー"],
      [63,"Torero XO","スーパーカー"],
      [64,"Veleno GT","スーパーカー"],
      [65,"Vagner","スーパーカー"],
      [66,"Cyclone EX-Zero","スーパーカー"],
      [67,"Suzume","スーパーカー"],
      [68,"LRC GT","スーパーカー"],
      [69,"Tempesta Competizione EVO","スーパーカー"],
      [70,"Voltic","スーパーカー"],
      [71,"Tyrux","スーパーカー"],
      [72,"Ayrton","スーパーカー"],
      [73,"X80","スーパーカー"],
      [74,"Furia","スーパーカー"],
      [75,"Fat Guy T2","バイク"],
      [76,"GL18 GW '18","バイク"],
      [77,"Panigure V4 Spetiare '18","バイク"],
      [78,"Shinobi","バイク"],
      [79,"SUZ250 V-Hurricane '17","バイク"],
      [80,"YR1/YR1M","バイク","https://spgrprqstvgxbnomlsrb.supabase.co/storage/v1/object/public/vehicle-images/vehicles/1798206087287-vurj5fivp6m.png"],
      [81,"Bati 801 Custom","バイク"],
      [82,"Shotaro","バイク"],
      [83,"Sovereign","バイク"],
      [84,"Nightblade","バイク"],
      [85,"Shinobi Drag","バイク"],
      [86,"CR45","バイク"],
      [87,"KM45 RV","バイク"],
      [88,"C4 SF","バイク"],
      [89,"C4 F","バイク"],
      [90,"CURB 70","バイク"],
      [91,"Zoom","バイク"],
      [92,"Ninjah 2R","バイク"],
      [93,"Powersurge","バイク"],
      [94,"RR1000M '21","バイク"],
      [95,"Youga Classic 4x4","バン"],
      [96,"Rumpo Custom","バン"],
      [97,"Journey","バン"],
      [98,"Vanster","バン"],
      [99,"Esperta","バン"],
      [100,"Surfer Custom","バン"],
      [101,"Hauler Custom","トラック"],
      [102,"Mule Custom","トラック"],
      [103,"Mule 4x4","トラック"],
      [104,"Dune","トラック"],
      [105,"Brickade 6x6","トラック"],
      [106,"Phantom Custom","トラック"],
      [107,"240 Drift","ドリフト"],
      [108,"Aliceto Drift","ドリフト"],
      [109,"Chase TOUR V Drift '96","ドリフト"],
      [110,"Chase TWIN Turbo Drift '91","ドリフト"],
      [111,"Corola L Drift '83","ドリフト"],
      [112,"GT35 Drift","ドリフト"],
      [113,"Mark 100 Drift","ドリフト"],
      [114,"RC-7 Drift","ドリフト"],
      [115,"RD-7 Drift","ドリフト"],
      [116,"RE-8 R Drift '11","ドリフト"],
      [117,"Sapla Drift '98","ドリフト"],
      [118,"Silv 13 Drift '89","ドリフト"],
      [119,"Silv 14Kouki Drift '98","ドリフト"],
      [120,"Silv 14Zenki Drift '93","ドリフト"],
      [121,"Silv 15 '99 Drift","ドリフト"],
      [122,"Silv 80 Drift","ドリフト"],
      [123,"Skywire 34 Drift","ドリフト"],
      [124,"Skywire Sedan 36 Drift '06","ドリフト"],
      [125,"Sprint T Drift '83","ドリフト"],
      [126,"Fairgirl 33 Drift","ドリフト"],
      [127,"F-10 '56 Custom Drift","ドリフト"],
      [128,"51 Testa Drift","ドリフト"],
      [129,"Jester RR Drift","ドリフト"],
      [130,"RR Z8 Drift '22","ドリフト"],
      [131,"Skywire 34 Custom Drift","ドリフト"],
      [132,"RD-7 Good Luck Drift","ドリフト"],
      [133,"Pony 500 '20 Drift","ドリフト"],
      [134,"Pony RT5 '19 Drift","ドリフト"],
      [135,"Covett Z1 '09 Drift","ドリフト"],
      [136,"Skywire GT33 V Drift '95","ドリフト"],
      [137,"Clesta Roulnt G Drift '98","ドリフト"],
      [138,"SR5 '11","ドリフト"],
      [139,"Cefielo 31 Drift '93","ドリフト"],
      [140,"Althezza Drift","ドリフト"],
      [141,"Chellangar Drift","ドリフト"],
      [142,"Cosmic Sports Drift","ドリフト"],
      [143,"Silv 15 Custom Drift '99","ドリフト"],
      [144,"Silv 14 Kouki Naked Drift '98","ドリフト"],
      [145,"Onelv 13 Drift","ドリフト"],
      [146,"Delivery EAV","その他"],
      [147,"Electric Scooter","その他"],
      [148,"Laven Concept '21","その他"],
      [149,"Wheelchair","その他"],
      [150,"Scarabee","その他"],
      [151,"MZ D4","その他"],
      [152,"Nevr '25","その他"],
      [153,"GERMAN_M MBGT T3","RACE"],
      [154,"GERMAN_B E3 M89 T3","RACE"],
      [155,"Freetlog Limousine '85","AMERICAN_CAD"],
      [156,"Caramaro CZ1 '17","AMERICAN_CHE"],
      [157,"Caramaro CZ28 '79","AMERICAN_CHE"],
      [158,"Covett S8 Stinger '20","AMERICAN_CHE"],
      [159,"Norba SS'69","AMERICAN_CHE"],
      [160,"Bellaer '57","AMERICAN_CHE"],
      [161,"Do-rango","AMERICAN_D"],
      [162,"Byper '16","AMERICAN_D"],
      [163,"Chellangar","AMERICAN_D"],
      [164,"Chergar","AMERICAN_D"],
      [165,"Dome Chergar","AMERICAN_D"],
      [166,"F-10 '56 Custom","AMERICAN_F"],
      [167,"Falcon XB GT 351 '73","AMERICAN_F"],
      [168,"Pony 390 Fastback '68","AMERICAN_F"],
      [169,"Pony 500N","AMERICAN_F"],
      [170,"Pony GT '15","AMERICAN_F"],
      [171,"Faucus RS '17","AMERICAN_F"],
      [172,"Henesey Verocilaptor 6x6 '17","AMERICAN_F"],
      [173,"Pony Mach 1 '71","AMERICAN_F"],
      [174,"FGT '17","AMERICAN_F"],
      [175,"Flamebird '70","AMERICAN_P"],
      [176,"GTJ '69","AMERICAN_P"],
      [177,"Road Running TX","AMERICAN_PLY"],
      [178,"BD12 '23","BRITISH_A"],
      [179,"Vekter","BRITISH_A"],
      [180,"DB SV '19","BRITISH_A"],
      [181,"ADB S '07","BRITISH_A"],
      [182,"Mon","BRITISH_B"],
      [183,"Exiege S '12","BRITISH_L"],
      [184,"M72S '17","BRITISH_M"],
      [185,"MW '25","BRITISH_M"],
      [186,"600L '19","BRITISH_M"],
      [187,"Minimum '59","BRITISH_MI"],
      [188,"Super Coupe","BRITISH_N"],
      [189,"Fantom Eight","BRITISH_R"],
      [190,"Fenry SS","DUBAI_W"],
      [191,"XVI","DUBAI_D"],
      [192,"Arpin A11 '17","FRANCE_A"],
      [193,"Veryan","FRANCE_B"],
      [194,"Boldie","FRANCE_B"],
      [195,"La Volture Noise","FRANCE_B"],
      [196,"Chilone","FRANCE_B"],
      [197,"Centdieci","FRANCE_B"],
      [198,"tour '26","FRANCE_B"],
      [199,"P26 WR","FRANCE_P"],
      [200,"P36 WR","FRANCE_P"],
      [201,"RR8 '13","GERMAN_A"],
      [202,"RR8 '20","GERMAN_A"],
      [203,"Pro Evolution '13","GERMAN_AP","https://spgrprqstvgxbnomlsrb.supabase.co/storage/v1/object/public/vehicle-images/vehicles/1798308484671-ffv22520rx.png"],
      [204,"Intese Emo OD","GERMAN_AP","https://spgrprqstvgxbnomlsrb.supabase.co/storage/v1/object/public/vehicle-images/vehicles/1798308505927-zaqcsv9pc7.png"],
      [205,"Enlaged","GERMAN_AP"],
      [206,"E3 M36 '93","GERMAN_B"],
      [207,"E5 M60 '06","GERMAN_B"],
      [208,"F8 M92 '19","GERMAN_B"],
      [209,"MB T63 S","GERMAN_M"],
      [210,"MBGT BS '20","GERMAN_M"],
      [211,"MBOne '21","GERMAN_M"],
      [212,"Sprint 21","GERMAN_M"],
      [213,"MB G55 '25","GERMAN_M"],
      [214,"30 T 3.3 '78","GERMAN_P"],
      [215,"92 TS '23","GERMAN_P"],
      [216,"97 T3","GERMAN_P"],
      [217,"18 T4 '24","GERMAN_P"],
      [218,"Mackan","GERMAN_P"],
      [219,"18 S '13","GERMAN_P"],
      [220,"48 Pasta","ITALY_F"],
      [221,"48 Pasta Roadster","ITALY_F"],
      [222,"51 Testa","ITALY_F"],
      [223,"FXCK","ITALY_F"],
      [224,"FS90 X Stra '24","ITALY_F"],
      [225,"Ent F","ITALY_F","https://spgrprqstvgxbnomlsrb.supabase.co/storage/v1/object/public/vehicle-images/vehicles/1798307518784-ewpvg59yo7a.png"],
      [226,"I80","ITALY_F"],
      [227,"FF-25","ITALY_F"],
      [228,"Cuntash 5000 '88","ITALY_L"],
      [229,"Ulakan","ITALY_L"],
      [230,"Ulus Benatuce '21","ITALY_L"],
      [231,"Levelt '24","ITALY_L"],
      [232,"Abemtadol SJ63","ITALY_L"],
      [233,"Venen","ITALY_L"],
      [234,"Lebenton","ITALY_L"],
      [235,"Mulsielago LB EVO","ITALY_L"],
      [236,"Trezo Milenio Concept","ITALY_L"],
      [237,"Ulakan ST","ITALY_L"],
      [238,"Femenome '26","ITALY_L"],
      [239,"Gallrdo","ITALY_L"],
      [240,"Reverto","ITALY_L"],
      [241,"Delte Inte","ITALY_LA"],
      [242,"MC1","ITALY_M"],
      [243,"Uayla R '21","ITALY_P"],
      [244,"Coupen","JAPAN_D"],
      [245,"Active A3","JAPAN_H"],
      [246,"Civil R E9","JAPAN_H"],
      [247,"S2K A2","JAPAN_H"],
      [248,"Town","JAPAN_H"],
      [249,"X-R A1 '92","JAPAN_H"],
      [250,"X C1 '16","JAPAN_H"],
      [251,"Imtegla R","JAPAN_H"],
      [252,"Civil R F5 '23","JAPAN_H"],
      [253,"Convertible MA8","JAPAN_M"],
      [254,"Family GT '89","JAPAN_M"],
      [255,"RC-7","JAPAN_M"],
      [256,"RD-7","JAPAN_M"],
      [257,"MZ-1","JAPAN_M"],
      [258,"RD-7 Good Luck","JAPAN_M"],
      [259,"F-ly","JAPAN_M"],
      [260,"LC500 '21","JAPAN_L"],
      [261,"LF nur '11","JAPAN_L"],
      [262,"Lanser Evo IX MR","JAPAN_MI"],
      [263,"Lanser Evo X","JAPAN_MI"],
      [264,"Star rion ESR '88","JAPAN_MI"],
      [265,"Tlyton '19","JAPAN_MI"],
      [266,"Lanser Evo VI TM '00","JAPAN_MI"],
      [267,"MI3000 '91","JAPAN_MI"],
      [268,"Lanser Evo III","JAPAN_MI"],
      [269,"Fairgirl 34","JAPAN_N"],
      [270,"Fairgirl R 34 Ni '24","JAPAN_N"],
      [271,"GT35 '07","JAPAN_N"],
      [272,"Silv 13 '89","JAPAN_N"],
      [273,"Skywire 2000","JAPAN_N"],
      [274,"Skywire GT32","JAPAN_N"],
      [275,"Skywire GT34","JAPAN_N"],
      [276,"Skywire Sedan 36 '06","JAPAN_N"],
      [277,"DUTSAN S10","JAPAN_N"],
      [278,"Fairgirl 30 '69","JAPAN_N"],
      [279,"Skywire 34 Custom","JAPAN_N"],
      [280,"240","JAPAN_N"],
      [281,"Silv 15 '02","JAPAN_N"],
      [282,"Skywire GT33 V '95","JAPAN_N"],
      [283,"GT35 ITALY50","JAPAN_N"],
      [284,"Arcyaune SUVX '91","JAPAN_SUB"],
      [285,"Implez 2B ST '98","JAPAN_SUB"],
      [286,"Implez WR ST '05","JAPAN_SUB"],
      [287,"Espresso '95","JAPAN_SUZ"],
      [288,"2KGT '67","JAPAN_T"],
      [289,"Arfard HV '18","JAPAN_T"],
      [290,"Corola L '83","JAPAN_T"],
      [291,"Price '09","JAPAN_T"],
      [292,"Sapla '98","JAPAN_T"],
      [293,"Sprint T '83","JAPAN_T"],
      [294,"Z6 '12","JAPAN_T"],
      [295,"High Ace Hyper GL Sport","JAPAN_T"],
      [296,"RR Corola '24","JAPAN_T"],
      [297,"RR bitz '22","JAPAN_T"],
      [298,"MR Sport '02","JAPAN_T"],
      [299,"Mr two '88","JAPAN_T"],
      [300,"Crowny S 21","JAPAN_T"],
      [301,"Cersiore 30","JAPAN_T"],
      [302,"RR010","JAPAN_T"],
      [303,"Ageria RS '17","SWEDEN_K"],
      [304,"Jasco '20","SWEDEN_K"],
      [305,"Grobetlott","SWEDEN_V"],
      [306,"240 Custom Drift","ドリフト・価格未設定"],
      [307,"240 Custom Drift","ドリフト・850万円","https://spgrprqstvgxbnomlsrb.supabase.co/storage/v1/object/public/vehicle-images/vehicles/1798374947719-szd12vmotdb.png"],
      [308,"Vanq '25","BRITISH_A","https://spgrprqstvgxbnomlsrb.supabase.co/storage/v1/object/public/vehicle-images/vehicles/1798375014097-f03l4rswj1m.png"],
      [309,"48 Mesha","ITALY_F","https://spgrprqstvgxbnomlsrb.supabase.co/storage/v1/object/public/vehicle-images/vehicles/1798375096697-h8yhrjvc83.png"],
      [310,"MC2 '22","ITALY_M","https://spgrprqstvgxbnomlsrb.supabase.co/storage/v1/object/public/vehicle-images/vehicles/1798375155313-qinzzl4d35k.png"]
    ];
  }
})();
