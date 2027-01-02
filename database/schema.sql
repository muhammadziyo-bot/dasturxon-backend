-- Paste into Supabase -> SQL Editor -> Run. Safe to run again.

create table if not exists users (
  id           bigint primary key,            -- Telegram user id
  code         text not null unique,          -- public id used in invite links
  name         text not null,
  photo_url    text,
  can_write    boolean not null default false, -- may the bot message them?
  invited_by   bigint,                         -- whose link first brought them here
  cloth        text not null default 'atlas',
  quiz         jsonb,                          -- ten questions with the host's own answers
  hosted_at    timestamptz,                    -- null until they lay their own table
  created_at   timestamptz not null default now()
);
create index if not exists users_invited_by on users (invited_by) where hosted_at is not null;
create index if not exists users_hosted_at on users (hosted_at);

create table if not exists guests (
  host_id         bigint not null references users (id) on delete cascade,
  guest_id        bigint not null references users (id) on delete cascade,
  dish            text,                       -- chosen after the quiz
  note            text not null default '',
  step            integer not null default 0, -- questions answered so far
  score           integer not null default 0,
  started_at      timestamptz not null default now(),
  finished_at     timestamptz,                -- null while still playing: no seat yet
  removed         boolean not null default false,
  primary key (host_id, guest_id)
);
create index if not exists guests_guest on guests (guest_id);

-- Whether a host lets everyone find their table in the rankings. Null until they are asked.
alter table users add column if not exists ranked boolean;

-- One row for each day (in Tashkent) someone opened the app, to see who comes back.
create table if not exists visits (
  day      date not null,
  user_id  bigint not null references users (id) on delete cascade,
  primary key (day, user_id)
);

-- Supabase exposes public tables through its own web API. RLS with no policies
-- shuts that door; our server connects directly as the owner and is unaffected.
alter table users enable row level security;
alter table guests enable row level security;
alter table visits enable row level security;
