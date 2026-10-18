# Выкладка сайта Gargona на VPS (E22.1) и закрытие админки (К0-0)

Набор для выкладки. **Ничего из этого не выполнено и не развёрнуто** — это порядок действий для владельца. Основа: Obsidian «24 Кабинет, оплата и ключи» §4.12–4.13 и §8 (К0-0), «18 Полный план работ» E22.1, E22.9, E22.11.

Что в папке:

| Файл | Зачем |
|---|---|
| `env.production.example` | Шаблон `.env` для боевого сервера: моки и Stars выключены, админка закрыта до настройки туннеля |
| `wireguard/wg0.conf.example`, `wireguard/owner.conf.example` | Туннель владельца: админка открывается только из него |
| `ssh/99-gargona-hardening.conf` | SSH только по ключу |
| `backup.sh`, `systemd/gargona-backup.{service,timer}` | Ежедневная зашифрованная копия базы и отправка с сервера |
| `docker-compose.ipv6.yml` | Необязательно: IPv6 для контейнеров, чтобы публиковать запись `AAAA` (шаг 5б) |
| `../Caddyfile`, `../docker-compose.yml` | Caddy на точной версии, правило админки, фильтр логов, правило вебхука Telegram |

Сроки по плану: неделя 2 (26.10–01.11) — VPS, домен, туннель, К0-0 в день выкладки.

---

## 1. VPS и панель хостинга

- Ubuntu 24.04 LTS, 2 vCPU, 2–4 ГБ памяти, 40 ГБ диска. Регион — ЕС или Казахстан; доступность из России и Узбекистана проверить. Прокси Cloudflare перед сайтом не ставить (российские провайдеры его замедляют).
- **В панели хостинга — 2FA** (TOTP или аппаратный ключ). Пароль панели — в менеджере паролей.
- DNS: запись `A` домена → IP сервера. **Запись `AAAA` пока не публикуйте**, даже если у сервера есть IPv6. Без IPv6 внутри Docker посетителей по IPv6 принимает прокси Docker, и в Caddy все они приходят с одного адреса шлюза `172.x`. Сайт видит один IP на всех, и лимиты (лист ожидания 30 в час, вход, оплата, привязка устройства) срабатывают сразу для всех посетителей по IPv6. `AAAA` — только после шага 5б и проверки адреса в шаге 7.

## 2. Пользователь и SSH только по ключу (критерий 5)

На ПК владельца ключ уже есть (`ssh-keygen -t ed25519`, с паролем).

```bash
# под root, один раз
adduser owner && usermod -aG sudo owner
mkdir -p /home/owner/.ssh && cp ~/.ssh/authorized_keys /home/owner/.ssh/ && chown -R owner:owner /home/owner/.ssh && chmod 700 /home/owner/.ssh
```

Во втором окне проверьте вход `ssh owner@<vps>` по ключу, первое окно не закрывайте. Затем:

```bash
sudo cp /opt/gargona/site/deploy/ssh/99-gargona-hardening.conf /etc/ssh/sshd_config.d/   # после шага 6; или вставьте текст файла
sudo sshd -t && sudo systemctl reload ssh
```

Проверка: `ssh -o PubkeyAuthentication=no -o PreferredAuthentications=password owner@<vps>` → `Permission denied (publickey)`.

Письмо о каждом входе по SSH (24 §4.13) — после настройки почты тревог (шаг 10): строка в `/etc/ssh/sshrc`, которая шлёт письмо через `msmtp`, или правило в мониторинге E22.3.

## 3. Автообновления безопасности

```bash
sudo apt update && sudo apt -y upgrade
sudo apt -y install unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades   # «Yes»
```

## 4. Сеть

```bash
sudo apt -y install ufw
sudo ufw default deny incoming && sudo ufw default allow outgoing
sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 443/udp && sudo ufw allow 51820/udp
sudo ufw enable
```

Наружу открыт только Caddy (80, 443). Порт приложения 8787 не публикуется (`expose` в `docker-compose.yml`).

## 5. Docker

```bash
curl -fsSL https://get.docker.com -o get-docker.sh && less get-docker.sh && sudo sh get-docker.sh
sudo usermod -aG docker owner     # группа docker = root: в ней только владелец
```

Сразу выключите прокси Docker: тогда входящие соединения пробрасывает ядро, и Caddy видит настоящий адрес клиента (в том числе из туннеля), а не адрес шлюза `172.x`. От этого адреса зависят правило админки и все лимиты сайта.

```bash
echo '{ "userland-proxy": false }' | sudo tee /etc/docker/daemon.json
sudo systemctl restart docker
```

### 5б. IPv6 (необязательно; без этого шага `AAAA` не публикуем)

Если у сервера есть IPv6 и вы хотите принимать посетителей по нему:

```bash
sudo tee /etc/docker/daemon.json <<'EOF'
{ "userland-proxy": false, "ipv6": true, "ip6tables": true, "fixed-cidr-v6": "fd00:d0c::/64" }
EOF
sudo systemctl restart docker
```

Затем после шага 6 в `.env` добавьте строку `COMPOSE_FILE=docker-compose.yml:deploy/docker-compose.ipv6.yml`: сеть контейнеров получит IPv6. Запись `AAAA` публикуйте только после проверки адреса в шаге 7. Если в логе Caddy у запроса по IPv6 не ваш адрес, уберите `AAAA` и строку `COMPOSE_FILE`.

## 6. Код и `.env`

```bash
sudo mkdir -p /opt/gargona && sudo chown owner:owner /opt/gargona
cd /opt/gargona && git clone <repo> . && cd site
cp deploy/env.production.example .env && chmod 600 .env
nano .env    # SITE_DOMAIN, PUBLIC_URL=https://<домен>, ADMIN_TELEGRAM_IDS, ключи бота; ADMIN_ALLOWED_NETS оставить 10.66.66.0/24
mkdir -p downloads
chmod +x deploy/backup.sh
```

`STARS_ENABLED` оставить `0`: сервер в бою не стартует со Stars, пока нет сверки транзакции через `getStarTransactions` (24 §3.3).

## 7. WireGuard: админка только из туннеля (критерий 1)

```bash
sudo apt -y install wireguard
cd /etc/wireguard && umask 077 && wg genkey | sudo tee server.key | wg pubkey | sudo tee server.pub
sudo cp /opt/gargona/site/deploy/wireguard/wg0.conf.example /etc/wireguard/wg0.conf && sudo nano /etc/wireguard/wg0.conf
sudo systemctl enable --now wg-quick@wg0
```

На ПК владельца: приложение WireGuard → «Добавить туннель» → текст из `wireguard/owner.conf.example` с вашими ключами. Публичный ключ ПК — в `[Peer]` на сервере, `sudo systemctl restart wg-quick@wg0`.

Чтобы браузер ходил на админку через туннель, на время работы с админкой добавьте в `C:\Windows\System32\drivers\etc\hosts` строку `10.66.66.1 <домен>` (после работы — уберите). Отдельный адрес `admin.<домен>` со своим cookie — задача К0b.

Проверка:
- из туннеля: `curl -s -o /dev/null -w "%{http_code}" --resolve <домен>:443:10.66.66.1 https://<домен>/api/admin/stats` → `401` (нужен вход), а не `404`;
- без туннеля: `curl -s -o /dev/null -w "%{http_code}" https://<домен>/api/admin/stats` и `.../admin` → `404`;
- пока туннель не настроен (`ADMIN_ALLOWED_NETS` пусто) — `404` для всех.

`ADMIN_ALLOWED_NETS` перечисляется через пробел (`10.66.66.0/24 fd00:66::/64`), не через запятую: этот же список читает Caddy, и запятая ломает весь его конфиг. Сайт со списком через запятую не запустится и подскажет, как исправить.

Проверка адреса клиента (от него зависят правило админки и лимиты):

```bash
docker compose logs caddy --since 10m | grep -o '"remote_ip":"[^"]*"' | sort | uniq -c
```

- запрос из туннеля — `10.66.66.x`; запрос с телефона по мобильной сети — его публичный адрес. Если там `172.x`, не выключен прокси Docker (шаг 5);
- если есть `AAAA` (шаг 5б): с ПК, у которого есть IPv6, `curl -6 -s https://<домен>/api/health`, затем та же команда. Нужен ваш IPv6-адрес (его покажет `curl -6 -s https://ifconfig.co`), а не `172.x` и не адрес из `fd00:…`. Иначе уберите `AAAA`.

## 8. Первый запуск

```bash
cd /opt/gargona/site
docker compose up -d --build        # сборка гоняет typecheck и тесты
docker compose ps && docker compose logs -f site
docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile
curl -s https://<домен>/api/health
docker compose exec site npm run telegram:setup     # вебхук бота с секретом
```

Оба контейнера работают без лишних прав: у сайта `cap_drop: ALL`, у Caddy `cap_drop: ALL` и только `NET_BIND_SERVICE` (занять порты 80 и 443), у обоих `no-new-privileges`. Если Caddy не стартует с ошибкой `bind: permission denied`, пришлите лог: правило менять только вместе с проверкой.

## 9. Резервные копии

1. **На ПК владельца** (не на сервере), в PowerShell. Пароль ключа не пишите в командной строке: он останется в истории PowerShell (PSReadLine). Скрипты читают его из переменной окружения:
   ```powershell
   $env:BACKUP_KEY_PASSPHRASE = [System.Net.NetworkCredential]::new('', (Read-Host 'Пароль ключа копий' -AsSecureString)).Password
   npm run backup:keygen -- --out D:\keys
   Remove-Item Env:BACKUP_KEY_PASSPHRASE
   ```
   Файл `gargona-backup.key.pem` — офлайн, две копии в разных местах. Строку `BACKUP_PUBLIC_KEY="…"` — в `.env` на сервере, затем `docker compose up -d`.
2. Таймер:
   ```bash
   sudo cp deploy/systemd/gargona-backup.service deploy/systemd/gargona-backup.timer /etc/systemd/system/
   sudo systemctl daemon-reload && sudo systemctl enable --now gargona-backup.timer
   sudo systemctl start gargona-backup.service && journalctl -u gargona-backup.service -n 20
   ```
   Отправка с сервера: `rclone config` (хранилище у другого провайдера), затем `BACKUP_RCLONE_REMOTE` в unit-файле. `backup.sh` отправляет только файл, который сделал этот запуск (строка `FILE=` в выводе), и только зашифрованный. Если `BACKUP_PUBLIC_KEY` пуст (например, `.env` пересоздали из шаблона), копия завершается ошибкой с кодом 2, `backup.sh` ничего не отправляет и тоже завершается ошибкой: `systemctl status gargona-backup.service` покажет `failed`. Незашифрованная копия остаётся только на сервере, в `/data/backups`.
3. Проверка восстановления раз в месяц, на ПК: тот же способ задать пароль, затем `npm run backup:decrypt -- --key D:\keys\gargona-backup.key.pem --in gargona-site-….sqlite.enc` → «integrity ok» и число строк.
4. **Папка ключей** (`/data/keys`: ключ подписи лицензий Ed25519 и app-secret) в базу не входит. Один раз: `docker compose cp site:/data/keys ./keys-offline`, архив 7-Zip с AES-256 и паролем, две флешки в разных местах, затем `rm -rf ./keys-offline`. Никогда в Telegram и не рядом с копиями базы (24 §4.12).

## 10. Ящик тревог (критерий 6)

Отдельный ящик у другого провайдера (не тот, что в `SMTP_URL`). В `.env`: `ALERT_EMAIL`, `SMTP_URL` (пароль приложения только на отправку), `MAIL_FROM`.

```bash
docker compose up -d && docker compose exec site npm run alert:test
```

Письмо «[Gargona alert] Test alarm» должно прийти. Сейчас сайт шлёт тревоги о платежах, сумма или валюта которых не совпала с заказом (все кассы, в том числе lava.top), и о платежах Stars при выключенных Stars. По каждому событию тревога приходит один раз, сколько бы раз касса или Telegram его ни повторяли; отказ остаётся в `audit_log` (`payment.mismatch`) и в журнале вебхуков. Тревоги в Telegram и ежедневная сводка — E22.3.

## 11. Проверка К0-0 целиком

| № | Критерий (24 §8) | Как проверить |
|---|---|---|
| 1 | `/admin` и `/api/admin/stats` с публичного адреса — 404, из туннеля — открываются | Шаг 7 |
| 2 | `POST /api/admin/keys` с `count: 51` или `days: 91` — 400 | В админке из туннеля: форма не даёт больше 50 × 90; API отвечает 400 (тест `test/k0.test.ts`) |
| 3 | `npm run keys:create` в боевом контейнере — отказ | `docker compose exec site npm run keys:create` → «Missing script»; `docker compose exec site node scripts/keys-create.ts` → «retired», код выхода 2 |
| 4 | Секреты из заголовков и `?deviceCode=` не попадают в `docker logs` | `curl -s -H "X-Telegram-Bot-Api-Secret-Token: probe-123" -H "X-Api-Key: probe-456" "https://<домен>/api/device/poll?deviceCode=probe-789"`, затем `docker compose logs caddy site \| grep -c probe-` → `0` |
| 5 | Вход по SSH с паролем не проходит | Шаг 2 |
| 6 | Тестовое письмо дошло до ящика тревог | Шаг 10 |
| — | Stars в бою выключены | `STARS_ENABLED=0`; с `1` сервер не стартует: «STARS_ENABLED must stay off in production» |
| — | Сайт видит настоящий адрес клиента (лимиты и правило админки) | Шаг 7, «Проверка адреса клиента»: из туннеля `10.66.66.x`, снаружи публичный адрес, по IPv6 (если есть `AAAA`) ваш IPv6, нигде не `172.x` |
| — | Резервная копия без ключа не проходит молча | Временно закомментируйте `BACKUP_PUBLIC_KEY` в `.env`, `docker compose up -d`, `sudo systemctl start gargona-backup.service` → `failed`, в `journalctl` «NOT encrypted»; верните ключ |

## 12. Выдача ключей после К0-0

- **Из админки** (только через туннель, вход владельца): не больше 50 ключей по 90 дней за раз, не больше 50 кодов в сутки и 200 за 30 дней. Старый эндпоинт помечен устаревшим и уходит в К0a.
- **Из командной строки**: `docker compose exec site npm run grants:create -- --count 5 --days 30 --series "Тестеры, волна 1" --purpose tester`. Коды печатаются один раз и **не работают**, пока владелец не подтвердит партию в админке («Партии»). Подтверждение проверяет те же потолки. Партию можно отклонить.
- Passkey на каждую операцию, журнал с якорями и `admin.<домен>` — К0b.

## 13. Обновление

```bash
cd /opt/gargona && git pull && cd site && docker compose up -d --build
```

Caddy — только точная версия в `docker-compose.yml`. Новую версию смотреть на github.com/caddyserver/caddy/releases, менять тег руками.

## Чего здесь нет (следующие задачи)

- К0a: партии с получателем, резервы, два вида отзыва, миграция старых ключей в «legacy», удаление старого `POST /api/admin/keys`, лимиты неудач по IPv6 /64 в базе.
- К0b: passkey владельца, подпись операций, журнал с цепочкой хешей и якорями в почте и Telegram, карантин, `admin.<домен>`.
- E22.3: тревоги в Telegram, сводка, монитор `getWebhookInfo` каждые 5 минут, письмо о входе по SSH.
- Сверка платежа Stars через `getStarTransactions` и ротация секрета вебхука раз в месяц — до включения Stars.
