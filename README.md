# Unofficial Telegram for Even G2

If you coordinate work in Telegram groups or follow news across channels, Unofficial Telegram lets you read and reply from your Even G2 smart glasses. Get an AI summary of the messages you missed, open the conversation, and reply to a specific message with a voice note or dictated text. You can also run bot commands and use Telegram Mini Apps on the glasses.

**[Try the interactive guest demo](https://g2.simplify-bots.com/?guest=1&preview=1&lang=en)** on your phone or computer. It opens a set of sample chats you can explore without glasses or a Telegram account.

[Watch the 2:50 demo](https://www.youtube.com/watch?v=uaxrpYAh4xo) · [Open the companion app](https://g2.simplify-bots.com/) · [DoraHacks project](https://dorahacks.io/build/52608)

### What to try in the guest demo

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

To build the installable Even G2 package against the hosted service, run the following command. For a self-hosted setup, supply your own HTTPS origin. The command writes `release/even-messenger-0.1.5.ehpk`.

```sh
npm run pack:g2 -- https://g2.simplify-bots.com
```

For the optional server-based sign-in, copy `.env.example` to `telegram.local.env` in the project directory, set `TELEGRAM_API_ID` and `TELEGRAM_API_HASH` from [Telegram](https://my.telegram.org/apps), then restart the local server. Open [the companion](http://127.0.0.1:5174/), enter your number and the code Telegram sends. Connected accounts can read and send real messages.

AI summaries and speech recognition are optional. Configure `OPENROUTER_API_KEY` and `DEEPGRAM_API_KEY` as server environment variables for self-hosting, or supply personal keys through **Voice & AI**. A summary uses the content the user selects and confirms. The hosted guest demo supplies limited team-funded access. Guest conversations are authored examples.

### Direct Telegram connection

The [guest preview](http://127.0.0.1:5174/?guest=1&preview=1) works immediately after the setup commands above. To use your Telegram account, open the [direct sign-in preview](http://127.0.0.1:5174/?localTelegram=1&chat=me&preview=1). A fresh checkout has no shared Telegram app credentials. The sign-in form asks for your own [Telegram API ID and API Hash](https://my.telegram.org/apps), then offers QR or phone sign-in. Provider keys go in **Voice & AI**.

For a hosted site and a package built against it, optionally set `BOT_DIALOG_DEVICE_TELEGRAM_API_ID` and `BOT_DIALOG_DEVICE_TELEGRAM_API_HASH` in the Node server environment before starting the service. Use a dedicated Telegram application pair. The web client and packaged WebView read the pair at runtime from a public, credential-free configuration endpoint. When it responds with a valid pair, the form offers QR or phone sign-in immediately. If it is unavailable, the form asks for credentials entered on the device. The server ignores a pair that reuses the standard sign-in API ID or API Hash. Keep values out of Git and `.ehpk` files. The hosted preview is available at [g2.simplify-bots.com](https://g2.simplify-bots.com/?localTelegram=1&chat=me&preview=1).

The direct connection supports text in personal chats, regular groups and Saved Messages. The device reads from Telegram and keeps the Telegram session locally. A confirmed single-chat summary uses your OpenRouter key and goes directly to OpenRouter. Dictation uses either your own Deepgram key directly or the existing, limited application key through the hosted guest endpoint. The standard hosted sign-in is available for additional Telegram features.

### Preview with the hosted demo

Run `npm run build` and `npm run preview:local` to start the [G2 preview on port 5184](http://127.0.0.1:5184/?guest=1&preview=1). This serves the local build and uses the hosted guest API for demo chats and app-key dictation. Direct Telegram sign-in asks for your own app credentials by default. To test the hosted configuration in this preview, run `EVEN_PREVIEW_USE_HOSTED_TELEGRAM_CONFIG=1 npm run preview:local`.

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
