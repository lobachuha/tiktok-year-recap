<div align="center">

# ✳ Твой год в TikTok

**Год пролетел. Сколько видео?**

Загрузи свою выгрузку TikTok и посмотри итоги года в формате интерактивных сторис.

[Что внутри](#что-внутри) · [Telegram-бот](#telegram-бот) · [Веб-версия](#быстрый-старт) · [Как получить выгрузку](#как-получить-выгрузку)

`ZIP / JSON` · `JavaScript` · `Web Worker` · `Локальная обработка`

</div>

---

## Что внутри

- **Год в цифрах.** Количество просмотров и дней с просмотрами, разбивка по месяцам и день с максимальным числом просмотров.
- **Ритм ленты.** Самый активный час и время суток по отметкам времени из выгрузки.
- **Твоя активность.** Лайки, сохранения, комментарии, поисковые запросы и отправки, если в выгрузке есть эти разделы.
- **Сторис за каждый доступный год.** Год можно выбрать в меню, а карточки листать кнопками или свайпом.

> В веб-версии файл и результаты остаются на устройстве. В Telegram-версии выгрузку доставляют Telegram, n8n и HTTPS-туннель, а статистику считает процесс на Mac.

## Telegram-бот

Пришли боту ZIP или JSON документом в личном чате. Бот вернёт одно сообщение с HTML-виджетом. Оно открывается на последнем доступном годе. В самом сообщении можно менять год и листать карточки. Для просмотра нужен клиент Telegram с поддержкой [виджетов](https://core.telegram.org/bots/widgets). Лимит загрузки через Telegram Bot API — 20 МБ. Для больших выгрузок попробуй отправить ZIP.

```text
Telegram → webhook n8n → скачивание файла → HTTPS-туннель → расчёт на Mac
Telegram ← sendWidget ← HTTP Request n8n ← HTML и подпись от Mac
```

### 1. Запусти расчёт на Mac

Понадобятся Node.js 22 или новее и HTTPS-туннель. Из корня проекта запусти:

```bash
export RECAP_TOKEN="$(openssl rand -hex 32)"
printf '%s' "$RECAP_TOKEN" | pbcopy
node recap-server.mjs
```

Значение `RECAP_TOKEN` скопировано в буфер обмена. Оно понадобится для credential **Mac recap authorization**. При перезапуске используй прежнее значение или обнови credential. Процесс слушает только `127.0.0.1:8787`. Если порт занят, задай `RECAP_PORT` и укажи тот же порт в туннеле.

Во втором терминале запусти свой туннель к `127.0.0.1:8787`. Например, для настроенного ngrok:

```bash
ngrok http http://127.0.0.1:8787 --inspect=false
```

Для новых расчётов процесс и туннель должны работать. Уже отправленные карточки листаются без соединения с Mac.

### 2. Импортируй и настрой workflow

Импортируй [n8n/tiktok-year-recap.json](n8n/tiktok-year-recap.json) через **Import from File**. Подставь свои значения в перечисленные узлы.

1. **Telegram Webhook** — credential типа **Header Auth**. Имя заголовка `X-Telegram-Bot-Api-Secret-Token`, значение — отдельный секрет. Сгенерируй его через `openssl rand -hex 32`. Это же значение понадобится при регистрации webhook.
2. **Download Document** и **Send Text** — один и тот же credential **Telegram API** с токеном из BotFather.
3. **Calculate on Mac** — URL `https://<хост-туннеля>/recap` и credential **Header Auth**. Имя заголовка `Authorization`, значение — `Bearer <RECAP_TOKEN>`.
4. **Send Widget** — замени `REPLACE_WITH_BOT_TOKEN` в URL на токен того же бота. На VPS, где n8n разрешает читать переменные окружения из выражений, можно задать `TELEGRAM_BOT_TOKEN` и использовать URL `{{ 'https://api.telegram.org/bot' + $env.TELEGRAM_BOT_TOKEN + '/sendWidget' }}`. Если токен внесён прямо в URL, ограничь доступ к workflow и убери токен перед экспортом или публикацией JSON.

Workflow поставляется с отключённым сохранением данных успешных, ошибочных и ручных запусков. При ручном тестировании в редакторе и при настройке туннеля отключи захват содержимого запросов с личными выгрузками.

### 3. Зарегистрируй webhook

Опубликуй workflow и скопируй **Production URL** из узла **Telegram Webhook**. У бота один webhook. Регистрация этого URL заменит предыдущий, если он есть.

В терминале macOS с zsh введи токен, URL и секрет webhook:

```zsh
read -rs 'TG_BOT_TOKEN?Токен бота: '; printf '\n'
read -r 'TG_WEBHOOK_URL?Production URL: '
read -rs 'TG_WEBHOOK_SECRET?Секрет Telegram Webhook: '; printf '\n'

curl --silent --show-error --fail-with-body \
  "https://api.telegram.org/bot${TG_BOT_TOKEN}/setWebhook" \
  --data-urlencode "url=${TG_WEBHOOK_URL}" \
  --data-urlencode "secret_token=${TG_WEBHOOK_SECRET}" \
  --data-urlencode 'allowed_updates=["message"]'

curl --silent --show-error --fail-with-body \
  "https://api.telegram.org/bot${TG_BOT_TOKEN}/getWebhookInfo"
unset TG_BOT_TOKEN TG_WEBHOOK_URL TG_WEBHOOK_SECRET
```

В ответе `getWebhookInfo` проверь поле `result.url`. Открой личный чат с ботом, отправь `/start`, затем ZIP или JSON. Проверь переключение карточек и года, если в выгрузке несколько лет. Для локальных тестов проекта запусти `node --test`.

## Быстрый старт

Понадобятся Python 3 и современный браузер с поддержкой Web Workers и `DecompressionStream` для сжатых ZIP-архивов. Устанавливать зависимости не нужно.

```bash
git clone https://github.com/lobachuha/tiktok-year-recap.git
cd tiktok-year-recap
python3 -m http.server 8000 --bind 127.0.0.1
```

Открой [localhost:8000](http://127.0.0.1:8000/) и перетащи ZIP-архив TikTok или файл `user_data_tiktok.json` в окно браузера. Приложение откроет последний год, за который в выгрузке есть данные.

## Как получить выгрузку

1. В TikTok открой **Профиль → ☰ → Настройки и конфиденциальность → Аккаунт → Скачать ваши данные**.
2. Выбери формат **JSON** и все категории данных, чтобы в итогах было больше показателей.
3. Когда выгрузка будет готова, скачай ZIP. Приложение само найдёт внутри `user_data_tiktok.json`.

## Файлы проекта

- [`index.html`](index.html) — экран загрузки и инструкция по получению данных.
- [`style.css`](style.css) — оформление стартового экрана и карточек.
- [`app.js`](app.js) — загрузка файла, выбор года и навигация по сторис.
- [`worker.js`](worker.js) — запуск расчёта в браузере через Web Worker.
- [`recap.mjs`](recap.mjs) — чтение ZIP и JSON, статистика и данные карточек для обеих версий.
- [`recap-server.mjs`](recap-server.mjs) и [`widget.mjs`](widget.mjs) — локальный HTTP-сервис и сборка HTML-виджета Telegram.
