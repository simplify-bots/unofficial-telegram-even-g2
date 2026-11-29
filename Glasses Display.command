#!/bin/zsh -l
set -eu
cd -- "${0:A:h}"
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
export BOT_DIALOG_PORT="${BOT_DIALOG_PORT:-5174}"

if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  echo 'Для запуска установите Node.js и npm, затем снова откройте этот файл.'
  exit 1
fi
if [[ ! -f node_modules/@evenrealities/evenhub-simulator/bin/index.js || ! -f node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs ]]; then
  npm ci
fi

is_messenger_running() {
  curl --silent --fail --max-time 2 "http://127.0.0.1:$BOT_DIALOG_PORT/" | grep -Fq 'id="bot-dialog-app"'
}

if ! is_messenger_running; then
  npm run build
  node server.mjs &
  server_pid=$!
  trap 'kill "$server_pid" 2>/dev/null || true' EXIT
  for attempt in {1..40}; do
    if is_messenger_running; then break; fi
    if ! kill -0 "$server_pid" 2>/dev/null; then break; fi
    sleep 0.25
  done
  if ! is_messenger_running; then
    echo "Не удалось открыть Unofficial Telegram Messenger на порту $BOT_DIALOG_PORT."
    exit 1
  fi
fi

if [[ -n "${TELEGRAM_MANAGER_TOKEN:-}" || -s .env.manager.local ]]; then
  node assistant.mjs </dev/null >/dev/null 2>&1 &!
fi

echo "Открываю официальный Glasses Display. Локальное приложение — http://127.0.0.1:$BOT_DIALOG_PORT/"
node simulator.mjs "$@"
