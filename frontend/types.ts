/**
 * Типы данных, которые Rust-сервер dump внедряет во фронтенд.
 *
 * Источник истины: `src/server.rs` (структуры `IndexData`, `EditData`,
 * `PathItem`, `PathType`, `DataKind`) и `src/error.rs` (`DumpErrorCode`).
 * Подробное описание семантики каждого поля — см. SPEC.md.
 *
 * Эти типы 1-в-1 отражают то, что `serde_json` сериализует на стороне
 * сервера (unit-варианты enum сериализуются просто как строка с именем
 * варианта).
 */

/** Тип элемента в листинге директории. */
export type PathType = "Dir" | "SymlinkDir" | "File" | "SymlinkFile";

/** Какой "режим" страницы прислал сервер. */
export type DataKind = "Index" | "Edit" | "View";

/** Один файл/папка в листинге директории. */
export interface PathItem {
  path_type: PathType;
  /** Имя файла/папки (не полный путь, без ведущего/конечного слэша). */
  name: string;
  /** Unix-время модификации в миллисекундах, 0 если недоступно. */
  mtime: number;
  /**
   * Для файла — размер в байтах.
   * Для папки — количество элементов внутри неё, максимум `MAX_SUBPATHS_COUNT` (1000);
   * если реальных элементов больше, сервер всё равно пришлёт 1000 — показывай как ">999".
   */
  size: number;
  etag: string | null;
  /** Можно ли перезаписать/заменить именно эту запись (с учётом ACL). */
  allow_upload: boolean;
  /** Можно ли удалить/переименовать именно эту запись (с учётом ACL). */
  allow_delete: boolean;
  /**
   * Для папки: содержит ли она (рекурсивно) путь с более строгими правами,
   * чем у самой папки. Если true — рекурсивные операции (move/delete всей
   * папки) должны быть запрещены в UI, иначе сервер всё равно их отклонит
   * с кодом ошибки `readonly-descendant`.
   */
  readonly_descendant: boolean;
}

/** Общие поля, которые есть и в IndexData, и в EditData. */
interface BaseData {
  /** Абсолютный путь текущей директории/файла, например "/docs/" или "/docs/a.txt". */
  href: string;
  /** Значение --path-prefix, с которым запущен сервер (обычно "/"). */
  uri_prefix: string;
  /** Можно ли вообще загружать/перезаписывать что-то по этому пути. */
  allow_upload: boolean;
  /** Можно ли вообще удалять что-то по этому пути. */
  allow_delete: boolean;
  /** Включена ли аутентификация (есть ли пользователи в правилах доступа). */
  auth: boolean;
  /** Имя залогиненного пользователя, иначе null. */
  user: string | null;
}

/** Данные для страницы листинга директории (`kind === "Index"`). */
export interface IndexData extends BaseData {
  kind: "Index";
  /** Разрешён ли поиск (?q=) флагом --allow-search. */
  allow_search: boolean;
  /** Разрешено ли скачивание .zip (?zip) флагом --allow-archive. */
  allow_archive: boolean;
  /** false, если директории физически ещё нет (будет создана при первой загрузке файла). */
  dir_exists: boolean;
  /** Содержимое директории. Уже отсортировано сервером (см. SPEC.md §5.1). */
  paths: PathItem[];
}

/** Данные для страниц редактора/просмотра файла (`kind === "Edit" | "View"`). */
export interface EditData extends BaseData {
  kind: "Edit" | "View";
  /**
   * true, если файл <= 4MiB и выглядит как текст — тогда можно (и нужно)
   * дозапросить содержимое файла и отрендерить текстовый редактор/вьювер.
   * false — файл слишком большой или бинарный; показывай сообщение об
   * ошибке или <iframe> для подходящих по расширению форматов.
   */
  editable: boolean;
}

/** Данные, которые сервер кладёт в `__INDEX_DATA__` (как base64(JSON)). */
export type ServerData = IndexData | EditData;

/**
 * window.location.search, который читает/пишет клиентский UI для
 * состояния поиска и сортировки листинга.
 */
export interface UiQueryParams {
  /** Текущий поисковый запрос. */
  q?: string;
  /** Колонка сортировки. */
  sort?: "name" | "mtime" | "size";
  /** Направление сортировки. */
  order?: "asc" | "desc";
}

/**
 * Машиночитаемый код ошибки из заголовка ответа `X-Dump-Error-Code`.
 * Присутствует на всех REST-эндпоинтах (не на WebDAV-методах, те отвечают
 * DAV XML телом без этого заголовка). См. таблицу в SPEC.md §6 для
 * HTTP-статуса и сообщения по умолчанию, соответствующих каждому коду.
 */
export type DumpErrorCode =
  | "invalid-path"
  | "invalid-upload-offset"
  | "invalid-depth"
  | "invalid-destination"
  | "forbidden"
  | "readonly-descendant"
  | "upload-disabled"
  | "delete-disabled"
  | "hash-disabled"
  | "is-a-directory"
  | "internal-error"
  | "archive-disabled"
  | "missing-upload-offset"
  | "already-exists"
  | "method-not-allowed"
  | "precondition-failed"
  | "destination-exists";

/** Заголовок ответа, в котором сервер присылает DumpErrorCode. */
export const ERROR_CODE_HEADER = "x-dump-error-code" as const;

/**
 * Максимальное число элементов, которое сервер когда-либо положит в
 * `PathItem.size` для директории (см. комментарий к полю `size` выше).
 */
export const MAX_SUBPATHS_COUNT = 1000;

/**
 * Декодирует base64-строку из `__INDEX_DATA__` в UTF-8-safe способом
 * (обычный `atob` ломается на не-ASCII именах файлов, т.к. даёт
 * byte-string, а не честный UTF-8).
 */
export function decodeIndexData(base64String: string): ServerData {
  const binString = atob(base64String);
  const len = binString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binString.charCodeAt(i);
  }
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json) as ServerData;
}

/**
 * Достаёт PathItem[] и т.п. по значению, прочитанному из
 * `<template id="index-data">`, например:
 *
 *   const raw = document.getElementById('index-data')!.textContent!;
 *   const data = decodeIndexData(raw);
 *   if (data.kind === 'Index') { ... } else { ... }
 */
