# Unofficial Telegram for Even G2

A drawing was due at three. While you were away, your team moved it to five. Open the project chat on your glasses, catch up on the hour you missed and reply to the person waiting for the drawing.

**[Try the interactive guest demo](https://g2.simplify-bots.com/?guest=1&preview=1&lang=en)** · [Watch the 2:50 demo](https://www.youtube.com/watch?v=uaxrpYAh4xo) · [Open the companion app](https://g2.simplify-bots.com/) · [DoraHacks project](https://dorahacks.io/build/52608)

### Try it in a browser

The guest demo opens an isolated copy of the example conversations. It works on a phone or desktop and requires no Telegram account.

1. Open **Studio North**, choose **Catch up** for the past hour, review the selected content and confirm. Open the chat from the summary and reply to Maya.
2. Open **Chat digests**, select **Projects** and run **Get digest**. **By chat** shows where each update came from.
3. Open **Studio Desk Bot**. Try a command or tap **Choose a time**, pick a workshop session in the HTML Mini App and get a ticket in the chat.

### Run locally

The development setup used macOS, Node.js 26, npm, Google Chrome and FFmpeg (including ffprobe). Use the versions pinned in the lockfile.

```sh
npm ci
BOT_DIALOG_PORT=5174 npm run dev
```

Open [the local browser preview](http://127.0.0.1:5174/?guest=1&preview=1&lang=en). To run the official Even Hub Simulator, leave the server running and start the following in another terminal.

```sh
BOT_DIALOG_PORT=5174 BOT_DIALOG_LANG=en npm run simulator
```

To build the installable Even G2 package against the hosted service, run the following command. For a self-hosted setup, supply your own HTTPS origin. The command writes `release/even-messenger-0.1.0.ehpk`.

```sh
npm run pack:g2 -- https://g2.simplify-bots.com
```

To connect your own Telegram account, copy `.env.example` to `telegram.local.env` in the project directory, set `TELEGRAM_API_ID` and `TELEGRAM_API_HASH` from [Telegram](https://my.telegram.org/apps), then restart the local server. Open [the companion](http://127.0.0.1:5174/), enter your number and the code Telegram sends. Connected accounts can read and send real messages.

AI summaries and speech recognition are optional. Configure `OPENROUTER_API_KEY` and `DEEPGRAM_API_KEY` as server environment variables for self-hosting, or supply personal keys through **Voice & AI**. A summary uses the content the user selects and confirms. The hosted guest demo supplies limited team-funded access. Guest conversations are authored examples.

### Checks

```sh
npm run build
npm test
node scripts/check-quick-tour.mjs
node scripts/check-catch-up.mjs
```

### What we built for Heads Up

**Tracks: Messaging & News and AI Assistants & Work.** Before November 23 we researched the Even Hub SDK, its display constraints and possible interaction patterns. During the November 23–29 build week we implemented the G2 interface, gesture navigation, Telegram account integration, messaging and media, bot interactions and Mini Apps, onboarding, Catch up and multi-chat digests. Codex assisted development and testing.

The application uses the Even Hub SDK and Simulator, Telegram MTProto through Teleproto, Chrome, FFmpeg, OpenRouter and Deepgram. It is an independent Telegram client. The browser preview and simulator demonstrate the interface. Physical microphone performance and outdoor legibility still need on-device testing.
