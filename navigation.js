/**
 * 画面遷移と表示状態の管理
 *
 * 利用者区分、表示ページ、検索条件を保持し、変更通知を受けたら一覧を再取得する。
 * ポイントを続けて付与・消費するときは、前回確定した理由を引き継ぐ。
 */

import { isStaffAction } from './rules.js';
import { $, main, dialog, rows, showToast, fitTablet, toast } from './ui/components.js';
import { menus, render as drawScreen, vehiclePage } from './ui/screens.js';
import { createApi } from './api.js';
import { createDialogs } from './ui/dialogs.js';

const REFRESH_DELAY_MS = 180;
const pagedTabs = new Set(['history', 'logs', 'queue']);

/** タブレットを開いている間の表示データと取得条件 */
export function createNavigation(demo) {
  let home, section, tab, page, cursors;
  let lastReason = '',
    filters = {};
  const dirty = new Set();
  let refreshTimer;

  const api = createApi({ demo, onStaffLoss, reloadTarget, applyReload, onIdle: scheduleRefresh });
  const { run } = api;
  const dialogs = createDialogs({ current, run, save, onAdjustment });

  /** 一覧とダイアログに渡す表示データ */
  function current() {
    return { home, section, tab, page, cursors, lastReason, filters, demoServerId: demo?.serverId };
  }
  function render() {
    if (tab === 'cars' || tab === 'catalog') {
      page = vehiclePage(current());
      // 最終ページの最後の車両を削除した場合は、残っているページに戻す。
      cursors.length = page.index - 1;
    }
    drawScreen(current());
  }

  /** タブレットの非表示と操作状態の初期化 */
  function hide() {
    api.invalidate();
    clearTimeout(refreshTimer);
    dirty.clear();
    dialogs.reset();
    document.body.hidden = true;
    dialog.close();
    toast.hidden = true;
    home = page = null;
    lastReason = '';
    filters = {};
    main.replaceChildren();
  }

  /** タブレットの終了処理 */
  function closeTablet() {
    hide();
    api.close();
  }

  /** 操作権限が失われたときのスタッフ用情報破棄 */
  function onStaffLoss() {
    if (!home?.staff) return;
    dialog.close();
    dialogs.reset();
    page = null;
    cursors = [];
    setHome({ ...home, staff: false });
  }

  /** 競合発生時の再取得先と表示データの切替 */
  function reloadTarget() {
    return tab === 'queue' ? { action: 'queue', ...filters.queue } : { action: 'home' };
  }

  function applyReload(action, data) {
    if (action === 'queue') {
      page = data;
      cursors = [];
      render();
    } else {
      setHome(data);
    }
  }

  /** 基本情報の反映と権限別の表示制御 */
  function setHome(data) {
    home = { ...data, cars: rows(data.cars), events: rows(data.events), requests: rows(data.requests) };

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

  /** 掲載情報・交換申請の保存と一覧更新 */
  function save(action, payload, message) {
    const queue = isStaffAction(action);
    if (queue) payload.filter = filters.queue || {};
    run(action, payload, (data, refreshError) => {
      if (refreshError) return showToast(refreshError, true);
      applyReload(queue ? 'queue' : 'home', data);
      showToast(message);
    });
  }

  /** 確定済みのポイント増減理由の引継ぎ */
  function onAdjustment(reason, data, refreshError) {
    // 確定済みなら再取得の成否にかかわらず、権限のあるスタッフにだけ理由を引き継ぐ。
    if (home.staff) lastReason = reason;
    if (refreshError) render();
    else setHome(data);
  }

  /** 画面遷移と一覧のページ切替 */
  function navigate(target, stack = [], filter = filters[target] || {}) {
    if (!Object.hasOwn(menus[section], target)) return;

    /** 遷移先の検索条件・ページ位置の反映 */
    const show = (data) => {
      filters[target] = filter;
      tab = target;
      page = data;
      cursors = stack;
      if (target === 'history') home.balance = data.balance;
      render();
      main.focus();
    };
    if (pagedTabs.has(target)) {
      const action = target === 'queue' ? 'queue' : 'history';
      const payload = { ...filter, before: stack.at(-1) };
      if (action === 'history') payload.all = target === 'logs';
      run(action, payload, show);
    } else show(null);
  }

  /** 市民用・スタッフ用の切替処理 */
  function selectSection(next) {
    if (!home?.staff || !Object.hasOwn(menus, next) || next === section) return;
    const staff = next === 'staff';
    run(staff ? 'queue' : 'home', staff ? filters.queue || {} : {}, (data) => {
      section = next;
      tab = staff ? 'queue' : 'cars';
      cursors = [];
      page = staff ? data : null;
      if (staff) render();
      else setHome(data);
      if (demo) demo.view = next;
    });
  }

  /** 変更通知の集約と表示中の一覧の再取得 */
  function scheduleRefresh() {
    if (!home || api.busy || !dirty.size) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refreshVisibleList, REFRESH_DELAY_MS);
  }

  /** 変更通知に対応する一覧・残高の再取得 */
  function refreshVisibleList() {
    if (!home || api.busy) return;
    const queue = section === 'staff' && tab === 'queue' && dirty.has('queue');
    const own = section === 'citizen' && dirty.has('home');
    dirty.clear();
    if (!queue && !own) return;
    const scroll = main.scrollTop;
    const opened = dialogs.currentOrder;
    const action = queue ? 'queue' : tab === 'history' ? 'history' : 'home';
    const payload = { ...(queue && filters.queue) };
    if (action !== 'home') payload.before = cursors.at(-1);
    // 履歴のページは維持し、次に申請状況を開くときのために本人の申請も同時に更新する。
    if (action === 'history') payload.includeRequests = true;
    run(
      action,
      payload,
      (data) => {
        const draft = $('#filters'),
          active = document.activeElement;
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
          if (draft.contains(active)) active.focus({ preventScroll: true });
        }
        main.scrollTop = scroll;
        dialogs.reconcile(opened, queue);
      },
      true
    );
  }

  /** 表示中の一覧更新 */
  function reload() {
    if (pagedTabs.has(tab)) navigate(tab);
    else run('home', {}, setHome);
  }

  /** 変更通知の受付 */
  function onChange(scope) {
    if (home && ['home', 'queue'].includes(scope)) {
      dirty.add(scope);
      scheduleRefresh();
    }
  }

  /** タブレットの初期表示 */
  function open(data) {
    hide();
    section = 'citizen';
    tab = 'cars';
    cursors = [];
    api.reset();
    setHome(data);
    if (demo) selectSection(demo.view);
    document.body.hidden = false;
    fitTablet(demo);
    main.focus();
  }

  return {
    dialogs,
    open,
    hide,
    closeTablet,
    onChange,
    reload,
    selectSection,
    navigate,
    get canInput() {
      return !api.busy && Boolean(home);
    },
    get active() {
      return Boolean(home);
    },
    search: (filter) => navigate(tab, [], filter),
    next: () => navigate(tab, [...cursors, page.next]),
    previous: () => navigate(tab, cursors.slice(0, -1)),
    editCar: (id) => run('vehicleOptions', {}, (options) => dialogs.editor('car', id, options)),
  };
}
