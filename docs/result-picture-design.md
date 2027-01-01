# Result picture: design and build plan

**Why.** A shared picture of the table is more tempting than a text link, so more friends play.

**Goals.** Guests who finished, and hosts, share a picture to chats, groups, channels and Stories.
**Not included.** Changes to the quiz, reveal animations, match scores, database changes.

## Approaches
- **A. Server draws it (chosen).** Shows the real table and cannot be faked. Costs some server time.
- B. Phone draws it. Fast, but anyone could send any image under the bot's name.
- C. Ready-made pictures. Simplest, but no names or real table.

## Behaviour
- Guest: score, host's name, "Can you beat <guest>?". Host: "How well do you know me?".
- The table: host's cloth, To‘r, up to six more dishes, free seats. Other guests are never named.
  The sharer's own plate has a gold ring and is always shown.
- Text is in Uzbek, like the whole app. The bot's name is at the bottom.
- Two buttons under the message: open this table (`startapp=CODE`), or lay your own
  (`startapp=new_CODE`, which also credits the host for the invitation).
- Copied links are unchanged and keep Telegram's Launch card.
- Stories get the same picture. Only Premium users get a clickable link there.
- Any failure falls back to the text message, then to the plain share link.

## Builder's calls
- `@napi-rs/canvas` draws `src/art.js`, a copy of the frontend's; JPEG, 1080x1350.
- Pictures stay in memory (newest 200) at an unguessable address, `/card/<hash>.jpg`. Telegram copies
  a picture when it is sent, so nothing needs storing for longer.
- Fancy letters in names become plain ones; symbols the fonts lack are left out.
- The frontend and backend are separate repositories, so a test checks that the two copies match.

## Plan
1. `backend/src/card.js`: name cleaning, choosing plates, drawing. Test, then look at the output.
2. `backend/src/app.js`: `card` call, `/card/` address, picture in `share`, `new_` links. Test.
3. `frontend/`: preview and Stories button in the share sheet.
4. `backend/dev/dev.js`, `render.yaml`, `README.md`.
5. Run all tests and check the share sheet in a browser.
