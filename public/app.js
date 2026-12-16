(function () {
  "use strict";

  // ---------- Переводы ----------
  const I18N = {
    ru: {
      search: "Поиск", all: "Все", unread: "Непрочитанные", users: "Пользователи",
      emptyTitle: "Выберите чат", emptyText: "Начните общение, открыв диалог слева",
      placeholder: "Сообщение", attach: "Вложения", emoji: "Смайлы", mic: "Голосовое",
      login: "Войти", register: "Регистрация", name: "Ваше имя", email: "Email", password: "Пароль",
      enter: "Войти", signUp: "Зарегистрироваться", logout: "Выйти",
      callAudio: "Аудиозвонок", callVideo: "Видеозвонок", online: "в сети", recently: "был(а) недавно",
      calling: "Вызов...", ringing: "Звонит...", connecting: "Подключение...", inCall: "Разговор",
      endCall: "Завершить", mute: "Микрофон", camera: "Камера", accept: "Ответить", decline: "Отклонить",
      noResults: "Ничего не найдено", message: "Сообщение", record: "Запись...", cancel: "Отмена",
      attachImage: "Фото", attachVideo: "Видео", attachFile: "Файл", attachLocation: "Гео", attachVideoNote: "Видеокружок",
      locationShared: "Отправлено местоположение", geoSendFail: "Геолокация недоступна",
      startNewChat: "Новый чат", you: "Вы"
    },
    en: {
      search: "Search", all: "All", unread: "Unread", users: "Users",
      emptyTitle: "Select a chat", emptyText: "Start a conversation by opening a chat on the left",
      placeholder: "Message", attach: "Attach", emoji: "Emoji", mic: "Voice",
      login: "Login", register: "Register", name: "Your name", email: "Email", password: "Password",
      enter: "Log in", signUp: "Sign up", logout: "Log out",
      callAudio: "Audio call", callVideo: "Video call", online: "online", recently: "last seen recently",
      calling: "Calling...", ringing: "Ringing...", connecting: "Connecting...", inCall: "In call",
      endCall: "End", mute: "Mute", camera: "Camera", accept: "Accept", decline: "Decline",
      noResults: "Nothing found", message: "Message", record: "Recording...", cancel: "Cancel",
      attachImage: "Photo", attachVideo: "Video", attachFile: "File", attachLocation: "Location", attachVideoNote: "Video note",
      locationShared: "Location shared", geoSendFail: "Location unavailable",
      startNewChat: "New chat", you: "You"
    }
  };
  let T = I18N.ru;

  // ---------- Состояние ----------
  let token = localStorage.getItem("mt_token") || "";
  let myUser = null;
  let state = {
    chats: [], users: [], servers: [], messages: {}, activeChat: null, tab: "all", search: "", activeServer: null
  };
  let onlineMap = {};  // userId -> bool

  const $ = (s) => document.querySelector(s);
  let ws = null, subscribedChat = null;

  // ---------- DOM ----------
  const authScreen = $("#authScreen"), appEl = $("#app");
  const chatListEl = $("#chatList"), messagesEl = $("#messages");
  const emptyState = $("#emptyState"), chatWindow = $("#chatWindow");
  const searchInput = $("#searchInput"), msgInput = $("#msgInput");
  const sendBtn = $("#sendBtn"), themeBtn = $("#themeBtn");
  const micBtn = $("#micBtn"), emojiBtn = $("#emojiBtn"), attachBtn = $("#attachBtn");
  const callAudioBtn = $("#callAudioBtn"), callVideoBtn = $("#callVideoBtn");
  const fileInput = $("#fileInput");
  const toast = $("#toast");
  const emojiPanel = $("#emojiPanel"), attachPanel = $("#attachPanel");

  // ---------- Calls ----------
  let pc = null, localStream = null, remoteStream = null;
  let currentCall = null; // {callId, withId, withName, type}
  let callTimerInt = null, callStart = 0;

  // ---------- Утилиты ----------
  function esc(s) { const d = document.createElement("div"); d.textContent = s == null ? "" : String(s); return d.innerHTML; }
  function fmtTime(ts) { return new Date(ts).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }); }
  function fmtListTime(ts) { if (!ts) return ""; const d = new Date(ts), n = new Date(); return d.toDateString() === n.toDateString() ? d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" }); }
  function initials(name) { const p = String(name||"?").trim().split(/\s+/); return p.length>=2 ? (p[0][0]+p[1][0]).toUpperCase() : p[0].slice(0,2).toUpperCase(); }
  function avatarHtml(name, color, av) { return `<div class="avatar" style="background:${color||'#3390ec'}">${esc(av || initials(name))}</div>`; }
  function showToast(m){ toast.textContent=m; toast.classList.add("show"); clearTimeout(window.__t); window.__t=setTimeout(()=>toast.classList.remove("show"),2200); }

  // ---------- Тема ----------
  let theme = localStorage.getItem("mt_theme") || "dark";
  function applyTheme(){ document.documentElement.setAttribute("data-theme", theme); themeBtn.textContent = theme==="dark"?"🌙":"☀️"; }
  themeBtn.addEventListener("click", ()=>{ theme = theme==="dark"?"light":"dark"; localStorage.setItem("mt_theme",theme); applyTheme(); });

  // ---------- Авторизация ----------
  const authTabs = document.querySelectorAll(".auth-tab");
  let authMode = "login";
  authTabs.forEach((tb)=>tb.addEventListener("click", ()=>{
    authMode = tb.dataset.mode;
    authTabs.forEach((x)=>x.classList.remove("active")); tb.classList.add("active");
    $("#regName").parentElement.style.display = authMode==="register"?"block":"none";
    $("#authSubmit").textContent = authMode==="register"? T.signUp : T.enter;
    document.querySelector(".auth-title").textContent = authMode==="register"?"Регистрация":"Вход";
  }));
  $("#authSubmit").addEventListener("click", submitAuth);
  $("#authPassword").addEventListener("keydown", (e)=>{ if(e.key==="Enter") submitAuth(); });
  $("#logoutBtn").addEventListener("click", ()=>{ localStorage.removeItem("mt_token"); location.reload(); });

  async function submitAuth() {
    const email = $("#authEmail").value.trim();
    const password = $("#authPassword").value;
    const name = $("#regName").value.trim();
    $("#authError").textContent = "";
    const body = authMode==="register" ? {name, email, password} : {email, password};
    try {
      const r = await fetch(authMode==="register"?"/api/register":"/api/login", {method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(body)});
      const d = await r.json();
      if (!r.ok) { $("#authError").textContent = d.error || "Ошибка"; return; }
      token = d.token; localStorage.setItem("mt_token", token);
      myUser = d.user; enterApp();
    } catch(e) { $("#authError").textContent = "Сеть недоступна"; }
  }

  // ---------- Вход в приложение ----------
  async function enterApp() {
    $("#meName").textContent = myUser.name;
    $("#meAvatar").outerHTML = avatarHtml(myUser.name, myUser.color).replace("avatar","avatar me-avatar");
    authScreen.style.display = "none"; appEl.style.display = "flex";
    applyTheme();
    await Promise.all([loadChats(), loadUsers(), loadServers()]);
    connectWS();
  }

  async function loadChats() {
    try { const r = await fetch("/api/chats", {headers: authH()}); state.chats = await r.json(); renderChatList(); } catch(e){}
  }
  async function loadUsers() {
    try { const r = await fetch("/api/users", {headers: authH()}); state.users = await r.json(); } catch(e){}
  }
  async function loadServers() {
    try { const r = await fetch("/api/servers", {headers: authH()}); state.servers = await r.json(); renderServerRail(); } catch(e){}
  }
  function authH() { return { Authorization: "Bearer " + token }; }

  // ---------- Список чатов ----------
  function filteredChats(tab, q) {
    let l = state.chats;
    if (tab === "unread") l = l.filter(c=>c.unread>0);
    return l.sort((a,b)=>(b.lastTs||0)-(a.lastTs||0));
  }
  function chatListItem(c) {
    const active = state.activeChat===c.id ? " active":"";
    const unread = c.unread>0 ? `<span class="unread-badge">${c.unread}</span>`:"";
    const online = c.online ? `<span style="color:#43a047;font-size:11px;display:block">●</span>`:"";
    return `<div class="chat-item${active}" data-id="${c.id}">
      ${avatarHtml(c.name, c.color, c.avatar)}
      <div class="chat-item-info">
        <div class="chat-item-top"><span class="chat-item-name">${esc(c.name)}</span><span class="chat-item-time">${fmtListTime(c.lastTs)}</span></div>
        <div class="chat-item-bottom"><span class="chat-item-preview">${esc(c.lastMsg||"")}</span>${online}${unread}</div>
      </div></div>`;
  }
  function renderChatList() {
    const tab = state.tab;
    if (tab === "users") {
      const q = state.search.toLowerCase();
      const list = state.users.filter(u=>!q || u.name.toLowerCase().includes(q)) || state.users;
      if (!list.length) { chatListEl.innerHTML = `<div style="padding:20px;color:var(--text-secondary)">${T.noResults}</div>`; return; }
      chatListEl.innerHTML = list.map(u=>`
        <div class="chat-item" data-user="${u.id}">
          ${avatarHtml(u.name, u.color)}
          <div class="chat-item-info"><div class="chat-item-top"><span class="chat-item-name">${esc(u.name)}</span></div>
          <div class="chat-item-bottom"><span class="chat-item-preview">${onlineMap[u.id] ? "<span style='color:#43a047'>● "+T.online+"</span>" : T.recently}</span></div></div>
        </div>`).join("");
      return;
    }
    const list = filteredChats(tab, state.search);
    if (!list.length) { chatListEl.innerHTML = `<div style="padding:20px;color:var(--text-secondary)">${T.noResults}</div>`; return; }
    chatListEl.innerHTML = list.map(chatListItem).join("");
  }

  chatListEl.addEventListener("click", (e)=>{
    const item = e.target.closest(".chat-item"); if(!item) return;
    if (item.dataset.user) { openDirect(item.dataset.user); return; }
    selectChat(item.dataset.id);
  });
  searchInput.addEventListener("input", ()=> { state.search = searchInput.value.trim(); renderChatList(); });

  // ===== СЕРВЕРЫ / КАНАЛЫ / ГРУППЫ =====
  function serverById(id){ return state.servers.find(s=>s.id===id); }
  function renderServerRail(){
    const list = $("#serverRailList");
    list.innerHTML = state.servers.map(s=>`
      <button class="server-rail-item${state.activeServer===s.id?' active':''}" data-server="${s.id}" title="${esc(s.name)}">
        <span class="sr-av" style="background:${s.color||'#43a047'}">${esc((s.avatar||s.name[0]||"?")[0].toUpperCase())}</span>
      </button>`).join("");
  }
  $("#serverRail").addEventListener("click", (e)=>{
    const home = e.target.closest('[data-id="__home"]');
    if (home) { state.activeServer = null; state.tab="all"; renderChatList(); renderServerRail(); return; }
    const item = e.target.closest('[data-server]');
    if (item) selectServer(item.dataset.server);
    if (e.target.closest('#addServerBtn')) openCreateModal("server");
  });

  async function selectServer(serverId) {
    state.activeServer = serverId;
    state.tab = "channels";
    renderServerRail();
    await loadServerChannels(serverId);
  }

  async function loadServerChannels(serverId) {
    const s = serverById(serverId); if(!s) return;
    try {
      const r = await fetch(`/api/servers/${serverId}/channels`, {headers:authH()});
      if(r.ok){
        const chans = await r.json();
        const asSet = new Map(state.chats.map(c=>[c.id,c]));
        chans.forEach(ch=>asSet.set(ch.id,ch));
        state.chats = Array.from(asSet.values());
      }
    } catch(e){}
    renderChatList();
  }

  // Фильтр по состоянию вкладок + серверу
  const originalRenderChatList = renderChatList;
  function filteredChatsView(){
    // в режиме сервера показываем его каналы
    if (state.activeServer) {
      const s = serverById(state.activeServer);
      if (!s) return state.chats.filter(c=>c.kind!=="channel").sort((a,b)=>(b.lastTs||0)-(a.lastTs||0));
      const chanIds = new Set(s.channels||[]);
      return state.chats.filter(c=>chanIds.has(c.id)).sort((a,b)=>(b.lastTs||0)-(a.lastTs||0));
    }
    return null;
  }
  renderChatList = function(){
    const tab = state.tab;
    if (state.activeServer) {
      const chans = filteredChatsView();
      if(!chans.length){ chatListEl.innerHTML = `<div style="padding:20px;color:var(--text-secondary)">Нет каналов. Создайте канал.</div>`; return; }
      chatListEl.innerHTML = chans.map(c=>{
        const active = state.activeChat===c.id?" active":"";
        const unread = c.unread>0?`<span class="unread-badge">${c.unread}</span>`:"";
        return `<div class="chat-item channel${active}" data-id="${c.id}">
          <div class="avatar" style="background:#8e8e93">#</div>
          <div class="chat-item-info"><div class="chat-item-top"><span class="chat-item-name">${esc(c.name)}</span><span class="chat-item-time">${fmtListTime(c.lastTs)}</span></div>
          <div class="chat-item-bottom"><span class="chat-item-preview">${esc(c.lastMsg||"")}</span>${unread}</div></div></div>`;
      }).join("");
      return;
    }
    if (tab === "users") {
      const q = state.search.toLowerCase();
      const list = state.users.filter(u=>!q || u.name.toLowerCase().includes(q)) || state.users;
      if (!list.length) { chatListEl.innerHTML = `<div style="padding:20px;color:var(--text-secondary)">${T.noResults}</div>`; return; }
      chatListEl.innerHTML = list.map(u=>`
        <div class="chat-item" data-user="${u.id}">
          ${avatarHtml(u.name, u.color)}
          <div class="chat-item-info"><div class="chat-item-top"><span class="chat-item-name">${esc(u.name)}</span></div>
          <div class="chat-item-bottom"><span class="chat-item-preview">${onlineMap[u.id] ? "<span style='color:#43a047'>● "+T.online+"</span>" : T.recently}</span></div></div>
        </div>`).join("");
      return;
    }
    let list = state.chats.filter(c=>c.kind!=="channel" || state.activeServer);
    if (tab==="unread") list = list.filter(c=>c.unread>0);
    list = list.filter(c=> !(c.kind==="channel"));
    list = list.sort((a,b)=>(b.lastTs||0)-(a.lastTs||0));
    if (!list.length) { chatListEl.innerHTML = `<div style="padding:20px;color:var(--text-secondary)">${T.noResults}</div>`; return; }
    const isGroup = c=>c.kind==="group";
    chatListEl.innerHTML = list.map(c=>{
      const active = state.activeChat===c.id?" active":"";
      const unread = c.unread>0?`<span class="unread-badge">${c.unread}</span>`:"";
      const online = c.online?`<span style="color:#43a047;font-size:11px;display:block">●</span>`:"";
      const cls = isGroup(c)?" group":"";
      return `<div class="chat-item${cls}${active}" data-id="${c.id}">
        ${avatarHtml(c.name,c.color,c.avatar)}
        <div class="chat-item-info"><div class="chat-item-top"><span class="chat-item-name">${esc(c.name)}</span><span class="chat-item-time">${fmtListTime(c.lastTs)}</span></div>
        <div class="chat-item-bottom"><span class="chat-item-preview">${esc(c.lastMsg||"")}</span>${online}${unread}</div></div></div>`;
    }).join("");
  }; // конец renderChatList

  // Вкладка «＋ Создать»
  document.getElementById("createTabBtn").addEventListener("click", (e)=>{
    e.stopPropagation();
    openCreateModal("group");
  });

  // ===== Модал создания =====
  let createMode = "group";
  const modal = document.getElementById("createModal");
  function openCreateModal(mode){
    createMode = mode || "group";
    // в сервере по умолчанию режим «канал»
    $("#createModalTitle").textContent = createMode==="server"?"Создать сервер": createMode==="group"?"Создать группу":"Создать канал";
    $("#createNameLabel").textContent = createMode==="server"?"Название сервера": createMode==="group"?"Название группы":"Название канала";
    // типы
    document.querySelectorAll(".modal-type-btn").forEach(b=>{
      const m = b.dataset.type;
      b.classList.toggle("active", m===createMode);
    });
    $("#channelNameField").style.display = createMode==="channel"?"block":"none";
    $("#channelServerField").style.display = createMode==="channel"?"block":"none";
    $("#channelName").style.display = createMode==="channel"?"block":"none";
    if (createMode==="channel") {
      // заполнить селектор серверов
      const sel = $("#channelServerSelect");
      sel.innerHTML = state.servers.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join("");
    }
    modal.style.display="flex";
    setTimeout(()=>$("#createName").focus(),50);
  }
  document.querySelectorAll(".modal-type-btn").forEach(b=>b.addEventListener("click",()=>{
    createMode = b.dataset.type;
    openCreateModal(createMode);
  }));
  document.getElementById("createCancel").addEventListener("click", ()=>{ modal.style.display="none"; });
  $("#createSubmit").addEventListener("click", doCreate);
  $("#createName").addEventListener("keydown", (e)=>{ if(e.key==="Enter") doCreate(); });

  async function doCreate(){
    const name = $("#createName").value.trim();
    if(!name){ showToast("Введите название"); return; }
    if(createMode==="group"){
      try{
        const r = await fetch("/api/groups",{method:"POST",headers:{...authH(),"Content-Type":"application/json"},body:JSON.stringify({name})});
        const d = await r.json();
        if(r.ok){ state.chats.push(d); state.tab="all"; state.activeServer=null; renderServerRail(); renderChatList(); selectChat(d.id); }
        else showToast(d.error||"Ошибка");
      }catch(e){}
    } else if(createMode==="server"){
      try{
        const r = await fetch("/api/servers",{method:"POST",headers:{...authH(),"Content-Type":"application/json"},body:JSON.stringify({name})});
        const d = await r.json();
        if(r.ok){ state.servers.push(d); renderServerRail(); selectServer(d.id); }
        else showToast(d.error||"Ошибка");
      }catch(e){}
    } else if(createMode==="channel"){
      const serverId = $("#channelServerSelect").value;
      try{
        const r = await fetch(`/api/servers/${serverId}/channels`,{method:"POST",headers:{...authH(),"Content-Type":"application/json"},body:JSON.stringify({name})});
        const d = await r.json();
        if(r.ok){ if(!state.chats.find(c=>c.id===d.id)) state.chats.push(d); state.activeServer=serverId; await loadServerChannels(serverId); selectChat(d.id); }
        else showToast(d.error||"Ошибка");
      }catch(e){}
    }
    modal.style.display="none";
    $("#createName").value="";
  }
  // «＋» в рейле
  document.getElementById("addServerBtn").addEventListener("click", ()=>openCreateModal("server"));

  // ===== КОНЕЦ серверов =====
  document.querySelectorAll(".tab").forEach((tb)=>tb.addEventListener("click", ()=>{
    if (tb.dataset.tab === "create") return; // обрабатывается отдельно
    document.querySelectorAll(".tab").forEach(x=>x.classList.remove("active")); tb.classList.add("active");
    state.tab = tb.dataset.tab; renderChatList();
  }));

  async function openDirect(userId) {
    try {
      const r = await fetch("/api/chats/direct", {method:"POST", headers:{...authH(),"Content-Type":"application/json"}, body:JSON.stringify({userId})});
      const d = await r.json();
      if (r.ok) { if(!state.chats.find(c=>c.id===d.id)) state.chats.push(d); state.tab="all"; resetSearch(); renderChatList(); selectChat(d.id); }
    } catch(e){}
  }
  function resetSearch(){ state.search=""; searchInput.value=""; }

  function chatById(id){ return state.chats.find(c=>c.id===id); }

  // ---------- Окно чата ----------
  function selectChat(chatId) {
    state.activeChat = chatId;
    const c = chatById(chatId); if(!c) return;
    if (c.unread>0){ c.unread=0; renderChatList(); }
    emptyState.style.display="none"; chatWindow.style.display="flex";
    $("#chatAvatar").outerHTML = avatarHtml(c.name,c.color,c.avatar).replace('class="avatar"','class="avatar" id="chatAvatar"');
    $("#chatTitle").textContent = c.name;
    $("#chatStatus").textContent = c.online ? "● "+T.online : T.recently;
    // показывать кнопки звонков только для прямых чатов (не группа/избранное)
    const isDirect = c.kind === "direct";
    callAudioBtn.style.display = isDirect ? "" : "none";
    callVideoBtn.style.display = isDirect ? "" : "none";
    subscribe(chatId); loadMessagesLocal(chatId);
  }

  function loadMessagesLocal(chatId) {
    fetch("/api/chats/"+chatId+"/messages", {headers:authH()}).then(r=>r.json()).then(msgs=>{
      state.messages[chatId] = msgs;
      if (state.activeChat===chatId) renderMessages();
    }).catch(()=>{});
  }

  function renderMessage(m, chat) {
    const cls = m.fromId === myUser.id ? "out" : "in";
    const time = `<span class="msg-time">${fmtTime(m.ts)}</span>`;
    let body = esc(m.text||"");
    if (m.type==="image" && m.meta && m.meta.url) body = `<img class="msg-media" src="${esc(m.meta.url)}">`;
    else if (m.type==="video" && m.meta && m.meta.url) body = `<video class="msg-media" controls src="${esc(m.meta.url)}"></video>`;
    else if (m.type==="video_note" && m.meta && m.meta.url) body = `<video class="msg-media" controls style="border-radius:12px" src="${esc(m.meta.url)}"></video>`;
    else if (m.type==="file" && m.meta && m.meta.url) body = `<a href="${esc(m.meta.url)}" target="_blank" class="msg-file"><span class="f-ico">📄</span><span class="f-name">${esc(m.meta.filename||"Файл")}</span></a>`;
    else if (m.type==="voice" && m.meta && m.meta.url) body = `<div class="voice-box"><audio controls src="${esc(m.meta.url)}"></audio></div>`;
    else if (m.type==="location" && m.meta) body = `<a class="msg-loc" target="_blank" href="https://www.openstreetmap.org/?mlat=${m.meta.lat}&mlon=${m.meta.lng}#map=15/${m.meta.lat}/${m.meta.lng}">📍 ${T.locationShared} (${m.meta.lat.toFixed?m.meta.lat.toFixed(5):m.meta.lat}, ${m.meta.lng.toFixed?m.meta.lng.toFixed(5):m.meta.lng})</a>`;
    else if (m.type==="call") body = `<span class="call-msg ${cls==='out'?'out-call':''}">${m.meta.callType==="video"?"📹":"📞"} ${m.meta.direction==="in"?"↩":"↪"} ${fmtDur(m.meta.duration)}</span>`;
    const author = (!m.me && m.fromId!==myUser.id && chat && chat.kind==="group") ? `<span style="font-size:12px;font-weight:600;color:#2f7fd6;display:block">${esc(m.fromName||"")}</span>` : "";
    return `<div class="msg ${cls}">${author}${body}${time}</div>`;
  }
  function fmtDur(s){ s=s||0; if(!s) return "· · ·"; const m=Math.floor(s/60), sec=s%60; return m+":"+String(sec).padStart(2,"0"); }

  function renderMessages() {
    if(!state.activeChat) return;
    const chat = chatById(state.activeChat);
    const msgs = state.messages[state.activeChat] || [];
    if(!msgs.length){ messagesEl.innerHTML=`<div style="margin:auto;color:var(--text-secondary)">${T.emptyTitle}</div>`; return; }
    messagesEl.innerHTML = msgs.map(m=>renderMessageRemote(m, chat)).join("");
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }
  // рендер от сохранённого сервера (fromName etc)
  function renderMessageRemote(m, chat) {
    const cls = m.fromId === myUser.id ? "out" : "in";
    const time = `<span class="msg-time">${fmtTime(m.ts)}</span>`;
    let body = esc(m.text||"");
    const meta = m.meta || {};
    if (m.type==="image" && meta.url) body = `<img class="msg-media" src="${esc(meta.url)}">`;
    else if (m.type==="video" && meta.url) body = `<video class="msg-media" controls src="${esc(meta.url)}"></video>`;
    else if (m.type==="video_note" && meta.url) body = `<video class="msg-media" controls style="border-radius:12px" src="${esc(meta.url)}"></video>`;
    else if (m.type==="file" && meta.url) body = `<a href="${esc(meta.url)}" target="_blank" class="msg-file"><span class="f-ico">📄</span><span class="f-name">${esc(meta.filename||"Файл")}</span></a>`;
    else if (m.type==="voice" && meta.url) body = `<div class="voice-box"><audio controls src="${esc(meta.url)}"></audio></div>`;
    else if (m.type==="location" && meta.lat!=null) body = `<a class="msg-loc" target="_blank" href="https://www.openstreetmap.org/?mlat=${meta.lat}&mlon=${meta.lng}#map=15/${meta.lat}/${meta.lng}">📍 ${T.locationShared}</a>`;
    else if (m.type==="call") body = `<span class="call-msg">${meta.callType==="video"?"📹":"📞"} ${fmtDur(meta.duration)}</span>`;
    const author = (cls==='in' && chat && chat.kind==="group") ? `<span style="font-size:12px;font-weight:600;color:#2f7fd6;display:block">${esc(m.fromName||"")}</span>` : "";
    return `<div class="msg ${cls}">${author}${body}${time}</div>`;
  }

  // ---------- Отправка ----------
  function sendText() {
    const text = msgInput.value.trim(); if(!text) return;
    const chatId = state.activeChat; if(!chatId) return;
    if (ws && ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({type:"send", chatId, text}));
    else fetch("/api/messages",{method:"POST",headers:{...authH(),"Content-Type":"application/json"},body:JSON.stringify({chatId,text})}).catch(()=>{});
    msgInput.value="";
  }
  function sendLocation() {
    if(!navigator.geolocation){ showToast(T.geoSendFail); return; }
    navigator.geolocation.getCurrentPosition(async (pos)=>{
      const meta = {lat: pos.coords.latitude, lng: pos.coords.longitude};
      sendPayload("location", meta);
    }, ()=>{ showToast(T.geoSendFail); }, {timeout:8000});
  }
  function sendPayload(type, meta) {
    const chatId = state.activeChat; if(!chatId) return;
    fetch("/api/messages",{method:"POST",headers:{...authH(),"Content-Type":"application/json"},body:JSON.stringify({chatId,type,meta})}).catch(()=>{});
  }
  function sendFile(kind, file) {
    const chatId = state.activeChat; if(!chatId) return;
    const fd = new FormData(); fd.append("file", file); fd.append("kind", kind);
    fetch("/api/messages/upload",{method:"POST",headers:authH(),body:fd}).catch(err=>showToast("Ошибка загрузки"));
  }

  sendBtn.addEventListener("click", sendText);
  msgInput.addEventListener("keydown", (e)=>{ if(e.key==="Enter") sendText(); });

  // ---------- Вложения ----------
  attachBtn.addEventListener("click", ()=>{ attachPanel.style.display = attachPanel.style.display==="none"?"flex":"none"; emojiPanel.style.display="none"; });
  attachPanel.querySelectorAll(".attach-item").forEach((it)=>it.addEventListener("click", ()=>{
    const kind = it.dataset.id;
    if (kind==="location") { sendLocation(); return; }
    if (kind==="video_note") { startVideoNote(); return; }
    fileInput.dataset.kind = kind;
    fileInput.accept = kind==="image" ? "image/*" : kind==="video" ? "video/*" : "*/*";
    fileInput.click();
    attachPanel.style.display="none";
  }));
  fileInput.addEventListener("change", ()=>{
    if(fileInput.files[0]) sendFile(fileInput.dataset.kind||"file", fileInput.files[0]);
    fileInput.value="";
  });

  // ---------- Эмодзи ----------
  const EMOJIS = ["😀","😁","😂","🤣","😊","😇","🙂","😉","😍","🥰","😘","😋","😜","🤪","🤔","🤨","😐","😴","🤯","😱","😭","😤","😡","🥳","🤗","🤭","🫡","😎","🤓","👻","💀","👋","🤝","👍","👎","👏","🙏","💪","✌️","🤞","❤️","🧡","💛","💚","💙","💜","🖤","💯","🔥","✨","🎉","🎂","🎁","⚽","🎮","🚀","🌍","🍕","☕","🌹","⭐","💩","🐶","🐱","🦄","🙈","🎯","⌚","📌","❓","❗"];
  function buildEmojiPanel(){
    emojiPanel.innerHTML = EMOJIS.map(e=>`<button class="emoji-item">${e}</button>`).join("");
    emojiPanel.querySelectorAll(".emoji-item").forEach(b=>b.addEventListener("click",()=>{
      msgInput.value += b.textContent; msgInput.focus();
    }));
  }
  emojiBtn.addEventListener("click", ()=>{ emojiPanel.style.display = emojiPanel.style.display==="none"?"flex":"none"; attachPanel.style.display="none"; });
  buildEmojiPanel();

  // ---------- Голосовое сообщение ----------
  let mediaRecorder = null, recordedChunks = [], recordingActive=false, recorderTimer=null;
  micBtn.addEventListener("click", async ()=>{
    if (recordingActive) { stopRecordingAndSend(); return; }
    startVoiceRecord();
  });
  async function startVoiceRecord() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio:true});
      mediaRecorder = new MediaRecorder(stream);
      recordedChunks = []; recordingActive = true;
      micBtn.textContent = "⏹"; micBtn.classList.add("off"); micBtn.title = T.record;
      showToast(T.record);
      mediaRecorder.ondataavailable = (e)=>{ if(e.data.size>0) recordedChunks.push(e.data); };
      mediaRecorder.onstop = ()=>{
        stream.getTracks().forEach(t=>t.stop());
        const blob = new Blob(recordedChunks, {type: mediaRecorder.mimeType || "audio/webm"});
        if (blob.size>0) { const f = new File([blob], "voice.webm", {type:"audio/webm"}); sendFile("voice", f); }
        resetMic();
      };
      mediaRecorder.start();
    } catch(e){ showToast("Нет доступа к микрофону"); }
  }
  function stopRecordingAndSend(){ if(mediaRecorder && mediaRecorder.state!=="inactive") mediaRecorder.stop(); else resetMic(); }
  function resetMic(){ recordingActive=false; micBtn.textContent="🎤"; micBtn.classList.remove("off"); micBtn.title=T.mic; }

  // ---------- Видеокружок ----------
  async function startVideoNote() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({video:true, audio:false});
      const rec = new MediaRecorder(stream);
      const chunks=[];
      rec.ondataavailable=(e)=>{ if(e.data.size>0) chunks.push(e.data); };
      rec.onstop=()=>{ stream.getTracks().forEach(t=>t.stop()); const blob=new Blob(chunks,{type:rec.mimeType||"video/webm"}); if(blob.size>0) sendFile("video_note", new File([blob],"note.webm",{type:"video/webm"})); };
      rec.start();
      showToast("⭕ ...");
      setTimeout(()=>{ if(rec.state!=="inactive") rec.stop(); }, 5000); // 5 сек как в Telegram
    } catch(e){ showToast("Нет доступа к камере"); }
  }

  // ---------- WebSocket ----------
  function connectWS() {
    const proto = location.protocol==="https:"?"wss":"ws";
    ws = new WebSocket(`${proto}://${location.host}`);
    ws.onopen = ()=>{
      ws.send(JSON.stringify({type:"auth", token}));
    };
    ws.onmessage = (ev)=>{
      let d; try{ d=JSON.parse(ev.data);}catch{return;}
      handleWS(d);
    };
    ws.onclose = ()=>{ setTimeout(connectWS, 2500); };
  }
  function handleWS(d) {
    switch (d.type) {
      case "authed": if(d.ok){ if(state.activeChat) subscribe(state.activeChat); } break;
      case "message": onMessage(d); break;
      case "presence": onlineMap[d.userId]=d.online; updatePresenceUI(); break;
      case "chat_read": break;
      case "incoming_call": showIncoming(d); break;
      case "call_initiated": showToast("Звонок..."); break;
      case "call_accepted": onCallAccepted(d); break;
      case "call_connected": setCallConnected(d); break;
      case "call_rejected": { if(currentCall && currentCall.callId===d.callId){ endCallUI(true); showToast("Собеседник отклонил"); } break; }
      case "call_cancelled": { hideIncoming(); if(currentCall&&currentCall.callId===d.callId){ endCallUI(true); showToast("Вызов отменён"); } break; }
      case "call_ended": { if(currentCall&&currentCall.callId===d.callId) endCallUI(true); hideIncoming(); break; }
      case "rtc": onRTC(d); break;
    }
  }
  function onMessage(d) {
    const chatId = d.chatId;
    if(!state.messages[chatId]) state.messages[chatId]=[];
    state.messages[chatId].push(d.message);
    const c = chatById(chatId);
    if(c){ c.lastMsg = serverPreview(d.message); c.lastTs = d.message.ts; if(state.activeChat!==chatId) c.unread=(c.unread||0)+1; }
    renderChatList();
    if(state.activeChat===chatId) renderMessages();
  }
  function serverPreview(m){ return m.type==="text"?m.text:(["file","image","video","voice","video_note"].includes(m.type)?{file:"Файл",image:"Фото",video:"Видео",voice:"Голосовое",video_note:"Видеосообщение"}[m.type]:m.type==="location"?"Геолокация":m.type==="call"?"Звонок":"Сообщение"); }
  function updatePresenceUI(){ renderChatList(); if(state.activeChat){ const c=chatById(state.activeChat); if(c) $("#chatStatus").textContent = onlineMap[c.online?"":""] ? "● "+T.online : T.recently; } }
  function subscribe(chatId){ if(ws&&ws.readyState===WebSocket.OPEN){ if(subscribedChat&&subscribedChat!==chatId) ws.send(JSON.stringify({type:"unsubscribe",chatId:subscribedChat})); ws.send(JSON.stringify({type:"subscribe",chatId})); } subscribedChat=chatId; }

  // ================= ЗВОНКИ =================
  callAudioBtn.addEventListener("click", ()=>startCall("audio"));
  callVideoBtn.addEventListener("click", ()=>startCall("video"));

  async function startCall(type) {
    const chat = chatById(state.activeChat); if(!chat || chat.kind!=="direct") return;
    const otherId = chatMemberOther(chat);
    if(!otherId){ showToast("Нет собеседника"); return; }
    if(!onlineMap[otherId]) { showToast(T.recently); /* разрешим позвонить всё равно */ }
    try {
      localStream = await navigator.mediaDevices.getUserMedia({audio:true, video: type==="video"});
    } catch(e){ showToast("Нет доступа к камере/микрофону"); return; }
    showCallOverlay(type, chat.name, otherId, "outgoing");
    ws.send(JSON.stringify({type:"call_init", toId:otherId, callType:type}));
    createPeerConnection();
  }

  function chatMemberOther(chat){ return (chat.memberIds||[]).find(id=>id!==(myUser&&myUser.id)); }

  function showIncoming(d) {
    currentCall = {callId:d.callId, withId:d.fromId, withName:d.fromName, type:d.callType, direction:"in"};
    // показать оверлей с кнопками ответ/отклонить придумаем просто: покажем через confirm-подобный UI
    incomingCall = {callId:d.callId, fromId:d.fromId, fromName:d.fromName, type:d.callType};
    renderIncoming();
  }
  let incomingCall = null;
  function renderIncoming(){
    if(!incomingCall) return;
    const ok = confirm(`${incomingCall.callType==="video"?"📹":"📞"} ${incomingCall.fromName} ${T.ringing}?\n${T.accept} / ${T.decline}`);
    if(ok){ acceptIncoming(); } else { rejectIncoming(); }
  }
  function hideIncoming(){ incomingCall=null; }
  function acceptIncoming(){
    const ic = incomingCall; incomingCall=null;
    startIncomingCall(ic);
    ws.send(JSON.stringify({type:"call_accept", callId: ic.callId}));
  }
  function rejectIncoming(){ if(incomingCall) ws.send(JSON.stringify({type:"call_reject", callId: incomingCall.callId})); incomingCall=null; }

  async function startIncomingCall(ic) {
    const type = ic.type;
    try { localStream = await navigator.mediaDevices.getUserMedia({audio:true, video:type==="video"}); }
    catch(e){ showToast("Ошибка доступа"); return; }
    currentCall = {callId:ic.callId, withId:ic.fromId, withName:ic.fromName, type, direction:"in"};
    showCallOverlay(type, ic.fromName, ic.fromId, "incoming");
    createPeerConnection();
  }

  function showCallOverlay(type, name, withId, dir) {
    $("#callOverlay").style.display="flex";
    $("#callName").textContent = name;
    $("#callStatus").textContent = dir==="outgoing" ? T.calling : T.connecting;
    $("#callTimer").textContent="";
    $("#callAvatarBig").textContent = initials(name);
    $("#callAvatarBig").style.background = pickColorFor(name);
    const videoOn = type==="video";
    $("#callVideoBox").style.display = videoOn ? "block":"none";
    $("#callAvatarBig").style.display = videoOn ? "none":"flex";
    $("#localVideo").style.display = videoOn ? "block":"none";
    $("#callVideoToggle").classList.toggle("off", !videoOn);
    $("#callMuteBtn").classList.remove("off");
    // локальный стрим показать
    const lv = $("#localVideo");
    if(localStream){ lv.srcObject = localStream; lv.play().catch(()=>{}); }
    $("#callEndBtn").onclick = endCallSelf;
    $("#callMuteBtn").onclick = ()=>{ if(localStream){ const on = localStream.getAudioTracks()[0]; if(on){ on.enabled=!on.enabled; $("#callMuteBtn").classList.toggle("off", !on.enabled); } } };
    $("#callVideoToggle").onclick = ()=>{ if(localStream){ const v = localStream.getVideoTracks()[0]; if(v){ v.enabled=!v.enabled; $("#callVideoToggle").classList.toggle("off", !v.enabled); $("#localVideo").style.display = v.enabled?"block":"none"; } } };
  }
  function pickColorFor(name){ let h=0; for(const ch of name) h=(h*31+ch.charCodeAt(0))>>>0; const colors=["#e53935","#d81b60","#8e24aa","#5e35b1","#3949ab","#1e88e5","#00897b","#43a047","#f4511e"]; return colors[h%colors.length]; }

  function createPeerConnection() {
    if(pc) return;
    const cfg = {iceServers:[{urls:"stun:stun.l.google.com:19302"},{urls:"stun:stun1.l.google.com:19302"}]};
    pc = new RTCPeerConnection(cfg);
    localStream && localStream.getTracks().forEach(t=>pc.addTrack(t, localStream));
    pc.ontrack = (e)=>{ remoteStream = e.streams[0]; const rv=$("#remoteVideo"); rv.srcObject=e.streams[0]; rv.play().catch(()=>{}); $("#remoteVideo").style.display="block"; $("#callAvatarBig").style.display="none"; $("#callStatus").textContent=T.inCall; startCallTimer(); };
    pc.onicecandidate = (e)=>{ if(e.candidate && currentCall) ws.send(JSON.stringify({type:"rtc", toId: currentCall.withId, callId:currentCall.callId, candidate:e.candidate})); };
    pc.oniceconnectionstatechange = ()=>{ if(pc && pc.iceConnectionState==="failed"){ showToast("Нет соединения"); } };
  }

  async function onCallAccepted(d) {
    if(!currentCall || currentCall.callId!==d.callId) return;
    $("#callStatus").textContent = T.connecting;
    await pc.setLocalDescription(await pc.createOffer());
    ws.send(JSON.stringify({type:"rtc", toId:currentCall.withId, callId:currentCall.callId, sdp: pc.localDescription}));
  }
  async function onRTC(d) {
    if(!currentCall || currentCall.callId!==d.callId) return;
    if (d.sdp) {
      if (d.sdp.type==="offer") {
        await pc.setRemoteDescription(d.sdp);
        await pc.setLocalDescription(await pc.createAnswer());
        ws.send(JSON.stringify({type:"rtc", toId:currentCall.withId, callId:currentCall.callId, sdp: pc.localDescription}));
      } else if (d.sdp.type==="answer") {
        await pc.setRemoteDescription(d.sdp);
      }
    } else if (d.candidate) {
      try{ await pc.addIceCandidate(d.candidate); }catch(e){}
    }
  }
  function setCallConnected(){ $("#callStatus").textContent=T.connecting; }
  function startCallTimer(){ if(callTimerInt) return; callStart=Date.now(); callTimerInt=setInterval(()=>{ const s=Math.floor((Date.now()-callStart)/1000); $("#callTimer").textContent=fmtDur(s); },1000); }
  function stopCallTimer(){ clearInterval(callTimerInt); callTimerInt=null; $("#callTimer").textContent=""; }

  function endCallSelf(){
    if(currentCall){
      const dur = callStart? Math.floor((Date.now()-callStart)/1000):0;
      ws.send(JSON.stringify({type:"call_end", callId: currentCall.callId, toId: currentCall.withId, duration: dur}));
      sendCallRecord(dur);
    }
    endCallUI(false);
  }
  function endCallUI(silent){
    stopCallTimer();
    if(pc){ pc.onicecandidate=null; pc.ontrack=null; try{pc.close();}catch(e){} pc=null; }
    if(localStream){ localStream.getTracks().forEach(t=>t.stop()); localStream=null; }
    remoteStream=null;
    currentCall=null;
    $("#callOverlay").style.display="none";
    $("#remoteVideo").srcObject=null; $("#remoteVideo").removeAttribute("src");
    $("#localVideo").srcObject=null; $("#localVideo").removeAttribute("src");
    $("#remoteVideo").style.display="none";
  }
  function sendCallRecord(dur){
    const chatId = state.activeChat; if(!chatId) return;
    const c = chatById(chatId); if(!c || c.kind!=="direct") return;
    fetch("/api/messages",{method:"POST",headers:{...authH(),"Content-Type":"application/json"},body:JSON.stringify({chatId,type:"call",meta:{callType:currentCall?currentCall.type:"audio",duration:dur,direction:"out"}})}).catch(()=>{});
  }

  // ---------- Инициализация ----------
  async function init() {
    applyTheme();
    if (token) {
      try {
        const r = await fetch("/api/me", {headers:authH()});
        if (r.ok) { myUser = await r.json(); enterApp(); return; }
        localStorage.removeItem("mt_token"); token="";
      } catch(e){}
    }
    showAuth();
  }
  function showAuth(){ authScreen.style.display="flex"; appEl.style.display="none"; }

  init();
})();