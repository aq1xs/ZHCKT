import { isTauri } from '@tauri-apps/api/core';
import { fetch as nativeFetch } from '@tauri-apps/plugin-http';

const native = isTauri();
const server = 'http://127.0.0.1:3000';

export async function request(path, { method = 'GET', token, body } = {}) {
  let response;
  try {
    response = await (native ? nativeFetch : fetch)((native ? server : '') + path, {
      method,
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new Error('Нет связи с локальным сервером. Проверьте, что он запущен.');
  }
  const result = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const message = {
      401: path === '/api/auth/login' ? 'Неверное имя пользователя или пароль.' : 'Войдите заново.',
      403: 'У этой учётной записи нет доступа к действию.',
      409: 'Сервер отклонил изменение. Проверьте актуальные данные.',
      429: 'Слишком много запросов. Подождите ' + (response.headers.get('Retry-After') ?? 'несколько') + ' с и повторите действие.',
    }[response.status];
    const error = new Error(message ?? result?.message ?? 'Ошибка сервера (' + response.status + ').');
    error.status = response.status;
    error.detail = result?.message;
    throw error;
  }
  if (response.status !== 204 && result === null) throw new Error('Сервер вернул неожиданный ответ.');
  return result;
}

export const eventsUrl = native ? 'ws://127.0.0.1:3000/ws' :
  (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
