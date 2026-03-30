const axios = require('axios');

const API_URL = process.env.API_URL || 'https://ambulance-api-6mso.onrender.com/partner';

// Store JWT tokens per chat (chatId -> { token, phone })
const sessions = new Map();

async function login(phone, password) {
  const res = await axios.post(`${API_URL}/login_check`, { phone, password });
  return res.data.token;
}

function setSession(chatId, token, phone) {
  sessions.set(String(chatId), { token, phone });
}

function getSession(chatId) {
  return sessions.get(String(chatId));
}

function clearSession(chatId) {
  sessions.delete(String(chatId));
}

function authHeaders(chatId) {
  const session = getSession(chatId);
  if (!session) return null;
  return { Authorization: `Bearer ${session.token}` };
}

async function apiGet(chatId, endpoint, params = {}) {
  const headers = authHeaders(chatId);
  if (!headers) throw new Error('not_authenticated');
  const res = await axios.get(`${API_URL}${endpoint}`, { headers, params });
  return res.data;
}

async function apiPost(chatId, endpoint, data = {}) {
  const headers = authHeaders(chatId);
  if (!headers) throw new Error('not_authenticated');
  const res = await axios.post(`${API_URL}${endpoint}`, data, { headers });
  return res.data;
}

module.exports = { login, setSession, getSession, clearSession, apiGet, apiPost };
