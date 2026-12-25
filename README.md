# Workout Motivation Music

Каталог миксов канала [@WorkoutMotivationMusic](https://t.me/WorkoutMotivationMusic). Миксы играют в Telegram, здесь только страница со списком.
Сервер не нужен: GitHub по расписанию спрашивает у бота новые посты, обновляет `public/mixes.json` и публикует страницу.

1. Репозиторий публичный, в Settings → Pages источник «GitHub Actions».
2. В @BotFather создать бота, добавить его администратором канала, открыть бота и нажать Start.
3. Токен бота записать в Settings → Secrets and variables → Actions под именем `BOT_TOKEN`. Больше никуда его не вставлять.
4. Actions → Update mixes → Run workflow с галочкой «Read all old channel posts», один раз. Бот по очереди перешлёт старые
   посты владельцу канала, прочитает их и удалит копии. Если в канале включён запрет на копирование, это не сработает.
5. В @BotFather командой /newapp указать адрес страницы.

Если адрес канала сменится, поправить его в одной строке `const CH=` файла `public/index.html`.

Про удалённый пост Telegram боту не сообщает: такой микс надо убрать из `public/mixes.json` вручную.
Проверка: `node --test test.mjs` (Node.js 22).

## One-tap likes

`likes/` is a small service that takes likes from the app: one per person per mix, checked by Telegram's signature.
It needs no bot token and keeps no names. It runs in a container on the channel owner's NAS; its address is `LIKES` in `public/index.html`.
The number under a mix is channel reactions plus these likes. If the service is down, the heart opens the post for a reaction instead.
