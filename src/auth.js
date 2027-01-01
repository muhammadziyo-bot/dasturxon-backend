import { createHmac, timingSafeEqual } from 'node:crypto';

const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

const signature = (params, botToken) => {
  const lines = [...params].filter(([k]) => k !== 'hash').map(([k, v]) => `${k}=${v}`).sort();
  return hmac(hmac('WebAppData', botToken), lines.join('\n'));
};

/** Returns the Telegram user, or null if initData is forged, malformed or stale. */
export function verifyInitData(initData, botToken, { maxAge = 86400, now = Date.now() / 1000 } = {}) {
  const params = new URLSearchParams(initData);
  const given = Buffer.from(params.get('hash') ?? '', 'hex');
  const expected = signature(params, botToken);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (!(now - Number(params.get('auth_date')) < maxAge)) return null;
  try {
    const user = JSON.parse(params.get('user'));
    return Number.isSafeInteger(user?.id) && !user.is_bot ? user : null;
  } catch {
    return null;
  }
}

/** Used by the local dev server and tests to act as Telegram. */
export function signInitData(user, botToken, authDate = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams({ auth_date: String(authDate), user: JSON.stringify(user) });
  params.set('hash', signature(params, botToken).toString('hex'));
  return params.toString();
}
