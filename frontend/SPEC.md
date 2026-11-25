# Спецификация фронтенд-контракта dump

Источник: анализ `src/server.rs`, `src/noscript.rs`, `src/error.rs`,
`src/args.rs` и текущих `assets/index.html|css|js` версии dump 0.47.0.

Эта спецификация описывает **контракт между Rust-сервером и браузерным UI**.
Она не предписывает, как должен выглядеть или быть написан новый фронтенд —
только то, что сервер гарантированно отдаёт и что он ожидает получить в ответ.

---

## 1. Общая архитектура

- Сервер — `hyper`-based HTTP(+WebDAV) сервер, раздающий файловую систему.
- UI — не SPA в привычном смысле (без client-side роутинга по "страницам").
  Для каждого запроса сервер решает, какой "режим" страницы отдать, и один и
  тот же `index.html` используется для всех трёх режимов:

  | kind (`DATA.kind`) | Когда отдаётся | Назначение |
  |---|---|---|
  | `"Index"` | `GET`/`HEAD` директории | листинг файлов/папок, загрузка, поиск, zip |
  | `"Edit"` | `GET файл?edit` | текстовый редактор (если файл "редактируемый") |
  | `"View"` | `GET файл?view` | просмотр файла только для чтения |

- Встроенные ассеты компилируются в бинарник:
  ```rust
  const INDEX_HTML: &str = include_str!("../assets/index.html");
  const INDEX_CSS: &str = include_str!("../assets/index.css");
  const INDEX_JS: &str  = include_str!("../assets/index.js");
  const FAVICON_ICO: &[u8] = include_bytes!("../assets/favicon.ico");
  ```
  Их можно переопределить флагом `--assets <dir>` / `DUMP_ASSETS` без
  модификации Rust-кода (см. раздел 7).

- Помимо JS-версии UI, сервер умеет сам генерировать **no-JS fallback**
  (`src/noscript.rs`) — простую HTML-таблицу без всякого CSS/JS. Он
  активируется:
  - автоматически по `User-Agent` для `lynx/`, `w3m/`, `links `, `elinks/`,
    `curl/`, `wget/`, `httpie/`, `aria2/`;
  - вручную параметром `?noscript` в URL (на него и редиректит
    `<noscript><meta http-equiv="refresh" content="0; url=?noscript"></noscript>`
    в `<head>` твоего `index.html`, если в браузере отключён JS).

  Этот fallback **полностью генерируется сервером** и не использует твои
  ассеты вообще — ничего специально реализовывать для него не нужно, кроме
  вышеупомянутого `<noscript>` тега в `<head>`, чтобы редирект срабатывал.

---

## 2. HTML-контракт: что обязано быть в `index.html`

Сервер держит HTML как строку и перед отправкой клиенту применяет
**текстовую замену плейсхолдеров** (`render_html`, вызывается для каждой
отдаваемой страницы и для кастомной `404.html`):

```rust
fn render_html(&self, html: &str) -> String {
    html.replace("__ASSETS_PREFIX__", &format!("{}{}", self.args.uri_prefix, self.assets_prefix))
        .replace("__PATH_PREFIX__", &self.args.uri_prefix)
}
```

Затем отдельно (уже после `render_html`) подставляется:

```rust
.replace("__INDEX_DATA__", &index_data) // index_data = base64(JSON.stringify(IndexData | EditData))
```

### 2.1 `__ASSETS_PREFIX__` — обязателен

Абсолютный путь, под которым сервер отдаёт файлы ассетов, например
`/__dump_v0.47.0__/`. Значение **генерируется сервером** (версия пакета +
`--path-prefix`), никогда не хардкодь его — используй только через
плейсхолдер. Подставляй его перед **каждой** ссылкой на свой бандл:

```html
<link rel="icon" href="__ASSETS_PREFIX__favicon.ico">
<link rel="stylesheet" href="__ASSETS_PREFIX__assets/index-abc123.css">
<script type="module" src="__ASSETS_PREFIX__assets/index-abc123.js"></script>
```

Если использовать обычный относительный путь (`assets/index.js`) — он будет
резолвиться относительно *текущей просматриваемой директории*, а не места,
где реально лежат твои ассеты, и сломается при заходе в любую вложенную
папку. Абсолютный путь от корня (`/assets/index.js`) тоже не подходит — так
сервер попытается отдать файл `assets/index.js` из раздаваемой файловой
системы (`--path-prefix`), а не из твоих ассетов.

### 2.2 `__PATH_PREFIX__` — опционален

Значение `--path-prefix`, с которым запущен dump (по умолчанию `/`). Нужен,
только если строишь абсолютные ссылки сам, а не берёшь их из `location.href`
(как делает текущий UI). Можно не использовать вовсе.

### 2.3 `__INDEX_DATA__` — обязателен

Должен встречаться ровно один раз, как текстовое содержимое какого-то
элемента, который твой JS прочитает **до** парсинга (не исполняется как
скрипт, так что `<template>` — самый безопасный выбор, как сейчас):

```html
<template id="index-data">__INDEX_DATA__</template>
```

Сервер подставляет сюда **base64 от `JSON.stringify(data)`**, где `data` —
`IndexData` (для kind `Index`) или `EditData` (для kind `Edit`/`View`), см.
раздел 3. Base64 выбран специально, чтобы в данных могли быть любые символы
(кавычки, `<`, `&`, непечатаемые) без необходимости HTML-экранирования.

Декодировать обычным `atob` + `JSON.parse` **недостаточно**, если в именах
файлов есть не-ASCII символы — `atob` даёт byte-string, а не UTF-8. Нужен
безопасный для Unicode декодер, например (взято из текущего `index.js`,
можно использовать как есть):

```js
function decodeBase64(base64String) {
  const binString = atob(base64String);
  const len = binString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binString.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

const data = JSON.parse(decodeBase64(document.getElementById('index-data').innerHTML));
```

### 2.4 Прочее, что стоит сохранить в `<head>`

```html
<noscript>
  <meta http-equiv="refresh" content="0; url=?noscript">
</noscript>
```
Без этого у пользователей с отключённым JS не будет рабочего fallback.

### 2.5 `404.html` (опционально)

Если задан `--error-page <path>` (операторская настройка, не обязана жить в
той же папке, что и остальные ассеты) и директория/файл не найдены —
сервер читает этот файл **с диска на каждый запрос** (в отличие от
`index.html`, который читается один раз при старте) и прогоняет через тот же
`render_html` (т.е. `__ASSETS_PREFIX__`/`__PATH_PREFIX__` там тоже доступны,
а `__INDEX_DATA__` — нет, там нет данных листинга).

---

## 3. Формат данных (JSON в `__INDEX_DATA__`)

TypeScript-описание — см. [`types.ts`](./types.ts). Коротко:

```ts
type DataKind = "Index" | "Edit" | "View";
type PathType = "Dir" | "SymlinkDir" | "File" | "SymlinkFile";

interface PathItem {
  path_type: PathType;
  name: string;            // имя файла/папки (не полный путь)
  mtime: number;           // unix ms, 0 если недоступно
  size: number;            // байты для файла; для папки — число элементов внутри (см. ниже)
  etag: string | null;
  allow_upload: boolean;   // можно ли перезаписать/удалить+создать именно эту запись
  allow_delete: boolean;
  readonly_descendant: boolean; // внутри (для папки) есть read-only потомок — нельзя делать recursive move/delete
}

interface IndexData {
  href: string;            // абсолютный путь текущей директории, например "/docs/"
  kind: "Index";
  uri_prefix: string;      // --path-prefix сервера
  allow_upload: boolean;   // можно ли вообще что-то загружать/удалять В ЭТОЙ директории
  allow_delete: boolean;
  allow_search: boolean;   // включён ли ?q= поиск (флаг --allow-search)
  allow_archive: boolean;  // включено ли скачивание zip (флаг --allow-archive)
  dir_exists: boolean;     // false, если папки физически ещё нет (будет создана при первой загрузке)
  auth: boolean;           // включена ли аутентификация вообще (есть пользователи в правилах)
  user: string | null;     // имя залогиненного пользователя, либо null/"" для анонима
  paths: PathItem[];       // уже отсортировано по умолчанию по имени; папки впереди файлов
}

interface EditData {
  href: string;
  kind: "Edit" | "View";
  uri_prefix: string;
  allow_upload: boolean;
  allow_delete: boolean;
  auth: boolean;
  user: string | null;
  editable: boolean;       // true, если файл ≤4MiB и похож на текст (детектится по содержимому)
}
```

Важные нюансы:

- `size` для папки — это **количество элементов внутри**, максимум `1000`
  (константа `MAX_SUBPATHS_COUNT`); если реальных элементов больше — сервер
  присылает именно `1000`, и твой UI должен показывать это как `>999`
  (как делает нынешний `formatDirSize`), а не буквально "1000 items".
- `allow_upload`/`allow_delete` в `IndexData`/`EditData` — это права на
  **текущую** директорию/файл. Права на **конкретный элемент списка** лежат
  в `PathItem.allow_upload/allow_delete`. UI обязан использовать именно их
  для рендера кнопок у каждой строки — то, что можно загружать в директорию
  в целом, не значит, что можно удалить/переименовать любой конкретный файл
  в ней (есть ACL-правила с разным доступом на подпути).
- Текущий UI показывает столбец действий "Move"/"Delete" **для всей
  таблицы**, если право есть хотя бы у директории или хотя бы у одной строки,
  а для конкретных строк без права рисует неактивную (`disabled`,
  `opacity: .35`) иконку с подсказкой через `title`, вместо того чтобы
  скрывать её совсем — это сохраняет выравнивание таблицы. Поведение можно
  менять, но сама идея раздельных прав на уровне элемента — часть API,
  это нужно учитывать.
- `editable: false` в `EditData` означает "сервер не может(не хочет)
  открыть файл как текст" — либо он больше `4194304` байт
  (`EDITABLE_TEXT_MAX_SIZE`), либо бинарный (эвристика по содержимому). В
  этом случае показывать текстовый редактор нельзя; делай либо `<iframe>`
  для определённых расширений (см. ниже), либо сообщение "нельзя
  редактировать".
- Список расширений, которые стоит встраивать через `<iframe>` вместо
  текстового редактора, когда `editable === false` (из текущего `index.js`,
  можно расширять по вкусу — сервер это не регламентирует):
  `.pdf .jpg .jpeg .png .gif .bmp .svg .mp4 .mov .avi .wmv .flv .webm .mp3 .ogg .wav .m4a`.

---

## 4. Query-параметры (`window.location.search`)

Параметры, которые читает сам клиентский UI (не путать с теми, что уходят
на сервер — см. раздел 5, они частично совпадают):

| параметр | значение | назначение в UI |
|---|---|---|
| `q` | строка | текущий поисковый запрос — префилл поля поиска |
| `sort` | `name` \| `mtime` \| `size` | текущая колонка сортировки — для стрелочки в заголовке |
| `order` | `asc` \| `desc` | текущее направление — для стрелочки |

Эти параметры нужно и читать (для рендера состояния UI), и писать (как query
string в ссылках заголовков таблицы и формы поиска) — сервер применяет
сортировку/поиск **только если они реально присутствуют в URL запроса**.

---

## 5. HTTP API (полный список используемых эндпоинтов)

Все ответы с ошибками (кроме WebDAV-методов, см. 5.8) содержат заголовок
`X-Dump-Error-Code: <code>` — см. таблицу кодов в разделе 6. Статус и
заголовок возвращаются даже если тело пустое.

### 5.1 Листинг директории

`GET`/`HEAD /path/to/dir/` (с завершающим `/`)

Поведение зависит от query-флагов, проверяются в таком порядке:

1. `?zip` — скачать всю папку как `.zip` (требует `allow_archive`, иначе
   `404` + `ArchiveDisabled`). Ответ: `Content-Type: application/zip`,
   `Content-Disposition: attachment; filename="<name>.zip"`, потоковая
   стрим-упаковка без Content-Length.
2. `?q=<term>` — поиск по имени файла (регистронезависимо, `contains`,
   рекурсивно по всей поддиректории), требует `allow_search`. Если `q`
   пустой — ведёт себя как обычный листинг.
3. иначе — обычный листинг текущей директории (не рекурсивный).

Дополнительные флаги, которые можно комбинировать с любым из вариантов выше:

- `?json` — вернуть `IndexData` как `application/json` вместо HTML
  (полезно для собственных дебаг-тулов, UI обычно его не использует для
  рендера страницы — HTML уже содержит те же данные).
- `?simple` — вернуть голый список имён, по одному на строку, с `/` на конце
  для папок, `text/html` content-type но фактически plain text. Используется
  внешними скриптами/curl, не используется web-UI.
- `?sort=name|mtime|size&order=asc|desc` — сортировка (см. раздел 4).
  Каталоги и файлы сортируются раздельно и каталоги всегда идут первыми, что
  бы ни было задано в `order`. Без `sort` — сортировка по имени (natural
  sort через `alphanumeric_sort`, asc, каталоги первыми).
- `?noscript` — отдать `noscript`-версию HTML листинга вместо обычной
  страницы (сервер подставляет это сам при детекте no-JS браузера/юзер-агента,
  вручную дёргать не нужно).

Если ни одна комбинация выше не подошла (обычный браузерный GET без флагов)
— отдаётся `index.html` с `kind: "Index"` и base64 JSON в `__INDEX_DATA__`.

### 5.2 Содержимое файла

- `GET /path/to/file` — отдать сырое содержимое файла. Поддерживает
  `Range`/`If-Range`/`If-Modified-Since`/`If-None-Match`/`ETag` — обычная
  статика, браузер (и `<a download>`) справляется сам, UI ничего особого
  делать не должен, кроме как ссылаться на этот URL.
- `GET /path/to/file?json` — метаданные файла как JSON (не обязателен UI).
- `GET /path/to/file?edit` — HTML-страница редактора, `kind: "Edit"`.
- `GET /path/to/file?view` — HTML-страница просмотра, `kind: "View"`.
- `GET /path/to/file?hash` — вернуть `text/plain` sha256 файла (требует
  `--allow-hash`, иначе `403 HashDisabled`).

На странице `?edit`/`?view` сам текст файла **не встраивается** в
`__INDEX_DATA__` — его нужно дозапросить отдельно:

```js
const res = await fetch(location.href.split(/[?#]/)[0]); // базовый URL без query
const contentType = res.headers.get('content-type'); // "text/plain; charset=windows-1251" и т.п.
// если charset не utf-8 — читать как arrayBuffer и декодировать TextDecoder(charset),
// иначе — res.text()
```
(сервер детектит charset через `chardetng`, не всегда это `utf-8`).

### 5.3 Загрузка файлов

- `PUT /path/to/file` — создать/перезаписать файл целиком, тело запроса —
  содержимое файла.
  - `201 Created`, если файла не было.
  - `204 No Content`, если перезаписали существующий (требует
    **одновременно** `allow_upload` и `allow_delete`, если файл не пустой;
    если прав на delete нет и файл не пустой — `403 DeleteDisabled`).
  - `403 UploadDisabled`, если `allow_upload=false`.
  - `403 IsADirectory`, если путь — директория.
- `PATCH /path/to/file` — **докачка/дозапись** существующего файла, без тела
  или с частью файла в теле. Обязателен заголовок `X-Update-Range`:
  - `X-Update-Range: append` — дописать тело в конец файла.
  - `X-Update-Range: bytes=<start>-` (обычный HTTP Range-синтаксис,
    используется только первый диапазон) — записать тело начиная с байта
    `<start>`, перезаписывая хвост файла с этой позиции (нужен
    `allow_delete`, если `<start> < текущий_размер`, иначе `403 DeleteDisabled`).
  - Без заголовка — `405 MissingUploadOffset`.
  - Неправильный формат — `400 InvalidUploadOffset`.
  - Если файла не существует — `404`.
  - Успех: `204 No Content`.
- `HEAD /path/to/file` — используется перед PATCH, чтобы узнать, сколько
  байт уже загружено (`Content-Length` ответа) — так реализуется возобновление
  прерванной загрузки (ретрай): если `HEAD` вернул `200` — продолжаем с
  `X-Update-Range: append` от `content-length`; иначе заливаем файл заново
  обычным `PUT`.

  > Серверное поведение, которое стоит повторить в UX: если `PUT` большого
  > файла (≥20MiB) обрывается — сервер **оставляет частично записанный
  > файл на диске**, чтобы его можно было докачать через `PATCH`. Если файл
  > меньше 20MiB — сервер сам удаляет недокачанный файл, и ретрай должен
  > заново делать `PUT` с нуля, а не `PATCH`.

- Создание файла "с нуля" через форму "New File" — это просто
  `PUT` с пустым телом, затем редирект на `?edit`.
- Создание папки — не `PUT`, см. 5.5.

Рекомендуемые (не обязательные сервером, но ожидаемые UX) детали загрузки:
- Drag-and-drop поддерживает **папки** через `DataTransferItem.webkitGetAsEntry()`
  + рекурсивный обход `entry.createReader().readEntries()`; имя для PUT —
  `encodeURIComponent` на каждый сегмент пути, собранный через `/`.
  Если `webkitGetAsEntry` недоступен (Safari старых версий/не-Chromium) —
  деградировать до плоского списка файлов `e.dataTransfer.files`.
- Ограничивать параллельные загрузки одной константой (в текущем UI —
  `DUMP_MAX_UPLOADINGS = 1`, т.е. строго последовательно) — сервер этого не
  требует, но защищает и сервер, и UX от одновременных конфликтов на больших
  папках.
- Вешать `beforeunload`, пока есть активные/в очереди загрузки.

### 5.4 Удаление

`DELETE /path/to/file-or-dir`

- `204 No Content` при успехе.
- `403 DeleteDisabled`, если `allow_delete=false`.
- `403 ReadonlyDescendant`, если удаляется директория, внутри которой есть
  путь с более строгими правами (рекурсивное удаление задело бы то, что
  напрямую удалять нельзя).
- `404`, если не существует.

### 5.5 Создание директории

Кастомный HTTP-метод `MKCOL /path/to/new-dir` (без тела).

- `201 Created`.
- `403 UploadDisabled`, если `allow_upload=false`.
- `405 AlreadyExists`, если путь уже существует.

### 5.6 Перемещение/переименование и копирование

Кастомные методы `MOVE`/`COPY /path/to/source` с обязательным заголовком
`Destination: <абсолютный URL на том же сервере>` и опциональным
`Overwrite: F` (любое другое значение или отсутствие заголовка = разрешить
перезапись, по умолчанию `true`).

- `MOVE` — требует **и** `allow_upload`, **и** `allow_delete`. `204` при
  успехе. `412 DestinationExists`, если назначение существует и
  `Overwrite: F`. `400 InvalidDestination`, если назначение вне раздаваемого
  корня или некорректно. `403 ReadonlyDescendant`, если перемещается
  директория с защищённым потомком.
- `COPY` — требует `allow_upload`; если назначение существует и будет
  перезаписано — требует ещё и `allow_delete`. Работает **только для
  файлов**, не для директорий (`403 IsADirectory`). (Текущий web-UI не
  использует `COPY` — доступен только через WebDAV-клиенты, но ты можешь
  задействовать его в своём UI, например для "Дублировать файл".)

Пример построения `Destination` для "Move & Rename" (как в текущем `index.js`):

```js
const prefix = DATA.uri_prefix.slice(0, -1); // uri_prefix уже оканчивается на "/"
const filePath = decodeURIComponent(new URL(fileUrl).pathname.slice(prefix.length));
const newPath = prompt("Новый путь", filePath); // например "/docs/renamed.txt"
const newFileUrl = origin + prefix + newPath.split("/").map(encodeURIComponent).join("/");
fetch(fileUrl, { method: "MOVE", headers: { Destination: newFileUrl } });
```

### 5.7 Аутентификация

Базовая/дайджест HTTP-аутентификация настраивается флагами запуска сервера
(`--auth`), UI с ней напрямую не работает (браузер сам показывает системный
диалог), но есть три специальных эндпоинта для интеграции с UI:

- Кастомный метод `CHECKAUTH /current/path[?login]` — "тихая" проверка
  текущих кредов:
  - Если уже залогинен — `2xx`, тело = имя пользователя.
  - Если анонимус и анонимный доступ даёт **read-write** на этот путь —
    `2xx`, пустое тело (считаем "как бы залогинен").
  - Если анонимус без read-write **или** явно передан `?login` — отвечает
    `401` с `WWW-Authenticate` (т.е. браузер покажет нативный логин-попап).
  - Используется и перед каждой операцией записи (как "ленивый" логин по
    требованию — чтобы не спамить диалогом, пока не понадобилось), и явной
    кнопкой "Login" с `?login`, чтобы форсировать диалог сразу.
- Кастомный метод `LOGOUT /current/path` — всегда отвечает `401` с
  `WWW-Authenticate`; это заставляет браузер забыть закэшированные Basic-креды
  для realm'а `DUMP`. После вызова — просто перезагрузить страницу
  (`location.reload()`/`location.href = location.href`), иначе кнопка
  логаута ничего не покажет.
- `?tokengen` (на `GET` того же пути, который собираешься скачивать) —
  вернуть `text/plain` короткоживущий (3 дня) подписанный токен для текущего
  пользователя+пути. Дальше его можно подставить как `?token=<значение>` в
  **любой** запрос (включая обычные `<a href>` без заголовков) как
  альтернативу `Authorization`. Нужно для ссылок "скачать", которые должны
  работать по прямому клику без повторного Basic-попапа. Нельзя
  сгенерировать новый токен запросом, который сам уже аутентифицирован через
  `?token=` (защита от бесконечного продления шаринг-ссылки) — сервер ответит
  `401`.

  Паттерн использования (как в текущем `index.js`, атрибут `class="dlwt"` —
  "download with token" — вешается на все ссылки скачивания, когда
  `DATA.user` непустой):
  ```js
  link.addEventListener('click', async (e) => {
    e.preventDefault();
    const url = new URL(link.href);
    url.searchParams.set('tokengen', '');
    const token = await (await fetch(url)).text();
    const real = new URL(link.href);
    real.searchParams.set('token', token);
    // создать временный <a download> с real.href и кликнуть по нему
  });
  ```

`DATA.auth` (`true`/`false`) говорит, включена ли аутентификация вообще
(есть ли пользователи в правилах доступа) — если `false`, UI может вообще не
показывать кнопки Login/Logout.

### 5.8 WebDAV-методы (не обязательны для web-UI)

Сервер также отвечает на `OPTIONS`, `PROPFIND`, `PROPPATCH`, `LOCK`,
`UNLOCK` для совместимости с WebDAV-клиентами (Finder, проводник Windows и
т.п.). Эти ответы — XML (DAV), не JSON, и **не несут**
`X-Dump-Error-Code`. Веб-UI их не вызывает и может полностью
игнорировать — упомянуты для полноты картины, чтобы не перепутать со
своими REST-эндпоинтами.

---

## 6. Коды ошибок (`X-Dump-Error-Code`)

Любая ошибка REST-эндпоинтов (не WebDAV) возвращает один из этих кодов в
заголовке `X-Dump-Error-Code`, плюс обычно текстовое тело с тем же
сообщением (может быть пустым — см. колонку "тело"):

| код | HTTP статус | тело по умолчанию | когда |
|---|---|---|---|
| `invalid-path` | 400 | "Invalid Path" | путь не резолвится (`..`, спецсимволы и т.п.) |
| `invalid-upload-offset` | 400 | "Invalid X-Update-Range Header" | битый заголовок в `PATCH` |
| `invalid-depth` | 400 | "Invalid depth: only 0 and 1 are allowed." | WebDAV `Depth`, не актуально для web-UI |
| `invalid-destination` | 400 | "Invalid Destination" | `MOVE`/`COPY`: `Destination` вне корня/битый |
| `forbidden` | 403 | "Forbidden" | общий отказ прав доступа |
| `readonly-descendant` | 403 | "Forbidden: the target directory contains read-only entries" | рекурсивная операция задела бы защищённый путь |
| `upload-disabled` | 403 | "Forbidden: upload is disabled" | `allow_upload=false` на этом пути |
| `delete-disabled` | 403 | "Forbidden: delete is disabled" | `allow_delete=false` на этом пути |
| `hash-disabled` | 403 | "Forbidden: hash is disabled" | `?hash` без `--allow-hash` |
| `is-a-directory` | 403 | "Forbidden: target is a directory" | `PUT`/`COPY` на директорию |
| `internal-error` | 403 | "Forbidden: failed to access the directory" | внутренняя ошибка листинга |
| `archive-disabled` | 404 | "Not Found" | `?zip` без `--allow-archive` |
| `missing-upload-offset` | 405 | "" | `PATCH` без `X-Update-Range` |
| `already-exists` | 405 | "Already exists" | `MKCOL` на существующий путь |
| `method-not-allowed` | 405 | "" | неизвестный метод |
| `precondition-failed` | 412 | "" | не прошли `If-Match`/`If-Unmodified-Since` и т.п. |
| `destination-exists` | 412 | "" | `MOVE`/`COPY` с `Overwrite: F` на существующий путь |

UI должен уметь доставать этот заголовок из ответа `fetch` (а не парсить
текст тела) для показа понятных сообщений — так делает нынешний
`assertResOK`:

```js
async function assertResOK(res) {
  if (!(res.status >= 200 && res.status < 300)) {
    const err = new Error((await res.text()) || `Invalid status ${res.status}`);
    err.code = res.headers.get('x-dump-error-code');
    throw err;
  }
}
```

---

## 7. Подключение сборки Vite к серверу

### Вариант A — `--assets <dir>` (рекомендуется)

```bash
dump --assets frontend/dist /путь/который/раздаём
```

Как это работает на сервере (важно для правильной настройки Vite):

- `index.html` читается **один раз при старте процесса** — изменения
  требуют рестарта dump (при разработке — просто `vite build --watch` +
  ручной рестарт, или `nodemon`/`cargo-watch` вокруг `dump`).
- `404.html` (если указан `--error-page`) читается **заново на каждый
  запрос** — его можно обновлять без рестарта.
- Любой другой файл, запрошенный по пути
  `{PATH_PREFIX}{ASSETS_PREFIX}<любой/вложенный/путь>`, сервер ищет **прямо
  на диске** внутри `frontend/dist/<любой/вложенный/путь>` и отдаёт как
  обычный статический файл (с угадыванием `Content-Type` по расширению).
  Если файла нет — `404`. **Имя файла не обязано быть `index.js`/`index.css`
  — можно использовать стандартный хэшированный вывод Vite
  (`assets/index-ABC123.js`) как есть.**
- Все ответы под префиксом ассетов получают
  `Cache-Control: public, max-age=31536000, immutable` — рассчитаны на то,
  что контент неизменен (имя файла меняется при изменении контента, как и
  делает Vite по умолчанию с хэшами в именах).
- Доступ к ассетам **не требует аутентификации и не фильтруется правами
  доступа** — они всегда публичны, даже если весь остальной сервер закрыт
  паролем.

Единственная сложность — Vite по умолчанию пишет в `index.html` абсолютные
пути вида `/assets/index-ABC123.js`, а нужно `__ASSETS_PREFIX__assets/index-ABC123.js`.
Проще всего — постобработка `dist/index.html` после `vite build`, например
Node-скриптом в `package.json`:

```json
{
  "scripts": {
    "build": "vite build && node scripts/patch-index-html.mjs"
  }
}
```

```js
// scripts/patch-index-html.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const file = 'dist/index.html';
let html = readFileSync(file, 'utf8');

// Vite эмитит пути от корня ("/assets/..."), переписываем на плейсхолдер
html = html.replace(/(src|href)="\/(?!\/)/g, '$1="__ASSETS_PREFIX__');

// добавляем шаблон под данные сервера и noscript-редирект, если их нет
if (!html.includes('__INDEX_DATA__')) {
  html = html.replace(
    '</body>',
    '<template id="index-data">__INDEX_DATA__</template>\n</body>'
  );
}
if (!html.includes('url=?noscript')) {
  html = html.replace(
    '<head>',
    '<head>\n<noscript><meta http-equiv="refresh" content="0; url=?noscript"></noscript>'
  );
}

writeFileSync(file, html);
```

Альтернатива скрипту — задать `vite.config.ts` → `base: '__ASSETS_PREFIX__'`.
Тогда Vite сам подставит нужный префикс во все ссылки, и постобработка не
нужна (но сам `base` — не валидный URL, так что это "хак", который работает
только потому, что замена чисто строковая; если решишь так делать — не
забудь `build.assetsDir`, чтобы пути были предсказуемыми, и проверь, что
dev-сервер (`vite dev`) при этом не ломается — для разработки проще держать
`base: '/'` локально и переопределять его только в `vite build` через
`--base` или отдельный `vite.config.prod.ts`).

Не забудь положить `favicon.ico` в `public/` Vite-проекта (он копируется в
`dist/` как есть) и сослаться на него как
`__ASSETS_PREFIX__favicon.ico`.

### Вариант B — вшить в бинарник (релиз без внешней папки)

1. `vite build` с фиксированными (без хэша) именами файлов:
   ```ts
   // vite.config.ts
   export default defineConfig({
     build: {
       rollupOptions: {
         output: {
           entryFileNames: 'index.js',
           assetFileNames: (info) => info.name?.endsWith('.css') ? 'index.css' : '[name][extname]',
         },
       },
     },
   });
   ```
2. Скопировать `dist/index.html → assets/index.html`,
   `dist/index.js → assets/index.js`, `dist/index.css → assets/index.css`,
   `dist/favicon.ico → assets/favicon.ico` (та же постобработка `index.html`
   из варианта A нужна и здесь).
3. `cargo build --release`.

Этот вариант не поддерживает сторонние шрифты/картинки/чанки с произвольными
именами — сервер знает только про эти 4 литеральных имени (`handle_internal`
без `--assets` матчит только `"index.js" | "index.css" | "favicon.ico"`, всё
остальное — `404`). Поэтому если нужны дополнительные ассеты (шрифты,
картинки, web-воркеры) — либо инлайнь их в CSS/JS (data URI, что Vite умеет
из коробки для мелких файлов через `assetsInlineLimit`), либо используй
Вариант A.

### Локальная проверка без релиза

```bash
cargo build
cd frontend && npm install && npm run build
cd .. && ./target/debug/dump --assets frontend/dist /tmp/served-dir
```

---

## 8. Чеклист перед тем, как считать новый фронтенд готовым

- [ ] `index.html` содержит `__ASSETS_PREFIX__` перед **каждой** ссылкой на
      свой JS/CSS/favicon/иконки.
- [ ] `index.html` содержит ровно один `__INDEX_DATA__` в месте, которое твой
      JS читает как текст (не исполняет).
- [ ] JS декодирует `__INDEX_DATA__` через Unicode-safe base64 (не голый
      `atob` + `JSON.parse`, если планируешь не-ASCII имена файлов).
- [ ] Рендеришь 3 кейса `DATA.kind`: `Index` / `Edit` / `View`.
- [ ] Для листинга — рендеришь права **по каждой строке** (`PathItem.allow_*`,
      `readonly_descendant`), а не только права директории.
- [ ] Загрузка файлов — `PUT`, докачка/ретрай — `HEAD` + `PATCH` с
      `X-Update-Range`.
- [ ] Удаление — `DELETE`, с обработкой `readonly-descendant`/`delete-disabled`.
- [ ] Папки — `MKCOL`.
- [ ] Переименование/перемещение — `MOVE` + заголовок `Destination`
      (+ опционально `Overwrite: F`).
- [ ] Если нужно скачивание в контексте логина — реализован `?tokengen` →
      `?token=` флоу.
- [ ] Логин — `CHECKAUTH` (+ `?login` для форс-попапа), логаут — `LOGOUT`.
- [ ] Поиск — читает/пишет `?q=`, учитывает `DATA.allow_search`.
- [ ] Сортировка — читает/пишет `?sort=`/`?order=`, учитывает, что папки
      всегда идут перед файлами.
- [ ] Скачивание папки целиком — ссылка на `?zip`, учитывает `DATA.allow_archive`.
- [ ] Обработка ошибок читает заголовок `X-Dump-Error-Code`, а не угадывает
      по тексту тела.
- [ ] `favicon.ico` присутствует в собранных ассетах.
- [ ] `<noscript>` редирект на `?noscript` сохранён в `<head>`.
