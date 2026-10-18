# Базовый шаблон профиля Claude для бенчмарка

`node bench/bench.mjs profiles prepare` кладёт отсюда `settings.json` в каждый новый профиль
`<данные>/claude/A`, `B`, `C` (README §2.1; `<данные>` — папка данных вне репозитория и вне домашней папки,
`GARGONA_BENCH_DATA`, см. `bench/README.md`):

- без хуков и без правил `permissions` — правила владельца в бенчмарк не попадают;
- `ENABLE_CLAUDEAI_MCP_SERVERS=false` — коннекторы claude.ai выключены (та же переменная ставится и в
  `launch.cmd` прогона; на пилоте сверить по `/mcp`, README §2.2);
- `enableAllProjectMcpServers: false` — серверы из `.mcp.json` папки прогона сами не включаются.

Ключи этого файла — ровно `allowlist.json` → `settings.allowedKeys`; всё остальное (`model`, `outputStyle`,
`statusLine`, `apiKeyHelper`, лишние переменные `env`) `profiles verify` считает загрязнением профиля.

Чего здесь нет и не будет: учётных данных, `.claude.json`, плагинов, `CLAUDE.md`. Вход (`/login`) владелец
делает сам в каждом профиле; плагины из разрешённого списка ставит заново через `/plugin` в A и B.

Свои навыки владелец кладёт руками в `<данные>/claude/template/skills/`: настоящие копии нужных ему навыков
(не ссылки и не junction) **без** `gargona-*` и без навыков из запрещённого списка `bench/allowlist.json` —
`prepare` на них отказывает. Скрипт эту папку только читает и ничего не копирует из `~/.claude` сам.
