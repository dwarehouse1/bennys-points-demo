/**
 * 車両・イベントの掲載編集
 *
 * 掲載内容の入力、車種の選択、画像のプレビュー、保存・削除の確認を扱う。
 */

import { LIMIT, IMAGE_URL_ERROR, imageUrl } from '../rules.js';
import { $, dialog, rows, esc, btn, photo, field, area, amountField, errorMessage } from './components.js';

/** 車種選択欄の初期化 */
function setupVehiclePicker(options, obj, cars) {
  const search = $('#vehicle-search'),
    list = $('#vehicle-list'),
    name = dialog.querySelector('[name="name"]');
  const listed = new Set(cars.filter((car) => car.id !== obj.id).map((car) => car.model));
  const choices = rows(options)
    .filter((car) => !listed.has(car.model))
    .sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.brand.localeCompare(b.brand, 'ja'));
  if (obj.id && !choices.some((car) => car.model === obj.model)) {
    choices.unshift({ model: obj.model, name: obj.name, brand: '登録情報なし' });
  }
  const normalize = (s) => s.normalize('NFKC').toLowerCase();
  const labels = choices.map((car) => (car.brand ? `${car.name}（${car.brand}）` : car.name));
  const keys = labels.map(normalize);
  const selection = () => (list.value === '' ? null : choices[Number(list.value)]);

  /** 車名・メーカーによる候補の絞り込み */
  function filter(selected) {
    const words = normalize(search.value).trim().split(/\s+/);
    const items = document.createDocumentFragment();
    for (const [i, label] of labels.entries()) {
      if (words.every((word) => keys[i].includes(word))) items.append(new Option(label, String(i)));
    }
    list.replaceChildren(items);
    if (!list.length) {
      const empty = new Option(choices.length ? '該当する車種はありません' : '選択できる車種はありません', '');
      empty.disabled = true;
      list.add(empty);
    }
    list.value = String(choices.findIndex((car) => car.model === selected));
    list.selectedOptions[0]?.scrollIntoView({ block: 'nearest' });
  }
  filter(obj.model);

  /** 車種検索とキーボードによる候補選択 */
  search.addEventListener('input', () => filter(selection()?.model));
  search.addEventListener('keydown', (event) => {
    if (event.isComposing || !['Enter', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    list.focus();
  });
  const image = dialog.querySelector('[name="image"]');

  /** 車種変更時の掲載名・画像の初期値設定 */
  let imageEdited = false;
  image.addEventListener('input', () => {
    imageEdited = true;
  });
  list.addEventListener('change', () => {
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

/** 交換車両・イベントの登録・編集ダイアログ */
export function createEditor({ current, modal, save }) {
  function editor(type, id, options) {
    const { home } = current();
    const car = type === 'car';
    const obj = (car ? home.cars : home.events).find((v) => v.id === id) || {};
    let selectedVehicle;
    const fields = car
      ? `<div class="vehicle-picker">
         <label>車種<input id="vehicle-search" type="search" placeholder="車名・メーカーで検索"></label>
         <select id="vehicle-list" size="5" aria-label="車種の候補" required></select>
       </div>` +
        '<div class="fields">' +
        field('掲載名', 'name', LIMIT.carName, obj.name) +
        amountField('必要ポイント（pt）', LIMIT.exchangePoints, obj.cost) +
        '</div>'
      : field('イベント名', 'title', LIMIT.eventTitle, obj.title) +
        field(
          '開催日時（日本時間）',
          'starts',
          LIMIT.eventDateTime,
          obj.starts?.replace(' ', 'T'),
          'type="datetime-local" step="60" min="1000-01-01T00:00" max="9999-12-31T23:59"'
        ) +
        area('内容', 'body', LIMIT.eventBody, obj.body);
    const body =
      fields +
      `<div class="edit-image"><div id="preview">${photo(obj.image, obj.name || obj.title || '', false)}</div>
    <div><label>画像URL<input name="image" type="url" data-limit="${LIMIT.image}" placeholder="https://" value="${esc(obj.image)}"></label>
    <button type="button" class="image-delete" data-act="clear-image" ${obj.image ? '' : 'disabled'}>画像を削除</button></div></div>`;
    modal(
      (car ? '車両' : 'イベント') + (id ? '編集' : '追加'),
      body,
      '保存',
      (values) => {
        const args = { id: obj.id, ...values };
        if (args.image && !imageUrl(args.image)) return errorMessage(IMAGE_URL_ERROR);
        if (car) {
          const selected = selectedVehicle();
          if (!selected) return errorMessage('車種を選択してください。');
          args.model = selected.model;
          args.cost = Number(args.amount);
          delete args.amount;
        } else args.starts = args.starts.replace('T', ' ');
        save(car ? 'saveCar' : 'saveEvent', args, '保存しました');
      },
      { remove: id ? btn('delete-' + type, '削除', id, 'danger') : '' }
    );
    if (car) selectedVehicle = setupVehiclePicker(options, obj, home.cars);
  }

  /** 交換車両・イベントの削除確認 */
  function confirmDelete(car, id) {
    const { home } = current();
    const obj = (car ? home.cars : home.events).find((v) => v.id === id);
    modal(
      car ? '車両削除' : 'イベント削除',
      `<p>${esc(car ? obj.name : obj.title)}</p>`,
      '削除',
      () => save(car ? 'deleteCar' : 'deleteEvent', { id }, '削除しました'),
      { style: 'danger' }
    );
  }

  /** 画像URLの入力に応じた削除ボタンの制御 */
  dialog.addEventListener('input', (event) => {
    if (event.target.name === 'image')
      dialog.querySelector('[data-act="clear-image"]').disabled = !event.target.value;
  });

  /** 画像URL変更時のプレビュー反映 */
  dialog.addEventListener('change', (event) => {
    if (event.target.name === 'image') previewImage(event.target);
  });

  /** 画像の明示的な削除 */
  function clearImage() {
    const image = dialog.querySelector('[name="image"]');
    image.value = '';
    image.dispatchEvent(new Event('input', { bubbles: true }));
    previewImage(image);
  }
  return { editor, confirmDelete, clearImage };
}

/** 登録画像のプレビュー更新 */
function previewImage(input) {
  dialog.querySelector('[data-act="clear-image"]').disabled = !input.value;
  $('#preview').innerHTML = photo(input.value.trim(), '', false);
}
