# Как выпустить Fixnote Web Clipper

До публикации расширения примените миграции `20261226140000_extension_inbox_parts.sql` и `20261227112257_free_web_clipper.sql` и обновите функцию `capture-extension`. Затем обновите веб-версию и десктопный клиент Fixnote. Для импорта статей и вложений нужен клиент с поддержкой v2. Клиенты с поддержкой только v1 и проверкой версии оставляют такие заметки во входящих до обновления. Ссылки и цитаты по-прежнему используют v1.

## Сборка

В корне репозитория на Windows с Node 22.20 и Corepack выполните команды по очереди. Для нового релиза увеличьте версию в [package.json](package.json). Именно она попадёт во все итоговые манифесты.

```powershell
$env:npm_config_virtual_store_dir_max_length="120"
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
corepack pnpm test
corepack pnpm --filter @fixnote/extension build
corepack pnpm --filter @fixnote/extension package
corepack pnpm exec playwright install chromium --no-shell
corepack pnpm --filter @fixnote/extension test:browser
corepack pnpm --filter @fixnote/extension test:firefox
corepack pnpm dlx web-ext lint --source-dir apps/extension/releases/firefox
```

Для теста Firefox нужен установленный Firefox. Если путь отличается, задайте `$env:FIREFOX_BIN`. Команда `build` создаёт распакованную сборку Chromium в `apps/extension/dist`. Для разработки можно задать `VITE_WEB_URL`, `VITE_SITE_URL` и `VITE_SUPABASE_URL`. Команда `package` проверяет адреса продакшена, собирает все варианты в `apps/extension/releases` и ничего не загружает в сеть.

| Файл в releases | Назначение |
| --- | --- |
| `fixnote-chromium-0.4.0.zip` | Chrome Web Store, Edge Add-ons и Opera Add-ons. Manifest V3, Chrome 123+, модульный service worker. |
| `fixnote-firefox-0.4.0.zip` | Firefox Add-ons. Фоновая страница, API browser, Firefox 140+ на компьютере и 142+ на Android. |
| `fixnote-source-0.4.0.zip` | Отдельный архив исходников для ревью Mozilla. В корне есть BUILD.txt. |
| `fixnote-safari-0.4.0.zip` | Ресурсы Safari Web Extension для упаковщика Apple. Для установки через магазин ещё понадобятся приложение-контейнер и проверка Apple. |

В архиве расширения `manifest.json` лежит в корне. Загружайте только нужный ZIP. Каталог `test-profile-extension` служит исключительно для локальных тестов, у него есть дополнительные доступы к тестовым сайтам. PNG из теста иллюстрируют интерфейс и сами по себе не соответствуют размерам скриншотов всех магазинов.

## Материалы для карточек

После `package` и установки Chromium выполните из корня репозитория

```powershell
corepack pnpm --filter @fixnote/landing build
node apps/extension/store/render.mjs
```

Файлы появятся в `apps/extension/releases/store-kit` и `fixnote-store-kit.zip` рядом с этой папкой. [Карта файлов по магазинам](store/README.ru.md) входит в архив. Скрипт открывает собранные popup и настройки с локальными данными, берёт тексты из [en](store/en.json), [ru](store/ru.json) и [es](store/es.json), а политику из HTML собранного сайта. Он не подключается к аккаунту.

## До отправки на ревью

- Проверьте, что в продакшене применены миграции capture, extension_requests и extension_inbox_parts, а функция `capture-extension` поддерживает `/part` и `/save`. Проверьте подключение через `https://app.fixnote.space/?extension=…` и `fixnote://extension?id=…`.
- На Free проверьте два сеанса одного аккаунта. Ручная цитата, статья без медиа и ссылка должны приходить только в последний подтвердивший сеанс. После выхода подключите заново.
- Проверьте подключение на чистом профиле по [инструкции](README.md), затем реальную доставку на тестовый аккаунт Pro. Включите синхронизацию, сохраните цитату и ссылку на одну страницу. Должны появиться два разных объекта. Повторите цитату, проверьте отсутствие дубля. Отключите браузер в приложении и убедитесь, что следующее сохранение требует подключения.
- Проверьте отказ, несовпадение и истечение кода, отсутствие сети, Free, ограничения частоты, длинный текст, SPA, PDF, выделение, меню и клавиатуру. На сайтах с автосохранением проверьте выключенный и включённый переключатель, отмену закладки, два соседних поста и ленту. На телефонах проверьте узкое окно и возврат из приложения.
- Пройдите [сценарий модератора](store/review-instructions.txt) с тестовой учётной записью, описанной ниже.
- Сверьте формулировки политики с фактической обработкой данных и [требованиями Google](https://developer.chrome.com/docs/webstore/program-policies/policies). После публикации лендинга проверьте раздел Fixnote Web Clipper на [английском](https://fixnote.space/privacy/#web-clipper), [русском](https://fixnote.space/ru/privacy/#web-clipper) и [испанском](https://fixnote.space/es/privacy/#web-clipper). Перенесите адрес в анкету.

## Разрешения и данные для анкеты

| Разрешение или домен | Обоснование |
| --- | --- |
| activeTab и scripting | При действии пользователя получить URL, заголовок, выделение и основной текст активной вкладки для предпросмотра или отправки. |
| contextMenus | Команды для страницы, цитаты, ссылки и адреса картинки. |
| storage | Локально хранятся токен подключения, открытый ключ, статус Pro, временный запрос и правила сайтов. Переключатели социальных сетей хранятся через storage.sync. |
| nsteehqbmljuczxgkvae.supabase.co | Запрос подключения, подтверждение, обновление ключа, отправка и отзыв доступа. |
| fixnote.space | Проверка обновлений декларативных CSS-селекторов и подписей кнопок в /extension/sites.json. Код JS и библиотека шифрования входят в пакет. |
| pbs.twimg.com, video.twimg.com | Загрузка медиа из X при сохранении публикации как заметки. Запросы отправляются без cookies и Referer. |
| content_scripts на X/Twitter, Reddit, YouTube, Instagram | Скрипт загружается на перечисленных доменах. Реагирует на нажатие «Сохранить» только при включённой настройке конкретной сети. Доступ ко всем сайтам постоянно не запрашивается. |

При подключении в приложение уходит ID запроса. Для получения токена расширение отдельно предъявляет серверу временный секрет. Токен позволяет отправить материал и отключить браузер, не читать заметки. Клиппер отправляет зашифрованные части вложений в `/part`, затем зашифрованное содержимое и идентификаторы частей в `/save`. Оба запроса содержат заголовок авторизации. Серверу доступны сетевые и служебные данные. После расшифровки в приложении действуют настройки синхронизации, распределения по папкам, AI и предпросмотра ссылок. Сверьте декларации с [кодом отправки](src/api.ts), [приёмником](../../supabase/functions/capture-extension/handler.ts) и [импортом](../web/src/lib/link-save.ts).

## Chrome Web Store

### Первая отправка без пересборки

1. Вставьте в адресную строку Проводника `D:\fixnote-space\apps\extension\releases`. Для установки вручную нужна папка `chromium`, для магазина файл `fixnote-chromium-0.4.0.zip`, для оформления папка `store-kit`. Если уже загружали эту версию, сначала проверьте номер пакета в кабинете.
2. Откройте новый профиль Chrome, зайдите на [app.fixnote.space](https://app.fixnote.space/) под демо-аккаунтом по инструкции в конце файла. Проверьте синхронизацию, содержимое аккаунта и корзину.
3. Введите `chrome://extensions` в адресную строку. Включите «Режим разработчика» → «Загрузить распакованное расширение» → выберите папку `chromium`. Откройте настройки расширения, подключите через веб-версию и подтвердите совпадающий код из четырёх символов. [Как загрузить расширение локально](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world).
4. Откройте [статью](https://fixnote.space/blog/how-to-take-notes-you-can-find/). Выделите предложение, откройте Fixnote через значок пазла и сохраните заметку. Затем откройте клиппер ещё раз и сохраните ссылку. Проверьте оба объекта в приложении. Если в приложении только ссылка, проверьте, что клиент обновлён и распознаёт поле `clip`. Сообщение «Отправлено» подтверждает только приём в очередь.
5. Проверьте публикацию политики на лендинге. В Cloudflare откройте Workers & Pages → `fixnote-space-landing` и проверьте последнюю успешную сборку с правками политики. Откройте [публичную страницу](https://fixnote.space/privacy/#web-clipper) без авторизации и найдите заголовок Fixnote Web Clipper. Пока раздел не виден, оставьте заявку черновиком.

### Поля кабинета

В [Developer Dashboard](https://chrome.google.com/webstore/devconsole) при первой отправке нажмите **Add new item → Choose file → Upload**. Выберите ZIP для Chromium. Проверьте название Fixnote Web Clipper и версию пакета. Для существующей карточки загружайте новую версию в ней же.

В [Store Listing](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) внесите данные из `store-kit`. Язык переключается вверху страницы. Для глобальных скриншотов используйте английский комплект. Если кабинет уже подставил название и краткое описание из пакета, оставьте их.

| Поле | Что поставить |
| --- | --- |
| Detailed description | Содержимое `en/description.txt`, затем `ru/description.txt` и `es/description.txt` в соответствующих языках |
| Screenshots | По четыре файла из `en/desktop`, `ru/desktop`, `es/desktop` для каждого языка в порядке 01–04 |
| Store icon | `art/icon-128.png` |
| Small promo tile | `art/promo-440x280.png` |
| Homepage | `https://fixnote.space/` |
| Контакт поддержки, если требуется email | `info@fixnote.space` |

В [Privacy practices](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) перенесите английские формулировки в соответствующие поля.

| Поле | Текст для вставки |
| --- | --- |
| Single purpose | Save web content chosen by the user to their Fixnote account as a note or bookmark. |
| activeTab | Access the current tab's URL and title when the user invokes the clipper so the saved item includes its source. |
| scripting | Read selected text or extract the main article from the active tab when the user invokes the clipper. This powers the preview and direct save commands. |
| contextMenus | Let users save a page, selected passage, link or image URL from the browser's context menu. |
| storage | Keep the pairing token, public key, plan status, temporary connection request and site rules locally. Sync optional site switches via browser storage. |
| Host permissions | The Fixnote Supabase endpoint pairs the browser, refreshes the public key, accepts encrypted clips and attachments and revokes access. fixnote.space provides JSON button selectors and labels. The clipper requests files from pbs.twimg.com and video.twimg.com to save media in notes. On X/Twitter, Reddit, YouTube and Instagram, bundled content scripts recognize Save or Bookmark clicks for sites the user enables. Each integration is off by default. |
| Remote code | No. All executable code is bundled with the extension. The downloaded JSON contains site matching data only. |
| Privacy policy URL | `https://fixnote.space/privacy/#web-clipper` |

В разделе **Data usage** сверьте категории с их определениями в текущей форме. Учитывайте текст и адреса страниц, возможные личные сообщения в выделении, нажатия «Сохранить» на включённых сайтах, токен подключения и данные, которые получает сервер. Шифрование не отменяет обработку. Перед подтверждением заявлений проверьте соответствие анкеты политике, в том числе для ИИ и предпросмотра ссылок.

В [Test instructions](https://developer.chrome.com/docs/webstore/cws-dashboard-test-instructions) вставьте [сценарий](store/review-instructions.txt). В [Distribution](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution) для открытой публикации выберите **Public** и доступные для Fixnote страны. В форме укажите дополнительные платные возможности Pro. Для ручного сохранения текста, цитат и ссылок достаточно бесплатного аккаунта. Нажмите **Submit for review**. Для ручного запуска снимите флажок автоматической публикации при подтверждении. После одобрения вернитесь в карточку, опубликуйте расширение и проверьте установку по ссылке из магазина. [Инструкция Google](https://developer.chrome.com/docs/webstore/publish).

## Microsoft Edge Add-ons

1. Зарегистрируйте издателя Microsoft Edge в [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview). В `edge://extensions` включите режим разработчика, загрузите папку `releases/chromium`, пройдите проверку подключения и сохранения.
2. Создайте расширение, загрузите Chromium ZIP. Заполните доступность, свойства, контакты, сведения о конфиденциальности и локализованные карточки.
3. В **Certification notes** добавьте сценарий и тестовый доступ. Отправьте на сертификацию. После публикации установите из Edge Add-ons и повторите тест. Доступность мобильной версии проверяйте отдельно по действующему кабинету и на устройстве. [Инструкция Microsoft](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension).

## Firefox Add-ons

1. В `about:debugging#/runtime/this-firefox` выберите временную загрузку и файл `releases/firefox/manifest.json`. Проверьте выдачу разрешений и сохранение. На Android выполните отдельный прогон перед включением этой платформы в карточке.
2. В [AMO Developer Hub](https://addons.mozilla.org/developers/) выберите отправку нового дополнения для публикации на сайте. Загрузите Firefox ZIP. Устраните ошибки валидатора.
3. В разделе исходников приложите **отдельно** source ZIP и инструкции BUILD.txt. Vite собирает и минифицирует скрипты. Не меняйте ID `clipper@fixnote.space` между выпусками. Если товар уже зарегистрирован с другим ID, перед сборкой используйте его.
4. Перепроверьте категории данных в `browser_specific_settings.gecko.data_collection_permissions`, описание, политику и доступ для ревью. Отправьте и дождитесь подписания. [Публикация AMO](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/), [исходники](https://extensionworkshop.com/documentation/publish/source-code-submission/), [согласие на обработку данных](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/).

## Opera Add-ons

Проверьте папку `releases/chromium` в режиме разработчика через `opera:extensions`, в том числе в Opera GX. Откройте [Opera Add-ons](https://addons.opera.com/), перейдите в **Develop**, войдите под аккаунтом издателя и выберите загрузку расширения. Приложите Chromium ZIP, локализованное описание, иконку, изображения, сведения о поддержке, обработке данных и сценарий ревью. После проверки совместимости MV3 отправьте на модерацию. Для обновлений используйте тот же товар. Названия полей за авторизацией не проверены. [Обзор процесса подачи](https://extensionlaunch.com/blog/publish-extension-opera-add-ons).

## Safari на Mac, iPhone и iPad

1. Нужен Apple Developer Program. В [App Store Connect](https://appstoreconnect.apple.com/) создайте приложение для macOS и iOS. Зафиксируйте Bundle ID и SKU, проверьте команду и роли.
2. Откройте **Users and Access → Xcode Cloud → Safari Web Extension Packager**. Загрузите ZIP Safari. Упаковщик доступен через браузер. Проверьте предупреждения API и разрешения. Если понадобится кастомное приложение-контейнер, используйте [сборку через Xcode](https://developer.apple.com/documentation/safariservices/packaging-a-web-extension-for-safari).
3. Через TestFlight пройдите на каждой платформе установку, включение в Safari, разрешение на сайты, открытие настроек, возврат из веб-приложения, отправку и отключение. На iPhone и iPad основной сценарий — кнопка расширения в Safari.
4. Заполните страницы продукта, App Privacy, ответы об использовании шифрования по фактической реализации libsodium, возрастную категорию, скриншоты и App Review Information. Выберите сборку каждой платформы, отправьте на ревью, затем выпустите. [Упаковка через App Store Connect](https://developer.apple.com/documentation/safariservices/packaging-and-distributing-safari-web-extensions-with-app-store-connect).

## Другие браузеры

- Для [Brave](https://brave.com/learn/using-chrome-extensions-in-brave/) и [Vivaldi](https://help.vivaldi.com/desktop/appearance-customization/extensions/) на компьютере дайте ссылку на Chrome Web Store. Для [Яндекс Браузера](https://browser.yandex.com/help/ru/personalization/extension) используйте Chrome Web Store или Opera Add-ons. Для Arc и других Chromium-браузеров сначала проверьте установку из доступного им каталога.
- [Samsung Internet](https://developer.samsung.com/browser/android/extensions-dev-overview.html) требует отдельного одобрения. Свяжитесь с browser@samsung.com и запросите актуальную процедуру, формат пакета и доступ к [дистрибуции Galaxy Store](https://developer.samsung.com/browser/android/extension-guide.html). Android-пакета Samsung в этой сборке нет.
- [Установка Chrome с телефона](https://support.google.com/chrome_webstore/answer/2664769) через Add to Desktop отправляет расширение на компьютер. Не обещайте установку этого ZIP в мобильный Chrome. Для Android ориентируйтесь на проверенный на устройстве Firefox, для iOS — на Safari после TestFlight. Для браузеров без расширений доступно копирование ссылки в Fixnote. Нативный пункт «Поделиться» потребует отдельной мобильной интеграции.

## Сценарий для закрытого поля ревью

Можно переиспользовать [демо-аккаунт MCP](../../docs/mcp-directories.md#reviewer-account) `review@fixnote.space`. Для новой сессии приложения нужны фиксированный код входа из 8–10 цифр и фраза восстановления этого демо-аккаунта. Четыре символа при подключении нужны только для сверки. Виртуальное устройство MCP не импортирует клипы из очереди.

Перед выдачей доступа проверьте заметки, корзину и уже подключённые интеграции. Активный клиент демо-аккаунта может отвечать на запросы MCP. Не совмещайте проверки, если данные разных модераторов должны быть изолированы. Если фраза недоступна или демонстрационные данные нельзя разделять, используйте отдельную тестовую запись Pro. Не сбрасывайте ключи общего аккаунта.

Скопируйте [английскую инструкцию](store/review-instructions.txt) в закрытое поле и заполните заглушки только в кабинете. После ревью отзовите подключения в «Настройки → Интеграции», завершите сеансы и смените код после окончания остальных проверок. Смена кода не отзывает сеансы или выданную фразу.

После каждого выпуска проверьте установку с нуля и обновление поверх предыдущей версии, сохранность подключения и переключателей. Храните одобренные артефакты и ссылки на карточки отдельно от тестовой сборки. При проблеме остановите распространение там, где это доступно, исправьте код и отправьте пакет с более высоким номером версии.
