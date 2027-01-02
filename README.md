# Dasturxon

A Telegram mini app. Make a 10-question quiz about yourself and share the link. Each friend gets
one try, and their score decides their seat at your table. The best score takes the To‘r, the seat
of honour; ties go to the faster player.

This is the API and the bot (Node). The mini app itself is in
[dasturxon-frontend](https://github.com/muhammadziyo-bot/dasturxon-frontend).

    src/                API and bot      -> Render
    database/           tables           -> Supabase
    render.yaml         Render settings

Everything people see is in Uzbek: `src/messages.js` here, `i18n.js` and `bank.js` in the frontend.

## Try it locally

No accounts needed. Telegram and the database are simulated.

Put both repositories side by side, in folders called `frontend` and `backend`:

    git clone https://github.com/muhammadziyo-bot/dasturxon-frontend frontend
    git clone https://github.com/muhammadziyo-bot/dasturxon-backend backend
    cd backend && npm install && npm run dev

- http://localhost:3000/?as=1 – a host with guests
- http://localhost:3000/?as=2&code=demo – a friend opening the invite, ready to play
- http://localhost:3000/?as=9 – someone new

The local version runs in **test mode**: you can replay a quiz and edit one that has been started.
To try the real rules, run `TEST_MODE=false npm run dev`. Online, test mode is off unless you set
`TEST_MODE=true` on Render; remove it before launch.

Tests: `npm test`.

To try it in real Telegram from your computer, see `dev/phone.js`.

## Put it online

1. **Bot.** In @BotFather: `/newbot`, keep the token private.
2. **Supabase.** New project (Frankfurt). SQL Editor: paste `database/schema.sql`, Run.
   Then Connect -> **Session pooler** and copy the URI with your password filled in.
   (Use the pooler, not the direct connection: that one needs IPv6.)
3. **Vercel.** Import `dasturxon-frontend` and deploy. Copy the address.
4. **Render.** New -> Web Service -> Public Git Repository -> the address of this repository. Copy the
   settings and variable names from `render.yaml`. `WEB_URL` is the Vercel address, without a slash at
   the end. The bot connects itself when the server starts. Connected by address, Render does not
   notice new pushes: use Manual Deploy after each change.
5. **Join them.** Put the Render address in the frontend's `config.js` and push. Vercel redeploys.
6. **BotFather again.** Your bot -> Bot Settings -> Configure Mini App -> enable, and give it the
   Vercel address. Invite links (`t.me/yourbot?startapp=...`) do not work without this step.
7. **The card under every copied link** is made by Telegram from your bot's profile. In BotFather set the
   bot's name, About text, description and picture; without them the card looks empty.

## The shared picture

"Send" and "Post to my story" share a picture of the table, drawn by `src/card.js` from the
dishes in `src/art.js`, a copy of the frontend's `art.js`. If it cannot be made or sent, people share a text link instead.

## Replying to notes

A host can answer a guest's note through the bot. The bot passes the reply on and does not store it. It
reaches only people who started the bot; otherwise the host is told. At most 5 a day to the same guest.

## Rankings

`src/ranking.js`: the most guests, and the best average score (from 5 guests). Ties go to
whoever reached that many guests first, and to the table whose guests answered faster. A table is listed only after
its host agrees, in the `ranked` column. After updating from an older version, run `database/schema.sql` again.

## Announcements

From the `ADMIN_ID` account, send the bot `/elon` followed by a text. It shows you the message and how many
people would get it. `/yubor` sends it to everyone the bot can message; `/bekor` drops it.

`/kanal` does the same for a post in the news channel. Set `CHANNEL` to its name, like `@name`, and make the
bot an admin there who can post. The app and the welcome message then link to it too. Bold text, links and other formatting are kept.

## Is it growing?

Send `/stats` to the bot from the `ADMIN_ID` account. **Growth factor** is how many new tables each
table brings within 3 days. Above 1 it grows by itself; below 1, improve the loop before promoting.

It also shows how many people opened the app today, how many of them had joined on an earlier day, and how
many of yesterday's newcomers came back. Days are counted in Tashkent time, from when `visits` was added.

## Before real traffic

- Free Render servers sleep after 15 idle minutes and take about a minute to wake.
  The app shows a waiting message, but many people will leave. Upgrade before promoting.
- Vercel's free plan is for non-commercial use, and ads count as commercial.
  Move to a paid plan, or host the frontend elsewhere, before earning. It is only static files.
- The database connection is encrypted, but by default the server's certificate is not checked.
  To check it, put Supabase's certificate (Database Settings -> SSL) in a `DATABASE_CA` variable.
