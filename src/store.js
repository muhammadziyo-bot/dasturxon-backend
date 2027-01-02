import { randomInt } from 'node:crypto';

export const DISHES = ['osh', 'somsa', 'manti', 'shashlik', 'norin', 'shorva', 'non', 'sumalak', 'anor', 'qovun', 'uzum', 'holva'];
export const CLOTHS = ['atlas', 'lojuvard', 'anor'];
export const SEATS_SHOWN = 60;
export const QUIZ_LENGTH = 10;

const TODAY = "(now() at time zone 'Asia/Tashkent')::date";
const JOINED = "(u.created_at at time zone 'Asia/Tashkent')::date";
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const newCode = () => Array.from({ length: 9 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

/** `db` is anything with query(text, params) -> { rows }: a pg Pool, or PGlite in tests. */
export function createStore(db) {
  const all = async (text, params = []) => (await db.query(text, params)).rows;
  const one = async (text, params) => (await all(text, params))[0] ?? null;
  // pg returns bigint as a string. Telegram ids fit safely in a JS number.
  const fixUser = (u) => u && {
    ...u, id: Number(u.id),
    invited_by: u.invited_by && Number(u.invited_by),
  };

  return {
    async upsertUser({ id, name, photo, canWrite, invitedBy }) {
      return fixUser(await one(
        `insert into users (id, code, name, photo_url, can_write, invited_by)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (id) do update set
           name = excluded.name, photo_url = coalesce(excluded.photo_url, users.photo_url),
           can_write = users.can_write or excluded.can_write
         returning *`,
        [id, newCode(), name, photo ?? null, !!canWrite, invitedBy ?? null]));
    },
    async userById(id) { return fixUser(await one('select * from users where id = $1', [id])); },
    async hostByCode(code) {
      return fixUser(await one('select * from users where code = $1 and hosted_at is not null', [code]));
    },
    setCanWrite: (id, value) => all('update users set can_write = $2 where id = $1', [id, value]),
    /** Null if someone has already started the quiz: it is locked from then on, unless forced. */
    async host(id, cloth, quiz, force = false) {
      return fixUser(await one(
        `update users set cloth = $2, quiz = $3::jsonb, hosted_at = coalesce(hosted_at, now())
         where id = $1 and ($4::boolean or not exists (select 1 from guests where host_id = $1)) returning *`,
        [id, cloth, JSON.stringify(quiz), force]));
    },
    async isLocked(hostId) {
      return !!(await one('select 1 as ok from guests where host_id = $1 limit 1', [hostId]));
    },

    /** Seats in order: best score first, and the faster player wins a tie. Seat 1 is the To‘r. */
    async seats(hostId, viewerId) {
      const rows = await all(
        `with s as (
           select g.guest_id, g.dish, g.note, g.score, u.name,
             extract(epoch from g.finished_at - g.started_at)::int as time, u.photo_url, u.code,
             row_number() over (order by g.score desc, g.finished_at - g.started_at, g.guest_id)::int as seat,
             count(*) over ()::int as total
           from guests g join users u on u.id = g.guest_id
           where g.host_id = $1 and g.finished_at is not null and not g.removed)
         select * from s where seat <= $2 or guest_id = $3 order by seat`,
        [hostId, SEATS_SHOWN, viewerId]);
      const guests = rows.map((r) => {
        const mine = Number(r.guest_id) === viewerId;
        return {
          id: r.code, name: r.name, photo: r.photo_url, dish: r.dish, score: r.score, time: r.time, seat: r.seat, mine,
          hasNote: r.note !== '',
          // Notes are private between the guest and the host.
          note: viewerId === hostId || mine ? r.note : undefined,
        };
      });
      return { total: rows[0]?.total ?? 0, guests };
    },

    playOf: (hostId, guestId) => one(
      `select *, extract(epoch from coalesce(finished_at, now()) - started_at)::int as time
       from guests where host_id = $1 and guest_id = $2`, [hostId, guestId]),
    /** Starts the clock on the first call; later calls resume the same single attempt. */
    async startPlay(hostId, guestId) {
      await all('insert into guests (host_id, guest_id) values ($1, $2) on conflict do nothing', [hostId, guestId]);
      return this.playOf(hostId, guestId);
    },
    /** Test mode only: forgets an attempt so the same person can play again. */
    forgetPlay: (hostId, guestId) => all('delete from guests where host_id = $1 and guest_id = $2', [hostId, guestId]),
    /** Null if this question was already answered, so nobody can answer twice. */
    answer: (hostId, guestId, step, right) => one(
      `update guests set step = step + 1, score = score + $4::int,
         finished_at = case when step + 1 >= $5::int then now() end
       where host_id = $1 and guest_id = $2 and step = $3 and finished_at is null and not removed
       returning *`, [hostId, guestId, step, right ? 1 : 0, QUIZ_LENGTH]),
    /** Who holds a given seat, as a user. */
    async guestAtSeat(hostId, seat) {
      return fixUser(await one(
        `select u.* from guests g join users u on u.id = g.guest_id
         where g.host_id = $1 and g.finished_at is not null and not g.removed
         order by g.score desc, g.finished_at - g.started_at, g.guest_id offset $2 limit 1`, [hostId, seat - 1]));
    },
    async sit(hostId, guestId, dish, note) {
      return !!(await one(
        `update guests set dish = $3, note = $4
         where host_id = $1 and guest_id = $2 and finished_at is not null and not removed returning 1 as ok`,
        [hostId, guestId, dish, note]));
    },
    async guestByCode(hostId, code) {
      return fixUser(await one(
        `select u.*, g.note from guests g join users u on u.id = g.guest_id
         where g.host_id = $1 and u.code = $2 and not g.removed`, [hostId, code]));
    },
    removeGuest: (hostId, guestId) =>
      all('update guests set removed = true where host_id = $1 and guest_id = $2', [hostId, guestId]),

    setRanked: (id, value) => all('update users set ranked = $2 where id = $1 and hosted_at is not null', [id, value]),
    /** Guests and average score of every table in the rankings, and of `id`'s own, ranked or not. */
    async tables(id = null) {
      const rows = await all(
        `select u.id, u.code, u.name, u.photo_url, g.guests, g.average, g.pace, g.reached
         from users u join (
           select host_id, count(*)::int as guests, avg(score)::float as average, max(finished_at) as reached,
             -- The middle time, so one guest who left and came back does not spoil it.
             percentile_cont(0.5) within group (order by extract(epoch from finished_at - started_at)::float)::int as pace
           from guests where finished_at is not null and not removed group by host_id) g on g.host_id = u.id
         where u.hosted_at is not null and case when $1::bigint is null then u.ranked else u.id = $1 end`, [id]);
      return rows.map((r) => ({
        id: Number(r.id), code: r.code, name: r.name, photo: r.photo_url, guests: r.guests, average: r.average, pace: r.pace, reached: +new Date(r.reached),
      }));
    },

    async reachableIds() { return (await all('select id from users where can_write order by id')).map((r) => Number(r.id)); },

    recordVisit: (id) => all(`insert into visits (day, user_id) values (${TODAY}, $1) on conflict do nothing`, [id]),

    async stats() {
      return one(`select
        (select count(*) from users)::int as users,
        (select count(*) from users where can_write)::int as reachable,
        (select count(*) from users where hosted_at is not null)::int as hosts,
        (select count(*) from guests)::int as started,
        (select count(*) from guests where finished_at is not null)::int as finished,
        (select count(*) from users where hosted_at > now() - interval '1 day')::int as hosts_today,
        (select count(*) from visits where day = ${TODAY})::int as today,
        (select count(*) from visits v join users u on u.id = v.user_id where v.day = ${TODAY} and ${JOINED} < ${TODAY})::int as returned,
        (select count(*) from users u where ${JOINED} = ${TODAY} - 1)::int as joined_yesterday,
        (select count(*) from visits v join users u on u.id = v.user_id where v.day = ${TODAY} and ${JOINED} = ${TODAY} - 1)::int as back_next_day,
        -- Growth factor: tables brought by each host within 3 days of laying theirs.
        (select round(avg((select count(*) from users c
             where c.invited_by = p.id and c.hosted_at < p.hosted_at + interval '3 days')), 2)
           from users p where p.hosted_at between now() - interval '10 days' and now() - interval '3 days')::float as k`);
    },
  };
}
