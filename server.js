const http = require("http");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { WebSocketServer, WebSocket } = require("ws");
const express = require("express");
const multer = require("multer");

const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, "data.json");
const UPLOAD_DIR = path.join(__dirname, "uploads");

const app = express();
app.use(express.json({ limit: "10mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/uploads", express.static(UPLOAD_DIR));

// ---------- Загрузка файлов ----------
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().slice(0, 10);
      cb(null, Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + ext);
    }
  }),
  limits: { fileSize: 50 * 1024 * 1024 } // 50 МБ
});

// ---------- Хранилище ----------
let store = {
  users: {},      // id -> {id, name, email, passHash, color}
  sessions: {},   // token -> userId
  chats: [],      // [{id, kind:'direct'|'group'|'channel', name, memberIds:[], serverId?, avatar, color, lastMsg, lastTs, unread, muted}]
  servers: [],    // [{id, name, ownerId, memberIds:[], color, channels:[chatId], avatar}]
  messages: {}    // chatId -> [{id, chatId, from, text, type, meta, ts, me(from user perspective? no - use fromId)}]
};
// message.type: 'text'|'file'|'image'|'video'|'voice'|'video_note'|'location'|'call'
// message.meta: {filename, url, size, duration, lat, lng, callType, callDuration, ...}

function load() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"));
      if (parsed && parsed.users) store = parsed;
    }
  } catch (e) { console.error("Ошибка чтения data.json:", e.message); }
  // нормализация структуры (для старых версий БД)
  if (!Array.isArray(store.chats)) store.chats = [];
  if (!Array.isArray(store.servers)) store.servers = [];
  if (!store.messages) store.messages = {};
}

function save() {
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2)); }
  catch (e) { console.error("Ошибка записи data.json:", e.message); }
}

// ---------- Хелперы ----------
const colors = [
  "#e53935", "#d81b60", "#8e24aa", "#5e35b1", "#3949ab",
  "#1e88e5", "#00897b", "#43a047", "#7cb342", "#f4511e", "#6d4c41", "#546e7a"
];
function pickColor(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return colors[h % colors.length];
}
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
function now() { return Date.now(); }

function hashPassword(pw, salt) {
  salt = salt || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(pw), salt, 32).toString("hex");
  return salt + ":" + hash;
}
function verifyPassword(pw, stored) {
  const [salt, hash] = stored.split(":");
  const calc = crypto.scryptSync(String(pw), salt, 32).toString("hex");
  const a = Buffer.from(hash, "hex"), b = Buffer.from(calc, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function normalizeEmail(e) {
  return String(e || "").trim().toLowerCase();
}
function validEmail(e) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, color: u.color };
}

function initials(name) {
  const parts = String(name || "? ").trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

// ---------- Инициализация (демо-данные для первого запуска) ----------
function ensureDemo() {
  if (Object.keys(store.users).length === 0) {
    const names = [
      ["Алексей Петров", "alexey"],
      ["Мария Смирнова", "maria"],
      ["Иван Кузнецов", "ivan"],
      ["Ольга Волкова", "olga"],
      ["Дмитрий Соколов", "dmitry"],
      ["Наталья Морозова", "natalia"],
      ["Сергей Лебедев", "sergey"],
      ["Анна Козлова", "anna"],
      ["Павел Новиков", "pavel"],
      ["Елена Фёдорова", "elena"]
    ];
    names.forEach(([n, login]) => {
      const id = uid();
      store.users[id] = { id, name: n, email: login + "@demo.local", passHash: hashPassword("demo123"), color: pickColor(n) };
    });
    const raboch = { id: uid(), name: "Рабочая группа", kind: "group", memberIds: Object.keys(store.users).slice(0, 5), color: "#00897b", avatar: "RG", lastMsg: "", lastTs: 0, unread: 3, muted: false };
    store.chats.push(raboch);
    save();
    console.log("Созданы демо-пользователи (пароль demo123):");
    Object.values(store.users).forEach((u) => console.log("  " + u.email));
  }
}

if (!fs.existsSync(DATA_FILE)) { load(); ensureDemo(); } else { load(); }

// ---------- REST: Текущий пользователь ----------
function authUser(req) {
  const h = req.headers.authorization || "";
  const token = h.replace(/^Bearer\s+/i, "").trim();
  return token && store.sessions[token] ? store.users[store.sessions[token]] : null;
}

app.get("/api/me", (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: "Не авторизован" });
  res.json(publicUser(u));
});

app.post("/api/register", (req, res) => {
  const { name, email, password } = req.body || {};
  const em = normalizeEmail(email);
  if (!name || !em || !password) return res.status(400).json({ error: "Заполните имя, email и пароль" });
  if (!validEmail(em)) return res.status(400).json({ error: "Некорректный email" });
  if (String(password).length < 4) return res.status(400).json({ error: "Пароль слишком короткий" });
  if (Object.values(store.users).some((x) => x.email === em)) {
    return res.status(409).json({ error: "Этот email уже зарегистрирован" });
  }
  const id = uid();
  store.users[id] = { id, name: String(name).trim(), email: em, passHash: hashPassword(password), color: pickColor(name) };
  const token = crypto.randomBytes(24).toString("hex");
  store.sessions[token] = id;
  save();
  res.json({ token, user: publicUser(store.users[id]) });
});

app.post("/api/login", (req, res) => {
  const { email, password } = req.body || {};
  const em = normalizeEmail(email);
  const user = Object.values(store.users).find((x) => x.email === em);
  if (!user) return res.status(404).json({ error: "Пользователь не найден. Зарегистрируйтесь." });
  if (!verifyPassword(password, user.passHash)) return res.status(401).json({ error: "Неверный пароль" });
  const token = crypto.randomBytes(24).toString("hex");
  store.sessions[token] = user.id;
  save();
  res.json({ token, user: publicUser(user) });
});

app.get("/api/users", (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: "Не авторизован" });
  const others = Object.values(store.users)
    .filter((x) => x.id !== u.id)
    .map(publicUser);
  res.json(others);
});

// ---------- Чаты ----------
app.get("/api/chats", (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: "Не авторизован" });
  const my = store.chats.filter((c) => c.memberIds.includes(u.id));
  const list = my.map((c) => chatView(c, u.id));
  res.json(list);
});

function chatView(c, viewerId) {
  const v = {
    id: c.id,
    kind: c.kind,
    name: c.name,
    avatar: c.avatar || "",
    color: c.color,
    lastMsg: c.lastMsg,
    lastTs: c.lastTs,
    unread: chatUnread(c, viewerId),
    muted: c.muted
  };
  if (c.kind === "direct") {
    const otherId = c.memberIds.find((m) => m !== viewerId);
    const other = store.users[otherId];
    v.name = other ? other.name : v.name;
    v.color = other ? other.color : v.color;
    v.online = !!onlineUsers.get(otherId);
  }
  return v;
}
function cviewerKey(c, viewerId) { return c.memberIds.indexOf(viewerId); }
function chatUnread(c, viewerId) {
  if (c.unread == null) return 0;
  if (typeof c.unread === "number") return c.unread;
  const idx = cviewerKey(c, viewerId);
  return (idx >= 0 && c.unread[idx]) || 0;
}

app.get("/api/chats/:id/messages", (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: "Не авторизован" });
  const chat = store.chats.find((x) => x.id === req.params.id);
  if (!chat || !chat.memberIds.includes(u.id)) return res.status(404).json({ error: "Чат не найден" });
  res.json(store.messages[chat.id] || []);
});

app.post("/api/chats/direct", (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: "Не авторизован" });
  const { userId } = req.body || {};
  const other = store.users[userId];
  if (!other) return res.status(404).json({ error: "Пользователь не найден" });
  let chat = store.chats.find((c) => c.kind === "direct" && c.memberIds.includes(u.id) && c.memberIds.includes(userId));
  if (!chat) {
    chat = { id: uid(), kind: "direct", name: other.name, memberIds: [u.id, userId], color: other.color, lastMsg: "", lastTs: 0, unread: {}, muted: false };
    store.chats.push(chat);
    store.messages[chat.id] = [];
    save();
  }
  res.json(chatView(chat, u.id));
});

// ---------- Группы ----------
app.post("/api/groups", (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: "Не авторизован" });
  const { name, memberIds } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: "Введите название группы" });
  const members = Array.isArray(memberIds) ? memberIds.filter((m) => store.users[m]) : [];
  const all = Array.from(new Set([u.id, ...members]));
  const group = {
    id: uid(), kind: "group", name: String(name).trim(),
    memberIds: all, color: pickColor(String(name).trim()),
    avatar: "", lastMsg: "", lastTs: 0, unread: {}, muted: false
  };
  store.chats.push(group);
  store.messages[group.id] = [];
  save();
  res.json(chatView(group, u.id));
});

app.post("/api/groups/:id/join", (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: "Не авторизован" });
  const g = store.chats.find((c) => c.id === req.params.id && c.kind === "group");
  if (!g) return res.status(404).json({ error: "Группа не найдена" });
  if (!g.memberIds.includes(u.id)) { g.memberIds.push(u.id); save(); }
  res.json(chatView(g, u.id));
});

// ---------- Серверы ----------
app.post("/api/servers", (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: "Не авторизован" });
  const { name } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: "Введите название сервера" });
  const server = {
    id: uid(), name: String(name).trim(), ownerId: u.id,
    memberIds: [u.id], color: pickColor(String(name).trim()), channels: [], avatar: ""
  };
  store.servers.push(server);
  save();
  res.json(serverView(server, u.id));
});

function serverView(s, viewerId) {
  return { id: s.id, name: s.name, color: s.color, avatar: s.avatar || "", ownerId: s.ownerId, memberCount: (s.memberIds || []).length, channels: s.channels };
}

app.get("/api/servers", (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: "Не авторизован" });
  const mine = store.servers.filter((s) => s.memberIds.includes(u.id));
  res.json(mine.map((s) => serverView(s, u.id)));
});

app.post("/api/servers/:id/join", (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: "Не авторизован" });
  const s = store.servers.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: "Сервер не найден" });
  if (!s.memberIds.includes(u.id)) { s.memberIds.push(u.id); save(); }
  res.json(serverView(s, u.id));
});

// Каналы внутри сервера
app.post("/api/servers/:id/channels", (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: "Не авторизован" });
  const s = store.servers.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: "Сервер не найден" });
  if (!s.memberIds.includes(u.id)) return res.status(403).json({ error: "Нет доступа" });
  const { name } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: "Введите название канала" });
  const channel = {
    id: uid(), kind: "channel", name: String(name).trim(),
    memberIds: s.memberIds, serverId: s.id,
    color: "#8e8e93", avatar: "#", lastMsg: "", lastTs: 0, unread: {}, muted: false
  };
  store.chats.push(channel);
  store.messages[channel.id] = [];
  s.channels.push(channel.id);
  save();
  res.json(chatView(channel, u.id));
});

app.get("/api/servers/:id/channels", (req, res) => {
  const u = authUser(req);
  if (!u) return res.status(401).json({ error: "Не авторизован" });
  const s = store.servers.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: "Сервер не найден" });
  const chans = s.channels
    .map((cid) => store.chats.find((c) => c.id === cid))
    .filter(Boolean)
    .map((c) => chatView(c, u.id));
  res.json(chans);
});

// ---------- Отправка сообщений ----------
function deliverMessage(chat, fromUser, { type, text, meta }) {
  const msg = {
    id: uid(), chatId: chat.id, fromId: fromUser.id,
    fromName: fromUser.name, text: text || "", type: type || "text",
    meta: meta || {}, ts: now()
  };
  if (!store.messages[chat.id]) store.messages[chat.id] = [];
  store.messages[chat.id].push({
    ...msg, from: fromUser.name
  });
  chat.lastMsg = preview(msg);
  chat.lastTs = msg.ts;
  // начисляем непрочитанные всем участникам, кроме отправителя
  if (typeof chat.unread !== "object" || chat.unread === null) chat.unread = {};
  chat.memberIds.forEach((mid, idx) => {
    if (mid !== fromUser.id) chat.unread[idx] = (chat.unread[idx] || 0) + 1;
  });
  save();
  broadcast({ type: "message", chatId: chat.id, message: msg });
  return msg;
}

function preview(msg) {
  if (msg.type === "text") return msg.text;
  const labels = { file: "Файл", image: "Фото", video: "Видео", voice: "Голосовое", video_note: "Видеосообщение", location: "Геолокация", call: msg.meta.callType === "video" ? "Видеозвонок" : "Звонок" };
  return labels[msg.type] || "Сообщение";
}

function authFromReq(req) {
  const u = authUser(req);
  if (!u) return null;
  const chat = store.chats.find((x) => x.id === req.body.chatId);
  if (!chat || !chat.memberIds.includes(u.id)) return null;
  return { u, chat };
}

app.post("/api/messages", (req, res) => {
  const a = authFromReq(req);
  if (!a) return res.status(401).json({ error: "Не авторизован" });
  const { type, text, meta } = req.body || {};
  const msg = deliverMessage(a.chat, a.u, { type: type || "text", text, meta });
  scheduleAutoReply(a.chat, a.u);
  res.json({ ok: true, message: msg });
});

app.post("/api/messages/upload", upload.single("file"), (req, res) => {
  const a = authFromReq(req);
  if (!a) return res.status(401).json({ error: "Не авторизован" });
  const f = req.file;
  if (!f) return res.status(400).json({ error: "Файл не получен" });
  const url = "/uploads/" + f.filename;
  const type = req.body.kind || inferType(f.originalname, f.mimetype);
  const meta = {
    url, filename: f.originalname, size: f.size, mimetype: f.mimetype,
    duration: req.body.duration ? Number(req.body.duration) : undefined
  };
  const msg = deliverMessage(a.chat, a.u, { type, meta });
  scheduleAutoReply(a.chat, a.u);
  res.json({ ok: true, message: msg });
});

function inferType(name, mime) {
  if (/^image\//.test(mime)) return "image";
  if (/^video\//.test(mime)) return "video";
  if (/^audio\//.test(mime)) return "voice";
  return "file";
}

// ---------- WebSocket: сообщения + присутствие + WebRTC сигналинг ----------
const onlineUsers = new Map();   // userId -> Set<ws>
const callSessions = new Map();  // callId -> {fromId,toId,type}
const watchers = new Map();      // chatId -> Set<ws>

function broadcast(payload) {
  const str = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      if (payload.type === "message") {
        const sub = watchers.get(payload.chatId);
        if (sub && sub.has(client)) client.send(str);
      } else {
        client.send(str);
      }
    }
  }
}

function sendToUser(userId, payload) {
  const str = JSON.stringify(payload);
  const set = onlineUsers.get(userId);
  if (set) for (const ws of set) if (ws.readyState === WebSocket.OPEN) ws.send(str);
}

function scheduleAutoReply(chat, fromUser) {
  const others = chat.memberIds.filter((m) => m !== fromUser.id);
  const other = others.length && store.users[others[0]];
  if (!other) return;
  const isOnline = onlineUsers.has(other.id);
  // автоответ только если собеседник НЕ в сети (эмуляция), иначе пусть отвечает человек
  if (isOnline) return;
  const delay = 1200 + Math.random() * 2000;
  setTimeout(() => {
    const replies = ["Понял 👍", "Хорошо!", "Ок", "Принято.", "Перезвоню.", "Напишу позже."];
    const text2 = replies[Math.floor(Math.random() * replies.length)];
    deliverMessage(chat, other, { type: "text", text: text2 });
  }, delay);
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

wss.on("connection", (ws) => {
  let userId = null;
  ws.on("message", (raw) => {
    let data;
    try { data = JSON.parse(raw.toString()); } catch { return; }
    const type = data.type;

    // Авторизация через WebSocket
    if (type === "auth") {
      const token = data.token;
      const uid_ = token && store.sessions[token];
      if (uid_ && store.users[uid_]) {
        userId = uid_;
        if (!onlineUsers.has(userId)) onlineUsers.set(userId, new Set());
        onlineUsers.get(userId).add(ws);
        ws.send(JSON.stringify({ type: "authed", userId, ok: true }));
        // уведомить контакты о статусе online
        notifyPresence(userId, true);
        // доставить ожидающие вызовы
        pendingCalls.get(userId)?.forEach((c) => ws.send(JSON.stringify({ type: "incoming_call", ...c })));
      } else {
        ws.send(JSON.stringify({ type: "authed", ok: false }));
      }
      return;
    }
    if (!userId) return;

    if (type === "subscribe") {
      const chat = store.chats.find((x) => x.id === data.chatId);
      if (chat && chat.memberIds.includes(userId)) {
        if (!watchers.has(data.chatId)) watchers.set(data.chatId, new Set());
        watchers.get(data.chatId).add(ws);
        // сброс непрочитанных
        const idx = chat.memberIds.indexOf(userId);
        chat.unread[idx] = 0;
        save();
        sendToUser(userId, { type: "chat_read", chatId: data.chatId });
      }
    } else if (type === "unsubscribe") {
      const set = watchers.get(data.chatId);
      if (set) set.delete(ws);
    } else if (type === "send") {
      const chat = store.chats.find((x) => x.id === data.chatId);
      if (chat && chat.memberIds.includes(userId)) {
        deliverMessage(chat, store.users[userId], { type: "text", text: data.text });
        scheduleAutoReply(chat, store.users[userId]);
      }
    }

    // ---------- WebRTC сигналинг (звонки) ----------
    else if (type === "call_init") {
      const caller = store.users[userId];
      const toId = data.toId;
      if (!store.users[toId]) return;
      const callId = uid();
      callSessions.set(callId, { fromId: userId, toId, type: data.callType || "audio" });
      const payload = {
        type: "incoming_call", callId, fromId: userId, fromName: caller.name,
        callType: data.callType || "audio"
      };
      if (onlineUsers.has(toId)) sendToUser(toId, payload);
      else { if (!pendingCalls.has(toId)) pendingCalls.set(toId, []); pendingCalls.get(toId).push(payload); }
      ws.send(JSON.stringify({ type: "call_initiated", callId }));
    }
    else if (type === "call_accept") {
      const s = callSessions.get(data.callId);
      if (!s) return;
      s.toConnected = true;
      sendToUser(s.fromId, { type: "call_accepted", callId: data.callId });
      sendToUser(s.toId, { type: "call_connected", callId: data.callId });
    }
    else if (type === "call_reject") {
      const s = callSessions.get(data.callId);
      if (!s) return;
      callSessions.delete(data.callId);
      sendToUser(s.fromId, { type: "call_rejected", callId: data.callId });
    }
    else if (type === "call_cancel") {
      const s = callSessions.get(data.callId);
      if (!s) return;
      callSessions.delete(data.callId);
      sendToUser(s.toId, { type: "call_cancelled", callId: data.callId });
    }
    else if (type === "call_end") {
      const s = callSessions.get(data.callId);
      if (!s) return;
      callSessions.delete(data.callId);
      sendToUser(data.toId, { type: "call_ended", callId: data.callId, duration: data.duration || 0 });
    }
    else if (type === "rtc") {
      // relay: data.toId, data.callId, data.sdp / candidate
      if (data.toId) sendToUser(data.toId, { type: "rtc", fromId: userId, callId: data.callId, sdp: data.sdp, candidate: data.candidate });
    }
  });

  ws.on("close", () => {
    if (userId) {
      const set = onlineUsers.get(userId);
      if (set) { set.delete(ws); if (set.size === 0) onlineUsers.delete(userId); }
      notifyPresence(userId, false);
    }
    for (const [chatId, set] of watchers.entries()) set.delete(ws);
  });
});

function notifyPresence(userId, online) {
  const b = broadcast({ type: "presence", userId, online });
}

const pendingCalls = new Map();

// ---------- Запуск ----------
server.listen(PORT, () => {
  console.log(`MultiMsg запущен: http://localhost:${PORT}`);
});