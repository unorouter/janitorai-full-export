# JanitorAI Full Export

Tampermonkey userscript that exports your whole JanitorAI account as one JSON file: every chat with every message, the character cards behind them, and every lorebook that is reachable from your session.

Install from Greasy Fork: https://greasyfork.org/en/scripts/593605-janitorai-full-export

Everything runs in your own browser and stays on your device. The script only talks to JanitorAI (jani.com, formerly janitorai.com), the file lands on your disk, and the Uno Chat import writes into a local database inside your browser. Nothing is uploaded to unorouter or anyone else.

Full guide with desktop and Android steps: https://unorouter.com/en/docs/chat/janitorai-import

## How to use

1. Install a userscript manager. Tampermonkey works on Chrome, Edge, Brave, Firefox, and Firefox for Android.
   https://www.tampermonkey.net/
2. Open the Greasy Fork page above and click "Install this script".
3. Go to https://jani.com and log in.
4. A pink "Export all" button appears in the bottom right corner. Click it and wait. The button shows progress.
5. When it finishes, a file named `janitorai-full-YYYY-MM-DD.json` is downloaded.

Large accounts take a while. Progress is saved after every character, so if the tab reloads, the browser closes or the session runs out, the button offers "Resume" and continues where it stopped. "Start over" throws the saved progress away. Rate limits and network errors are retried on their own, and the button shows the wait. Keep the tab in front, because JanitorAI only renews your login in a visible tab.

On Android only Firefox works, because Chrome for Android has no extensions. In Firefox open the three dots menu, then Add-ons, add Tampermonkey, then follow the same steps. Keep the screen on and stay in Firefox until the export finishes.

## Import into Uno Chat

Go to https://unorouter.com/en/chat, open the three dots menu in the top right, then Tools, then Import / Export / Debug, then Import chat, and pick the downloaded file. Chats, characters, and lorebooks come in together.

## What it exports

- every character you have chatted with: name, description, personality, scenario, example dialogs, first message, alternate greetings, tags, avatar (URL plus the image inlined as data)
- every chat: all messages including swipes (`is_main` marks the chosen response), the persona used in that chat
- every lorebook attached to those characters, including private ones, because JanitorAI still resolves them into the prompt it builds for a generation
- a `skipped` list naming everything that could not be fetched, with the reason

## What it cannot export

A character whose creator hid the definition AND turned proxy access off. Both flags closed means the text is never assembled anywhere the browser can see it. The chat history for that character is still exported in full. Such cards show up in the `skipped` list.

## Output shape

A complete example with made up data is in [examples/example-export.json](examples/example-export.json).

```json
{
  "exported_at": "2026-12-15T09:00:00.000Z",
  "characters": {
    "<character_id>": {
      "character_id": "...",
      "character_name": "...",
      "card": {
        "name": "...",
        "description": "...",
        "personality": "...",
        "scenario": "...",
        "first_mes": "...",
        "mes_example": "...",
        "creator": "...",
        "alternate_greetings": [],
        "tags": [],
        "avatar": "https://...",
        "avatar_data": "data:image/...;base64,...",
        "assembled_prompt": null
      },
      "lorebooks": [
        { "id": "...", "title": "...", "entries": [], "scan_depth": 4 }
      ],
      "chats": [
        {
          "chat_id": 0,
          "summary": "",
          "updated_at": "...",
          "chat_count": 0,
          "persona": { "name": "...", "appearance": "...", "pronouns": "..." },
          "messages": [
            { "id": 0, "is_bot": true, "is_main": true, "message": "...", "created_at": "..." }
          ]
        }
      ]
    }
  },
  "skipped": [{ "character": "...", "what": "definition", "why": "..." }]
}
```

- The card fields follow the Character Card V2 names (`first_mes`, `mes_example`, `alternate_greetings`).
- `is_main: false` marks a swipe the user did not keep. Skip those for a linear chat.
- `assembled_prompt` is only filled when the creator hid the definition, and holds the prompt JanitorAI built for a generation.
- Lorebook entries come through as JanitorAI stores them. A book with `recovered: true` was rebuilt from that prompt, so its entries have no keys and are always on.

## License

MIT
