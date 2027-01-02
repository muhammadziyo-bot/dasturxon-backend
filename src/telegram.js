export function createTelegram(token) {
  return async function call(method, params = {}) {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json();
    if (!data.ok) throw Object.assign(new Error(`${method}: ${data.description}`), { code: data.error_code, retryAfter: data.parameters?.retry_after });
    return data.result;
  };
}
