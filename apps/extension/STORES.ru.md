# Как выпустить Fixnote Web Clipper

Первым обновите веб-версию и десктопный клиент Fixnote. При импорте они должны понимать поле `clip`. Старый клиент прочитает сообщение формата v1 как обычную ссылку и может повторно загрузить текст страницы. Если у человека одновременно работают разные версии, обновить нужно все устройства, которые разбирают входящие.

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
| `fixnote-chromium-0.2.0.zip` | Chrome Web Store, Edge Add-ons и Opera Add-ons. Manifest V3, Chrome 123+, модульный service worker. |
| `fixnote-firefox-0.2.0.zip` | Firefox Add-ons. Фоновая страница, API browser, Firefox 140+ на компьютере и 142+ на Android. |
| `fixnote-source-0.2.0.zip` | Отдельный архив исходников для ревью Mozilla. В корне есть BUILD.txt. |
| `fixnote-safari-0.2.0.zip` | Ресурсы Safari Web Extension для упаковщика Apple. Для установки через магазин ещё понадобятся приложение-контейнер и проверка Apple. |

В архиве расширения `manifest.json` лежит в корне. Загружайте только нужный ZIP. Каталог `test-profile-extension` служит исключительно для локальных тестов, у него есть дополнительные доступы к тестовым сайтам. PNG из теста иллюстрируют интерфейс и сами по себе не соответствуют размерам скриншотов всех магазинов.

## До отправки на ревью

- Проверьте, что на продакшене уже есть миграции capture и extension_requests, функция `capture-extension`, рабочие `https://app.fixnote.space/?extension=…` и `fixnote://extension?id=…`. Новых миграций для этой версии нет.
- Проверьте подключение на чистом профиле по [инструкции](README.md), затем реальную доставку на тестовый аккаунт Pro. Включите синхронизацию, сохраните цитату и ссылку на одну страницу. Должны появиться два разных объекта. Повторите цитату, проверьте отсутствие дубля. Отключите браузер в приложении и убедитесь, что следующее сохранение требует подключения.
- Проверьте отказ, несовпадение и истечение кода, отсутствие сети, Free, ограничения частоты, длинный текст, SPA, PDF, выделение, меню и клавиатуру. На сайтах с автосохранением проверьте выключенный и включённый переключатель, отмену закладки, два соседних поста и ленту. На телефонах проверьте узкое окно и возврат из приложения.
- Подготовьте отдельную демонстрационную учётную запись Pro без личных заметок. Проверьте вход со стороны ревьюера без доступа к почте владельца. Секреты передавайте только в закрытых полях кабинета. После ревью отзовите доступ.
- Проверьте [политику конфиденциальности Fixnote](https://fixnote.space/privacy) перед указанием в магазине. Она должна описывать расширение, операторов обработки, хранение и удаление, контакт поддержки, подключение, синхронизацию, правила сайтов и опциональные кнопки сохранения. Отразите обязательный Pro в карточке. Не обещайте отсутствие передачи данных.
- Подготовьте изображения с тестовыми данными. Полезны кадры сохранения выделения, закладки и подключения. Для Chrome подготовьте иконку 128×128, минимум один кадр 1280×800 или 640×400 и малое промо 440×280. Проверьте поля и ограничения в [руководстве Chrome по изображениям](https://developer.chrome.com/docs/webstore/images). Под остальные магазины экспортируйте размеры, которые запрашивает их форма.

## Разрешения и данные для анкеты

| Разрешение или домен | Обоснование |
| --- | --- |
| activeTab и scripting | При действии пользователя получить URL, заголовок, выделение и основной текст активной вкладки для предпросмотра или отправки. |
| contextMenus | Команды для страницы, цитаты, ссылки и адреса картинки. |
| storage | Локально хранятся токен подключения, открытый ключ, статус Pro, временный запрос и правила сайтов. Переключатели социальных сетей хранятся через storage.sync. |
| nsteehqbmljuczxgkvae.supabase.co | Запрос подключения, подтверждение, обновление ключа, отправка и отзыв доступа. |
| fixnote.space | Проверка обновлений декларативных CSS-селекторов и подписей кнопок в /extension/sites.json. Код JS и библиотека шифрования входят в пакет. |
| content_scripts на X/Twitter, Reddit, YouTube, Instagram | Скрипт загружается на перечисленных доменах. Реагирует на нажатие «Сохранить» только при включённой настройке конкретной сети. Доступ ко всем сайтам постоянно не запрашивается. |

При подключении в приложение уходит ID запроса. Для получения токена расширение отдельно предъявляет серверу временный секрет. Токен позволяет отправить материал и отключить браузер, не читать заметки. В `/save` уходит зашифрованное содержимое и заголовок авторизации. Серверу доступны сетевые и служебные данные. После расшифровки в приложении действуют настройки синхронизации, распределения по папкам, AI и предпросмотра ссылок. Сверьте декларации с [кодом отправки](src/api.ts), [приёмником](../../supabase/functions/capture-extension/handler.ts) и [импортом](../web/src/lib/link-save.ts).

## Chrome Web Store

1. Зарегистрируйте аккаунт издателя, включите двухэтапную проверку и откройте [Developer Dashboard](https://chrome.google.com/webstore/devconsole).
2. Создайте новый товар через **New item**, загрузите Chromium ZIP. Для обновления откройте существующий товар и замените пакет.
3. Заполните **Store listing** и **Privacy**. Укажите единственную цель — сохранение выбранных веб-материалов в Fixnote. Перенесите обоснования разрешений, раскройте обработку контента и URL, добавьте политику и контакты.
4. В **Distribution** проверьте доступность и страны, в **Test instructions** добавьте сценарий ниже. Нажмите **Submit for review**. Для согласованного запуска выберите отложенную публикацию. После одобрения опубликуйте и проверьте установку по публичной ссылке. [Инструкция Google](https://developer.chrome.com/docs/webstore/publish).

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

> Use the supplied test account with Fixnote Pro and sync enabled. Open extension settings, select Connect to Fixnote and open the web app. Approve only if both four-character codes match. Return to the extension and verify the connected state. Select a sentence on a public article, open the toolbar popup, keep Note and save. Reopen the popup, choose Link and save. Open Fixnote and sync. Check for a note containing the selected quote and a separate bookmark. Social integrations are optional and off by default. Disconnect from extension settings when finished.

После каждого выпуска проверьте установку с нуля и обновление поверх предыдущей версии, сохранность подключения и переключателей. Храните одобренные артефакты и ссылки на карточки отдельно от тестовой сборки. При проблеме остановите распространение там, где это доступно, исправьте код и отправьте пакет с более высоким номером версии.
