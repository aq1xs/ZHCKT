import { isTauri, invoke } from '@tauri-apps/api/core';
import { request } from '../api.js';
export const native = isTauri();
export const serverOrigin = native ? 'http://127.0.0.1:3000' : location.origin;
export const session = { token: sessionStorage.getItem('zhckt-token') };
export function setToken(token) {
  session.token = token;
  if (token) sessionStorage.setItem('zhckt-token', token); else sessionStorage.removeItem('zhckt-token');
}
export async function api(path, method = 'GET', body) {
  try { return await request(path, { method, body, token: session.token }); }
  catch (error) { if (error.detail) error.message = error.detail; throw error; }
}
export function openOverlay(url) {
  if (native) return invoke('open_obs_url', { url });
  window.open(url, '_blank', 'noopener');
}
