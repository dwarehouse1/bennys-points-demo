/**
 * タブレットの起動と操作受付
 *
 * ゲームからの通知や画面上の入力に応じて、ページやダイアログを切り替える。
 */

import { LIMIT } from './rules.js';
import { dialog, toast, errorMessage, fitTablet, handleImageError } from './ui/components.js';
import { createNavigation } from './navigation.js';

/** FiveM・共有デモ共通のタブレット起動 */
const demo = window.bennyDemo;
const navigation = createNavigation(demo);
const { dialogs } = navigation;

window.addEventListener('resize', () => fitTablet(demo));
document.addEventListener('error', handleImageError, true);

/** 検索条件の検証と一覧の再表示 */
function searchList(form) {
  const { query, sort } = form.elements;
  const filter = { query: query.value.trim(), sort: sort.value };
  if (Array.from(filter.query).length > LIMIT.query)
    return errorMessage(`検索キーワードは${LIMIT.query}文字以内で入力してください。`);
  toast.hidden = true;
  navigation.search(filter);
}

/** 並べ替え条件の変更受付 */
document.addEventListener('change', (event) => {
  if (event.target.matches('#filters select')) event.target.form.requestSubmit();
});

/** フォーム送信時の入力検証と処理の振り分け */
document.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!navigation.canInput) return;
  if (event.target.id === 'filters') return searchList(event.target);
  const values = {};
  for (const [key, raw] of new FormData(event.target)) {
    const value = raw.trim();
    if (!value && key !== 'image') return errorMessage('空欄または空白のみの項目があります。');
    const max = Number(event.target.elements.namedItem(key)?.dataset.limit);
    if (max && Array.from(value).length > max)
      return errorMessage(
        key === 'image'
          ? `画像URLは${LIMIT.image}文字以内で入力してください。`
          : '未入力または文字数の上限を超えています。'
      );
    values[key] = value;
  }
  if (event.target.id === 'adjust') dialogs.previewPoints(values);
  else if (event.target.id === 'modal') dialogs.submit(values);
});

/** ボタン別の操作受付 */
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-act]');
  if (!button || !navigation.active || button.disabled) return;
  const { act, id } = button.dataset;
  if (act === 'close') return navigation.closeTablet();
  if (act === 'cancel' && dialog.classList.contains('zoom')) return dialog.close();
  if (!navigation.canInput) return;
  toast.hidden = true;
  switch (act) {
    case 'back-detail':
      return dialogs.requestDetail(dialogs.currentOrder.id);
    case 'cancel':
      return dialog.close();
    case 'clear-image':
      return dialogs.clearImage();
    case 'zoom':
      return dialogs.zoom(button);
    case 'mode':
      return navigation.selectSection(id);
    case 'tab':
      return navigation.navigate(id);
    case 'clear-filters':
      return navigation.search({});
    case 'next':
      return navigation.next();
    case 'prev':
      return navigation.previous();
    case 'reload':
      return navigation.reload();
    case 'apply':
      return dialogs.reviewRequest(Number(id));
    case 'detail':
      return dialogs.requestDetail(Number(id));
    case 'claim':
      return dialogs.reviewClaim(Number(id));
    case 'stock':
      return dialogs.reviewStock(Number(id));
    case 'withdraw':
      return dialogs.reviewCancel(Number(id));
    case 'reject':
    case 'unstock':
      return dialogs.reviewDecision(act, Number(id));
    case 'edit-car':
      return navigation.editCar(Number(id));
    case 'edit-event':
      return dialogs.editor('event', Number(id));
    case 'delete-car':
      return dialogs.confirmDelete(true, Number(id));
    case 'delete-event':
      return dialogs.confirmDelete(false, Number(id));
  }
});

/** Escキーによるダイアログ・タブレットの終了処理 */
document.addEventListener('keydown', (event) => {
  if (document.body.hidden || event.key !== 'Escape') return;
  event.preventDefault();
  if (!dialog.open) navigation.closeTablet();
  else if (navigation.canInput || dialog.classList.contains('zoom')) dialog.close();
});

/** 端末の起動・終了とデータ変更通知の受付 */
window.addEventListener('message', ({ data }) => {
  if (data?.type === 'close') navigation.hide();
  else if (data?.type === 'changed') navigation.onChange(data.scope);
  else if (data?.type === 'open' && data.data) navigation.open(data.data);
});

/** 共有デモの初期表示とURLによる画面切替 */
if (demo) {
  window.addEventListener('hashchange', () => {
    if (!navigation.canInput) return;
    dialog.close();
    navigation.selectSection(demo.view);
  });
  demo.open();
}
