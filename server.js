const express = require('express');
const http = require('http');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  pingInterval: 25000,
  pingTimeout: 60000
});

app.use(express.static('public', {
  etag: false,
  lastModified: false,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
}));

const LOBBY_OFFLINE_REMOVE_MS = 3 * 60 * 1000;      // 3 นาทีในหน้า Lobby ก่อนตัดชื่อคนออฟไลน์ออกอัตโนมัติ
const HOST_TRANSFER_LOBBY_MS = 60 * 1000;           // 60 วินาทีใน Lobby หาก Host ออฟไลน์จะโอนสิทธิ์ให้คนที่ยังออนไลน์
const HOST_TRANSFER_GAMEOVER_MS = 30 * 1000;        // 30 วินาทีในหน้าจบเกม หาก Host ออฟไลน์จะโอนสิทธิ์ให้คนที่ยังออนไลน์
const HOST_TRANSFER_INGAME_MS = 90 * 1000;          // 90 วินาทีระหว่างเกม หาก Host ออฟไลน์จะโอนสิทธิ์ให้คนที่ยังออนไลน์
const ROOM_EMPTY_CLEANUP_LOBBY_MS = 5 * 60 * 1000;  // 5 นาทีหากทุกคนในห้อง Lobby พับจอพร้อมกัน (เช่น ออกไปส่งโค้ดใน LINE)
const ROOM_EMPTY_CLEANUP_GAME_MS = 10 * 60 * 1000;  // 10 นาทีหากทุกคนในเกมออฟไลน์พร้อมกัน

const ALL_CHARACTERS = [
  { id: "abigail", name: "Abigail Williams", th: "อาบิเกล วิลเลียมส์", desc: "เมื่อใส่ความผู้เล่นจนได้หงายการ์ดไต่สวนของผู้เล่นคนนั้น สามารถลบล้าง(ทิ้ง) ข้อกล่าวหาทั้งหมดที่อยู่หน้าตัวเองได้" },
  { id: "ann", name: "Ann Putnam", th: "แอนน์ พุตแนม", desc: "เมื่อใส่ความผู้เล่นจนได้หงายการ์ดไต่สวนของผู้เล่นคนนั้น ก่อนเลือกหงายการ์ด สามารถจั่วการ์ดได้ 2 ใบ และยังอยู่ในตาเล่นต่อ" },
  { id: "cotton", name: "Cotton Mather", th: "คอตตอน เมเธอร์", desc: "การ์ด 'หลักฐาน' ที่เล่นใส่คุณจะถูกนับเป็น 1 ข้อกล่าวหาเท่านั้น (จากเดิม 3)" },
  { id: "giles", name: "Giles Corey", th: "ไจลส์ คอรีย์", desc: "ถ้าจั่วได้การ์ด 'ข้อกล่าวหา' 2 ใบพร้อมกัน (ไม่รวมการ์ด 'พยาน' หรือ 'หลักฐาน') แสดงการ์ด 2 ใบนั้นให้ผู้เล่นอื่นดู และจั่วการ์ดเพิ่มอีกใบ" },
  { id: "martha", name: "Martha Corey", th: "มาร์ธา คอรีย์", desc: "มีความสามารถเหมือนผู้เล่นคนถัดไปทางขวามือที่ยังอยู่ในเกม" },
  { id: "george", name: "George Burroughs", th: "จอร์จ เบอร์โรวส์", desc: "ต้องถูกใส่ความ 8 ข้อกล่าวหา ถึงจะถูกเปิดการ์ดไต่สวน" },
  { id: "john", name: "John Proctor", th: "จอห์น พรอคเตอร์", desc: "เมื่อมีผู้เล่นตาย จะได้รับการ์ดสีน้ำเงินที่อยู่ด้านหน้าและการ์ดบนมือทั้งหมดของผู้เล่นคนนั้น โดยนำการ์ดทั้งหมดขึ้นมือ" },
  { id: "mary", name: "Mary Warren", th: "แมรี่ วอร์เรน", desc: "ไม่ได้รับผลจากการ์ด 'แม่สื่อ' และ 'แมวดำ'" },
  { id: "rebecca", name: "Rebecca Nurse", th: "รีเบคก้า เนิร์ส", desc: "ทุกครั้งที่มีการหงายการ์ดไต่สวนของผู้เล่นอื่น สามารถจั่วการ์ดได้ 1 ใบ (ไม่นับการ์ดที่หงายจากการตายหรือสารภาพบาปของผู้เล่น)" },
  { id: "samuel", name: "Samuel Parris", th: "แซมมูเอล แพร์ริส", desc: "จั่วการ์ด 2 ใบจากกองทิ้งแทนการจั่วจากการ์ดกองปกติ โดยห้ามหยิบการ์ดสีดำ (ใช้ได้ 2 ครั้งในเกม)" },
  { id: "sarah", name: "Sarah Good", th: "ซาราห์ กู้ด", desc: "การ์ด 'ปล้น' และ 'วางเพลิง' ที่เล่นใส่คุณจะไร้ผลและลงกองทิ้ง" },
  { id: "thomas", name: "Thomas Danforth", th: "โธมัส แดนฟอร์ธ", desc: "สามารถเลือกหงายการ์ดไต่สวนของผู้เล่นคนอื่นได้ทันที เมื่อผู้สวมบทบาทนี้ใส่ความผู้เล่นคนนั้นจนครบ 6 ข้อกล่าวหา (หรือ 7 หากเป็นจอร์จ เบอร์โรวส์)" },
  { id: "tituba", name: "Tituba", th: "ทิทูบา", desc: "ก่อนจั่วการ์ดคุณสามารถเรียงลำดับการ์ดในกองได้ ภายในเวลา 2 นาฬิกาทราย (ใช้ได้ 1 ครั้งในเกม ในเทิร์นของคุณเท่านั้น)" },
  { id: "will", name: "Will Griggs", th: "วิลล์ กริกส์", desc: "สามารถเล่นการ์ด 'ข้อแก้ต่าง' เสมือนเป็นการ์ด 'พยาน' ได้ (นับเป็น 7 ข้อกล่าวหา)" },
  { id: "william", name: "William Phips", th: "วิลเลียม ฟิปส์", desc: "สามารถ 'สารภาพ' โดยไม่ต้องหงายการ์ดไต่สวนได้ (ใช้ได้ 1 ครั้งในเกม)" }
];

const rooms = {};

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += chars.charAt(Math.floor(Math.random() * chars.length));
  } while (rooms[code]);
  return code;
}

function generatePlayerId() {
  return 'plr_' + crypto.randomBytes(6).toString('hex');
}

function generateSessionToken() {
  return crypto.randomBytes(16).toString('hex');
}

function getActorId(socket) {
  return socket.playerId || socket.id;
}

function clearPlayerTimers(player) {
  if (!player) return;
  if (player.lobbyRemoveTimer) {
    clearTimeout(player.lobbyRemoveTimer);
    player.lobbyRemoveTimer = null;
  }
  if (player.hostTransferTimer) {
    clearTimeout(player.hostTransferTimer);
    player.hostTransferTimer = null;
  }
}

function cancelRoomCleanupTimer(room) {
  if (room && room.roomCleanupTimer) {
    clearTimeout(room.roomCleanupTimer);
    room.roomCleanupTimer = null;
  }
}

function buildLobbyPayload(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    options: room.options,
    players: (room.players || []).map(p => ({
      socketId: p.socketId,
      name: p.name,
      isHost: p.socketId === room.hostId,
      isDisconnected: Boolean(p.isDisconnected),
      char: p.char || null
    }))
  };
}

function bindSocketToPlayer(socket, room, player) {
  if (player.liveSocketId && player.liveSocketId !== socket.id) {
    const prevSock = io.sockets.sockets.get(player.liveSocketId);
    if (prevSock) {
      prevSock._replaced = true;
      prevSock.leave(room.code);
      prevSock.leave(player.socketId);
      prevSock.disconnect(true);
    }
  }
  player.liveSocketId = socket.id;
  socket.playerId = player.socketId;
  socket.roomCode = room.code;
  socket.join(room.code);
  socket.join(player.socketId);
}

function scheduleRoomCleanupIfAllOffline(room) {
  if (!room || !rooms[room.code]) return;
  if (!room.players || room.players.length === 0) {
    clearAllRoomTimers(room);
    delete rooms[room.code];
    return;
  }
  const anyOnline = room.players.some(pl => !pl.isDisconnected && !pl.hasLeftRoom);
  if (anyOnline) {
    cancelRoomCleanupTimer(room);
    return;
  }
  if (room.roomCleanupTimer) return;
  const delay = room.phase === 'LOBBY' ? ROOM_EMPTY_CLEANUP_LOBBY_MS : ROOM_EMPTY_CLEANUP_GAME_MS;
  room.roomCleanupTimer = setTimeout(() => {
    const currentRoom = rooms[room.code];
    if (!currentRoom) return;
    currentRoom.roomCleanupTimer = null;
    if (currentRoom.players.every(pl => pl.isDisconnected || pl.hasLeftRoom)) {
      currentRoom.players.forEach(pl => clearPlayerTimers(pl));
      clearAllRoomTimers(currentRoom);
      delete rooms[room.code];
    }
  }, delay);
}

function promoteOnlineHostIfNeeded(room, logReason = null) {
  if (!room || !room.players || room.players.length === 0) return false;
  const currentHost = room.players.find(p => p.socketId === room.hostId && !p.hasLeftRoom);
  if (currentHost && !currentHost.isDisconnected) return false;

  const nextHost =
    room.players.find(p => !p.isDisconnected && !p.hasLeftRoom) ||
    room.players.find(p => !p.hasLeftRoom) ||
    room.players[0];

  if (!nextHost || nextHost.socketId === room.hostId) return false;

  room.hostId = nextHost.socketId;
  room.players.forEach(p => {
    p.isHost = (p.socketId === room.hostId);
    if (p.hostTransferTimer) {
      clearTimeout(p.hostTransferTimer);
      p.hostTransferTimer = null;
    }
  });

  io.to(nextHost.socketId).emit('host_promoted', {
    code: room.code,
    options: room.options
  });
  io.to(room.code).emit('host_changed', {
    hostId: room.hostId,
    hostName: nextHost.name
  });

  if (room.phase === 'LOBBY') {
    io.to(room.code).emit('update_room', buildLobbyPayload(room));
  } else if (room.phase !== 'GAMEOVER') {
    if (logReason) {
      broadcastLog(room.code, `👑 ส่งต่อตำแหน่งหัวหน้าห้องให้ **${nextHost.name}** (${logReason})`);
    }
    broadcastCourtUpdate(room);
  }
  return true;
}

function scheduleLobbyOfflineRemoval(room, player) {
  if (!room || !player) return;
  if (player.lobbyRemoveTimer) clearTimeout(player.lobbyRemoveTimer);
  player.lobbyRemoveTimer = setTimeout(() => {
    player.lobbyRemoveTimer = null;
    const currentRoom = rooms[room.code];
    if (!currentRoom || currentRoom.phase !== 'LOBBY' || !player.isDisconnected) return;
    const idx = currentRoom.players.findIndex(p => p.socketId === player.socketId);
    if (idx === -1) return;
    clearPlayerTimers(player);
    currentRoom.players.splice(idx, 1);
    if (currentRoom.players.length === 0) {
      clearAllRoomTimers(currentRoom);
      delete rooms[currentRoom.code];
      return;
    }
    promoteOnlineHostIfNeeded(currentRoom);
    io.to(currentRoom.code).emit('update_room', buildLobbyPayload(currentRoom));
    scheduleRoomCleanupIfAllOffline(currentRoom);
  }, LOBBY_OFFLINE_REMOVE_MS);
}

function scheduleHostTransferIfOffline(room, player) {
  if (!room || !player || room.hostId !== player.socketId) return;
  if (player.hostTransferTimer) clearTimeout(player.hostTransferTimer);
  const delay =
    room.phase === 'LOBBY'
      ? HOST_TRANSFER_LOBBY_MS
      : (room.phase === 'GAMEOVER' ? HOST_TRANSFER_GAMEOVER_MS : HOST_TRANSFER_INGAME_MS);

  player.hostTransferTimer = setTimeout(() => {
    player.hostTransferTimer = null;
    const currentRoom = rooms[room.code];
    if (!currentRoom || currentRoom.hostId !== player.socketId || !player.isDisconnected) return;
    promoteOnlineHostIfNeeded(currentRoom, 'หัวหน้าห้องเดิมออฟไลน์เกินเวลาที่กำหนด');
  }, delay);
}

function createInitialCharState() {
  return {
    samuelUsesLeft: 2,
    titubaUsesLeft: 1,
    phipsUsesLeft: 1,
    titubaUsedThisTurn: false
  };
}

// ตรวจสอบความสามารถจริงของผู้เล่น (รองรับ Martha Corey ที่เลียนแบบคนถัดไปทางขวามือที่ยังมีชีวิต)
function getEffectiveCharInfo(room, player) {
  if (!room || !room.options || !room.options.useCharacterAbilities || !player || !player.char) {
    return { id: null, charObj: null, copiedFromName: null };
  }
  if (player.char.id !== 'martha') {
    return { id: player.char.id, charObj: player.char, copiedFromName: null };
  }

  const players = room.players || [];
  const total = players.length;
  const myIdx = players.findIndex(p => p && p.socketId === player.socketId);
  if (myIdx === -1 || total <= 1) {
    return { id: 'martha', charObj: player.char, copiedFromName: null };
  }

  // คนถัดไปทางขวามือที่ยังมีชีวิตอยู่ (ทวนเข็มนาฬิกาบนโต๊ะ: index - step)
  for (let step = 1; step < total; step++) {
    const rightP = players[(myIdx - step + total) % total];
    if (rightP && rightP.isAlive && rightP.socketId !== player.socketId && rightP.char) {
      return {
        id: rightP.char.id,
        charObj: rightP.char,
        copiedFromName: rightP.name
      };
    }
  }
  return { id: 'martha', charObj: player.char, copiedFromName: null };
}

function getEffectiveCharId(room, player) {
  return getEffectiveCharInfo(room, player).id;
}

function getAccusationThreshold(room, attacker, target) {
  const targetCharId = getEffectiveCharId(room, target);
  const attackerCharId = attacker ? getEffectiveCharId(room, attacker) : null;
  let threshold = (targetCharId === 'george') ? 8 : 7;
  if (attackerCharId === 'thomas') {
    threshold = (targetCharId === 'george') ? 7 : 6;
  }
  return threshold;
}

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getNextWitchRank(room) {
  let maxRank = 0;
  (room.players || []).forEach(p => {
    if (p && p.witchRank && p.witchRank > maxRank) maxRank = p.witchRank;
  });
  return maxRank + 1;
}

// ตรวจสอบว่าผู้เล่นยังมีชีวิตและถือการ์ด CONSTABLE ที่ยังคว่ำอยู่หรือไม่ (หากถูกหงายแล้วจะใช้สกิลวางค้อนไม่ได้ตามกฎ Salem 1692)
function hasActiveConstableCard(player) {
  return Boolean(
    player &&
    player.isAlive &&
    Array.isArray(player.tryals) &&
    player.tryals.some(t => t && t.type === 'CONSTABLE' && !t.revealed)
  );
}

function getBasePlayableCards() {
  let deck = [];
  for (let i = 0; i < 35; i++) deck.push({ id: 'accusation', name: "Accusation (ข้อกล่าวหา)", type: "RED", val: 1, desc: "เพิ่มข้อกล่าวหา 1 คะแนน" });
  for (let i = 0; i < 5; i++) deck.push({ id: 'evidence', name: "Evidence (หลักฐานมืด)", type: "RED", val: 3, desc: "เพิ่มข้อกล่าวหา 3 คะแนน" });
  deck.push({ id: 'witness', name: "Witness (พยานบุคคล)", type: "RED", val: 7, desc: "เพิ่มข้อกล่าวหา 7 คะแนน (เปิดการ์ดทันที)" });

  deck.push({ id: 'robbery', name: "Robbery (ปล้น)", type: "GREEN", val: 0, desc: "ขโมยการ์ดในมือคนหนึ่งทั้งหมด ส่งให้อีกคน" });
  for (let i = 0; i < 3; i++) deck.push({ id: 'alibi', name: "Alibi (พยานแก้ต่าง)", type: "GREEN", val: 0, desc: "ลบล้างข้อกล่าวหาสูงสุด 3 คะแนน" });
  deck.push({ id: 'arson', name: "Arson (วางเพลิง)", type: "GREEN", val: 0, desc: "ทิ้งการ์ดบนมือของผู้เล่นเป้าหมายทั้งหมดลงกองทิ้ง" });
  for (let i = 0; i < 2; i++) deck.push({ id: 'scapegoat', name: "Scapegoat (แพะรับบาป)", type: "GREEN", val: 0, desc: "ย้ายการ์ดหน้าโต๊ะทั้งหมดจากคนหนึ่งไปให้อีกคน" });
  deck.push({ id: 'curse', name: "Curse (คำสาป)", type: "GREEN", val: 0, desc: "ทิ้งการ์ดสีน้ำเงินหน้าผู้เล่นอื่น 1 ใบ" });
  for (let i = 0; i < 3; i++) deck.push({ id: 'stocks', name: "Stocks (ขื่อคาลงทัณฑ์)", type: "BLUE", val: 0, desc: "ข้ามตาเล่นถัดไป 1 ครั้งแล้วทิ้ง" });

  deck.push({ id: 'asylum', name: "Asylum (ที่หลบภัย)", type: "BLUE", val: 0, desc: "คุ้มครองจากการถูกสังหารในคืน Night" });
  deck.push({ id: 'piety', name: "Piety (พลังศรัทธา)", type: "BLUE", val: 0, desc: "การ์ดสีแดงข้อกล่าวหาไม่มีผลกับผู้เล่นนี้" });
  for (let i = 0; i < 2; i++) deck.push({ id: 'matchmaker', name: "Matchmaker (แม่สื่อ)", type: "BLUE", val: 0, desc: "หากคนใดคนหนึ่งตาย อีกคนต้องตายตามทันที" });

  return shuffleArray(deck);
}

function setupDeckWithSpecialCards(baseDeck) {
  let deck = [...baseDeck];
  const midIndex = Math.floor(deck.length / 2);
  deck.splice(midIndex, 0, { id: 'conspiracy', name: "Conspiracy (เจตนาร้าย)", type: "BLACK", desc: "เปิดการ์ดแมวดำ และสลับการ์ดเวียนซ้าย" });
  deck.unshift({ id: 'night', name: "Night (รัตติกาล)", type: "BLACK", desc: "ค่ำคืนล่าสังหารและวางค้อนคุ้มกัน" });
  return deck;
}

// สร้างและแจกการ์ด Tryal เริ่มต้นคนละ 5 ใบ โดยรับประกันว่าไม่มีผู้เล่นคนใดได้การ์ด WITCH ซ้ำ 2 ใบตั้งแต่เริ่มเกม
function dealInitialTryals(playerCount, options) {
  let witchesCount = (playerCount >= 10) ? 3 : ((playerCount >= 6) ? 2 : 1);
  let nonWitchPool = ['CONSTABLE'];

  const sp = (options && options.specialTryals) ? options.specialTryals : {};
  if (sp.charlatan) nonWitchPool.push('CHARLATAN');
  if (sp.gravedigger) nonWitchPool.push('GRAVEDIGGER');
  if (sp.inquisitor) nonWitchPool.push('INQUISITOR');
  if (sp.pickpocket) nonWitchPool.push('PICKPOCKET');

  while (nonWitchPool.length + witchesCount < (playerCount * 5)) {
    nonWitchPool.push('NOT_A_WITCH');
  }
  shuffleArray(nonWitchPool);

  // สุ่มเลือกผู้เล่นที่จะได้รับ WITCH คนละไม่เกิน 1 ใบ
  const playerIndices = Array.from({ length: playerCount }, (_, i) => i);
  shuffleArray(playerIndices);
  const witchReceivers = new Set(playerIndices.slice(0, witchesCount));

  const hands = [];
  for (let i = 0; i < playerCount; i++) {
    const cards = [];
    if (witchReceivers.has(i)) {
      cards.push('WITCH');
    }
    while (cards.length < 5) {
      cards.push(nonWitchPool.pop());
    }
    shuffleArray(cards);
    hands.push(cards.map(t => ({ type: t, revealed: false })));
  }
  return hands;
}

function addToDiscard(room, cards) {
  const toDiscard = Array.isArray(cards) ? cards : [cards];
  toDiscard.forEach(c => {
    if (c) {
      delete c._appliedVal;
      delete c._playedAsWitness;
      room.discardPile.push(c);
    }
  });
}

function hasPlayableCardsToDraw(room) {
  const inDeck = (room.deck || []).some(c => c && c.type !== 'BLACK');
  const inDiscard = (room.discardPile || []).some(c => c && c.type !== 'BLACK');
  return inDeck || inDiscard;
}

// ตรวจสอบว่าผู้เล่นเจ้าของเทิร์นปัจจุบันยังมีชีวิตอยู่หรือไม่ หากเสียชีวิตระหว่างเทิร์นและไม่มีคิวค้างให้เลื่อนเทิร์นทันที
function ensureActivePlayerAlive(room) {
  if (!room || room.phase !== 'COURT') return;
  if (room.activeTryalEffect || room.pendingVictimPick || (room.drawQueue && room.drawQueue.length > 0)) return;
  const activeP = room.players[room.activePlayerIdx];
  if (!activeP || !activeP.isAlive) {
    clearTimeout(room.stocksTimer);
    passNextTurn(room);
  }
}

// ระบบคิวจั่วการ์ด (รองรับการจั่วเจอการ์ดดำ Conspiracy / Night แล้วกลับมาจั่วใบทดแทนต่อจนครบ)
function enqueueDraws(room, playerId, count, reason) {
  if (!room.drawQueue) room.drawQueue = [];
  for (let i = 0; i < count; i++) {
    room.drawQueue.push({ playerId, reason });
  }
}

function processDrawQueue(room) {
  if (!room || checkVictory(room)) return;
  if (room.phase !== 'COURT') return;
  if (room.activeTryalEffect) return;

  while (room.drawQueue && room.drawQueue.length > 0) {
    const item = room.drawQueue.shift();
    const drawer = room.players.find(p => p.socketId === item.playerId);
    if (!drawer || !drawer.isAlive) continue;

    if (!room.deck || room.deck.length === 0) break;
    const card = room.deck.pop();

    if (card.id === 'conspiracy') {
      addToDiscard(room, [card]);
      // การ์ดสีดำไม่นับเป็นจำนวนใบที่จั่ว ให้ใส่คิวจั่วใบนี้กลับไปรอจั่วใหม่หลังจบเหตุการณ์ (หากยังมีการ์ดปกติเหลือในระบบ)
      if (hasPlayableCardsToDraw(room)) {
        room.drawQueue.unshift(item);
      }
      broadcastLog(room.code, `⚡ **${drawer.name}** จั่วพบ **Conspiracy (เจตนาร้าย)!** เกมหยุดเพื่อทำเหตุการณ์ (จบแล้วจะจั่วส่วนที่เหลือต่อ)`);
      triggerConspiracyEvent(room);
      return;
    } else if (card.id === 'night') {
      addToDiscard(room, [card]);
      if (hasPlayableCardsToDraw(room)) {
        room.drawQueue.unshift(item);
      }
      broadcastLog(room.code, `🌑 **${drawer.name}** จั่วพบ **Night (รัตติกาล)!** เข้าสู่ค่ำคืนสังหาร`);
      handleNight(room);
      return;
    } else {
      drawer.hand.push(card);

      if (item.reason === 'REBECCA_SKILL') {
        broadcastLog(room.code, `✨ **${drawer.name}** (Rebecca Nurse) จั่วการ์ด 1 ใบจากการที่มีการ์ดไต่สวนของผู้อื่นถูกเปิดเผย!`);
      } else if (item.reason === 'ANN_SKILL') {
        broadcastLog(room.code, `✨ **${drawer.name}** (Ann Putnam) จั่วการ์ดโบนัส 1 ใบเข้ามือ!`);
      } else if (item.reason === 'GILES_BONUS') {
        broadcastLog(room.code, `✨ **${drawer.name}** (Giles Corey) ได้รับการ์ดโบนัสใบที่ 3 เข้ามือเรียบร้อย!`);
      } else if (item.reason === 'NORMAL_DRAW') {
        if (room.gilesDrawTracker && room.gilesDrawTracker.playerId === drawer.socketId) {
          room.gilesDrawTracker.cards.push(card);
          if (room.gilesDrawTracker.cards.length === 2) {
            const c1 = room.gilesDrawTracker.cards[0];
            const c2 = room.gilesDrawTracker.cards[1];
            room.gilesDrawTracker = null;
            if (getEffectiveCharId(room, drawer) === 'giles' && c1.id === 'accusation' && c2.id === 'accusation') {
              broadcastLog(room.code, `✨ **${drawer.name}** (Giles Corey) จั่วได้การ์ด **"ข้อกล่าวหา (+1)" 2 ใบพร้อมกัน!** แสดงการ์ดทั้ง 2 ใบให้ทุกคนดู และได้จั่วการ์ดเพิ่มอีก 1 ใบ!`);
              room.drawQueue.unshift({ playerId: drawer.socketId, reason: 'GILES_BONUS' });
            }
          }
        }
      }
    }
  }

  // เมื่อจั่วครบทุกใบในคิวแล้ว เช็คต่อว่ามีคิวการ์ดไต่สวนพิเศษ หรือคิวเลือกเปิดไพ่เหยื่อ หรือคิวจบเทิร์นรออยู่หรือไม่
  if (room.tryalEffectQueue && room.tryalEffectQueue.length > 0) {
    broadcastCourtUpdate(room);
    processNextTryalEffect(room);
    return;
  }

  if (room.pendingVictimPick && !room.pendingVictimPick.prompted) {
    const pick = room.pendingVictimPick;
    const attacker = room.players.find(p => p.socketId === pick.attackerId);
    const target = room.players.find(p => p.socketId === pick.targetId);
    if (attacker && attacker.isAlive && target && target.isAlive && target.tryals.some(t => t && !t.revealed)) {
      room.pendingVictimPick.prompted = true;
      broadcastCourtUpdate(room);
      io.to(attacker.socketId).emit('prompt_pick_victim_tryal', {
        targetSocketId: target.socketId,
        targetName: target.name,
        tryals: target.tryals.map((t, idx) => ({ index: idx, revealed: t.revealed }))
      });
      return;
    } else {
      room.pendingVictimPick = null;
    }
  }

  if (room.postDrawTurnEnd) {
    room.postDrawTurnEnd = false;
    broadcastCourtUpdate(room);
    passNextTurn(room);
    return;
  }

  broadcastCourtUpdate(room);
  ensureActivePlayerAlive(room);
}

function eliminateDisconnectedPlayer(room, p, reasonText) {
  if (!room || !p) return;
  const pid = p.socketId;
  const pIdx = room.players.findIndex(pl => pl.socketId === pid);
  if (pIdx === -1) return;

  if (room.phase !== 'GAMEOVER' && room.phase !== 'LOBBY' && p.isAlive) {
    if (room.pendingCurse && (room.pendingCurse.attackerId === pid || room.pendingCurse.targetId === pid)) {
      room.pendingCurse = null;
    }
    if (room.awaitingTitubaReorder === pid) {
      clearTimeout(room.titubaTimer);
      room.titubaTimer = null;
      room.awaitingTitubaReorder = null;
    }

    killPlayer(room, p, reasonText || "หลุดการเชื่อมต่อออกจากศาล");
    if (checkVictory(room)) return;

    if (room.activeTryalEffect && room.activeTryalEffect.actorId === pid) {
      clearTimeout(room.tryalEffectTimer);
      room.tryalEffectTimer = null;
      room.activeTryalEffect = null;
      broadcastCourtUpdate(room);
      processNextTryalEffect(room);
      return;
    }

    if (room.pendingVictimPick) {
      if (room.pendingVictimPick.targetId === pid) {
        room.pendingVictimPick = null;
        if (room.postDrawTurnEnd) {
          room.postDrawTurnEnd = false;
          passNextTurn(room);
          return;
        }
      } else if (room.pendingVictimPick.attackerId === pid) {
        const vTarget = room.players.find(pl => pl.socketId === room.pendingVictimPick.targetId);
        room.pendingVictimPick = null;
        if (vTarget && vTarget.isAlive) {
          const unrevIdx = vTarget.tryals.findIndex(t => t && !t.revealed);
          if (unrevIdx !== -1) {
            revealTryalCard(room, vTarget, unrevIdx, pid, 'ACCUSATION');
            if (checkVictory(room)) return;
            broadcastCourtUpdate(room);
            processNextTryalEffect(room);
            return;
          }
        }
      }
    }

    if (room.phase === 'CONSPIRACY') {
      if (room.conspiracyCatOwnerId === pid) {
        clearTimeout(room.conspiracyTimer);
        room.conspiracyTimer = null;
        room.conspiracyCatOwnerId = null;
        room.afterTryalQueueCallback = 'CONSPIRACY_PICK';
        processNextTryalEffect(room);
        return;
      } else if (!room.conspiracyCatOwnerId && room.conspiracyEndsAt) {
        const alive = room.players.filter(pl => pl.isAlive);
        if (alive.length <= 1 || alive.every(ap => room.conspiracySelections[ap.socketId] !== undefined)) {
          clearTimeout(room.conspiracyTimer);
          room.conspiracyTimer = null;
          resolveConspiracyPicks(room);
          return;
        }
      }
    } else if (room.phase === 'CONFESSION') {
      const alive = room.players.filter(pl => pl.isAlive);
      if (alive.length > 0 && alive.every(pl => pl.isConfessed)) {
        finishConfessionPhase(room);
        return;
      }
    } else if (room.phase === 'COURT' && room.activePlayerIdx === pIdx) {
      clearTimeout(room.stocksTimer);
      room.stocksTimer = null;
      if (!room.activeTryalEffect) {
        passNextTurn(room);
        return;
      }
    }
  }

  if (room.phase !== 'LOBBY' && room.phase !== 'GAMEOVER') {
    broadcastCourtUpdate(room);
  }
}

function syncRejoinedPlayerState(room, player, socket) {
  if (!room || !player || !socket) return;

  if (room.phase === 'LOBBY') {
    io.to(room.code).emit('update_room', buildLobbyPayload(room));
    return;
  }

  if (room.phase === 'REVEAL') {
    socket.emit('deal_tryals', { tryals: player.tryals });
    return;
  }

  if (room.phase === 'GAMEOVER') {
    const payload = room.lastGameOverPayload || {
      winner: 'จบการไต่สวน',
      reason: 'การพิจารณาคดีสิ้นสุดลงแล้ว',
      players: room.players.map(p => ({
        name: p.name,
        char: p.char ? p.char.th : 'ชาวเมือง',
        isAlive: p.isAlive,
        isWitch: p.isWitch,
        finalTryals: (p.tryals || []).map(t => (t ? t.type : 'UNKNOWN'))
      })),
      log: room.gameLog || []
    };
    socket.emit('game_over', {
      ...payload,
      hostId: room.hostId,
      roomCode: room.code
    });
    return;
  }

  // ส่งข้อมูลกระดานล่าสุดให้ทุกคน (เพื่ออัปเดตสถานะออนไลน์/ออฟไลน์ของผู้เล่นที่เพิ่งกลับเข้ามาด้วย)
  broadcastCourtUpdate(room);
  if (room.gameLog && room.gameLog.length > 0) {
    socket.emit('court_log', room.gameLog[room.gameLog.length - 1]);
  }

  if (room.phase === 'DAWN') {
    const rem = room.dawnState
      ? Math.max(1, Math.ceil((room.dawnState.endsAt - Date.now()) / 1000))
      : 5;
    const step = room.dawnState ? room.dawnState.step : 1;
    if (step === 1) {
      socket.emit('dawn_step_1_sleep', { duration: rem, voiceText: "ทุกคนในหมู่บ้านหลับตา" });
    } else if (step === 2) {
      const witches = room.players.filter(p => p.isWitch).map(w => ({ name: w.name, rank: w.witchRank }));
      socket.emit('dawn_step_2_witches_wake', {
        duration: rem,
        voiceText: "ทุกคนหลับตา แม่มดลืมตาเจอหน้ากัน",
        isWitch: player.isWitch,
        witchFriends: witches
      });
    } else {
      const leadWitch = getActiveLeadWitch(room);
      const aliveTargets = room.players.filter(pl => pl.isAlive);
      socket.emit('dawn_step_3_black_cat', {
        duration: rem,
        voiceText: "แม่มด ทำการวางการ์ดแมวดำ",
        isWitch: player.isWitch,
        isDecider: Boolean(leadWitch && leadWitch.socketId === player.socketId),
        deciderName: leadWitch ? leadWitch.name : '',
        players: aliveTargets.map(pl => ({
          socketId: pl.socketId,
          name: pl.name,
          isMaryImmune: getEffectiveCharId(room, pl) === 'mary'
        }))
      });
    }
    return;
  }

  if (room.phase === 'NIGHT') {
    const alivePlayers = room.players.filter(p => p.isAlive).map(p => ({
      socketId: p.socketId,
      name: p.name,
      hasAsylum: p.blueCards.some(b => b && b.id === 'asylum')
    }));
    const isConstable = hasActiveConstableCard(player);
    socket.emit('night_sync', {
      subPhase: room.nightSubPhase,
      isWitch: player.isWitch,
      isConstable,
      isAlive: player.isAlive,
      witchRank: player.witchRank,
      alivePlayers,
      previousGavelId: room.previousGavelTargetId
    });
    return;
  }

  if (room.phase === 'CONFESSION') {
    const rem = Math.max(1, room.confessionRemaining || 5);
    socket.emit('confession_phase_started', { duration: rem });
    if (player.isConfessed) {
      socket.emit('confession_confirmed');
    }
    return;
  }

  if (room.phase === 'CONSPIRACY') {
    if (room.conspiracyCatOwnerId === player.socketId) {
      socket.emit('prompt_conspiracy_cat_reveal', {
        tryals: player.tryals.map((t, idx) => ({ index: idx, revealed: t.revealed }))
      });
    } else if (!room.conspiracyCatOwnerId && room.conspiracyEndsAt && player.isAlive) {
      const alive = room.players.filter(p => p.isAlive);
      const myAliveIdx = alive.findIndex(p => p.socketId === player.socketId);
      if (myAliveIdx !== -1) {
        const leftP = alive[(myAliveIdx + 1) % alive.length];
        if (leftP && room.conspiracySelections[player.socketId] === undefined && leftP.tryals.some(t => t && !t.revealed)) {
          const rem = Math.max(2, Math.ceil(((room.conspiracyEndsAt || (Date.now() + 5000)) - Date.now()) / 1000));
          socket.emit('prompt_conspiracy_pick_left', {
            duration: rem,
            leftPlayerName: leftP.name,
            tryals: leftP.tryals.map((t, i) => ({
              index: i,
              revealed: t.revealed,
              type: t.revealed ? t.type : 'UNKNOWN'
            }))
          });
        }
      }
    }
  }

  // คืนค่า Modal พิเศษที่กำลังรอการตัดสินใจจากผู้เล่นคนนี้อยู่ (ใน COURT หรือระหว่าง Effect Queue)
  if (room.pendingVictimPick && room.pendingVictimPick.prompted && room.pendingVictimPick.attackerId === player.socketId) {
    const target = room.players.find(p => p.socketId === room.pendingVictimPick.targetId);
    if (target && target.isAlive) {
      socket.emit('prompt_pick_victim_tryal', {
        targetSocketId: target.socketId,
        targetName: target.name,
        tryals: target.tryals.map((t, idx) => ({ index: idx, revealed: t.revealed }))
      });
    }
  }

  if (room.pendingCurse && room.pendingCurse.attackerId === player.socketId) {
    const target = room.players.find(p => p.socketId === room.pendingCurse.targetId);
    if (target && target.isAlive) {
      socket.emit('prompt_curse_select', { targetName: target.name, blueCards: target.blueCards });
    }
  }

  if (room.awaitingTitubaReorder === player.socketId && room.deck && room.deck.length > 0) {
    const rem = Math.max(3, Math.ceil(((room.titubaEndsAt || (Date.now() + 10000)) - Date.now()) / 1000));
    const deckTopToBottom = [...room.deck].reverse().map((c, idx) => ({
      topOrderIdx: idx,
      id: c.id,
      name: c.name,
      type: c.type,
      val: c.val,
      desc: c.desc
    }));
    socket.emit('prompt_tituba_reorder', { duration: rem, cards: deckTopToBottom });
  }

  if (room.activeTryalEffect && room.activeTryalEffect.actorId === player.socketId) {
    const eff = room.activeTryalEffect;
    if (eff.type === 'CHARLATAN') {
      const eligible = room.players.filter(p => p.isAlive && p.tryals.some(t => t && !t.revealed));
      socket.emit('prompt_charlatan_select', {
        requiredCount: eff.requiredCount || Math.min(3, eligible.length),
        players: eligible.map(p => ({ socketId: p.socketId, name: p.name }))
      });
    } else if (eff.type === 'GRAVEDIGGER') {
      const eligible = room.players.filter(p => {
        if (p.socketId === player.socketId) return false;
        if (p.hasLeftRoom) return false;
        const hasRevNonWitch = p.tryals.some(t => t && t.revealed && t.type !== 'WITCH');
        if (!hasRevNonWitch) return false;
        return p.isAlive || !p.isWitch;
      });
      socket.emit('prompt_gravedigger_select', {
        players: eligible.map(p => ({
          socketId: p.socketId,
          name: p.name,
          isAlive: p.isAlive,
          tryals: p.tryals.map((t, idx) => ({
            index: idx,
            revealed: t.revealed,
            type: t.revealed ? t.type : 'UNKNOWN'
          }))
        }))
      });
    } else if (eff.type === 'INQUISITOR') {
      const eligible = room.players.filter(p => p.isAlive && p.socketId !== player.socketId && p.tryals.some(t => t && !t.revealed));
      socket.emit('prompt_inquisitor_select', {
        players: eligible.map(p => ({
          socketId: p.socketId,
          name: p.name,
          tryals: p.tryals.map((t, idx) => ({
            index: idx,
            revealed: t.revealed,
            type: t.revealed ? t.type : 'UNKNOWN'
          }))
        }))
      });
    }
  }
}

function validateActiveCourtTurn(room, socket, { forbidAfterPlay = false, requirePlayed = false } = {}) {
  if (!room || room.phase !== 'COURT') return { err: null, silent: true };
  if (room.turnActionTaken === 'SKIPPED_BY_STOCKS') return { err: 'ผู้เล่นติดขื่อคา กำลังข้ามเทิร์น!' };
  if (room.activeTryalEffect) return { err: 'กรุณารอการใช้ความสามารถการ์ดไต่สวนให้เสร็จสิ้นก่อน!' };
  if (room.pendingVictimPick) return { err: 'กรุณาเลือกเปิดการ์ดไต่สวนของเป้าหมายให้เสร็จก่อน!' };
  if (room.pendingCurse) return { err: 'กรุณาเลือกเป้าหมายล้างคำสาป (Curse) ให้เสร็จก่อน!' };
  if (room.awaitingTitubaReorder) return { err: 'กรุณาจัดเรียงกองจั่ว (สกิล Tituba) ให้เสร็จสิ้นก่อน!' };

  const actorId = getActorId(socket);
  const pIdx = room.players.findIndex(p => p.socketId === actorId);
  if (pIdx === -1 || room.activePlayerIdx !== pIdx) return { err: 'ยังไม่ถึงเทิร์นของท่าน!' };
  const current = room.players[pIdx];
  if (!current || !current.isAlive) return { err: 'ผู้เล่นที่เสียชีวิตไม่สามารถทำแอ็กชันได้!' };
  if (current.hand && current.hand.length > 12) return { err: 'การ์ดในมือเกิน 12 ใบ กรุณาคลิกทิ้งการ์ดส่วนเกินก่อน!' };
  if (forbidAfterPlay && room.turnActionTaken === 'PLAYED') return { err: 'ท่านได้ทำแอ็กชันในเทิร์นนี้ไปแล้ว!' };
  if (requirePlayed && room.turnActionTaken !== 'PLAYED') return { err: 'ท่านต้องจั่วการ์ด 2 ใบ หรือเล่นการ์ดอย่างน้อย 1 ใบก่อนจบเทิร์น!' };

  return { err: null, silent: false, pIdx, current };
}

io.on('connection', (socket) => {

  socket.on('create_room', ({ playerName }) => {
    const code = generateRoomCode();
    const playerId = generatePlayerId();
    const sessionToken = generateSessionToken();
    const hostPlayer = {
      socketId: playerId,
      liveSocketId: socket.id,
      sessionToken,
      name: (playerName || '').trim() || "ผู้นำศาล",
      isHost: true,
      isDisconnected: false,
      hasLeftRoom: false,
      disconnectedAt: null,
      lobbyRemoveTimer: null,
      hostTransferTimer: null,
      char: ALL_CHARACTERS[0],
      charState: createInitialCharState(),
      isAlive: true,
      tryals: [],
      hand: [],
      redPoints: 0,
      redCardsOnTable: [],
      blueCards: [],
      isWitch: false,
      witchRank: null,
      isConfessed: false
    };

    rooms[code] = {
      code,
      hostId: playerId,
      options: {
        useCharacterAbilities: true,
        specialTryals: { charlatan: false, gravedigger: false, inquisitor: false, pickpocket: false }
      },
      players: [hostPlayer],
      deck: [],
      discardPile: [],
      activePlayerIdx: 0,
      blackCatOwnerId: null,
      turnActionTaken: null,
      phase: 'LOBBY',
      dawnState: null,
      nightSubPhase: null,
      nightTargetId: null,
      gavelTargetId: null,
      previousGavelTargetId: null,
      confessionCountdownTimer: null,
      confessionRemaining: 0,
      nightActionTimer: null,
      conspiracyTimer: null,
      conspiracyEndsAt: null,
      conspiracyCatOwnerId: null,
      conspiracySelections: {},
      tryalEffectQueue: [],
      activeTryalEffect: null,
      tryalEffectTimer: null,
      afterTryalQueueCallback: null,
      drawQueue: [],
      gilesDrawTracker: null,
      pendingVictimPick: null,
      postDrawTurnEnd: false,
      titubaTimer: null,
      titubaEndsAt: null,
      awaitingTitubaReorder: null,
      dawnTimer: null,
      stocksTimer: null,
      pendingCurse: null,
      roomCleanupTimer: null,
      lastGameOverPayload: null,
      gameLog: []
    };

    bindSocketToPlayer(socket, rooms[code], hostPlayer);
    socket.emit('joined_room', {
      code,
      playerId,
      sessionToken,
      isHost: true,
      options: rooms[code].options
    });
    io.to(code).emit('update_room', buildLobbyPayload(rooms[code]));
  });

  socket.on('join_room', ({ roomCode, playerName }) => {
    const code = (roomCode || '').toUpperCase().trim();
    const trimmedName = (playerName || '').trim();
    const room = rooms[code];
    if (!room) return socket.emit('error_msg', 'ไม่พบรหัสห้องนี้');

    // รองรับกรณีผู้เล่นหลุดจากเบราว์เซอร์ที่ไม่เก็บ localStorage (เช่น แอป LINE / โหมดไม่ระบุตัวตน) แล้วพิมพ์ชื่อเดิม+รหัสห้องเดิมกลับเข้ามา
    if (trimmedName) {
      const offlineSameName = room.players.find(
        p => p.isDisconnected && !p.hasLeftRoom && (p.name || '').trim().toLowerCase() === trimmedName.toLowerCase()
      );
      if (offlineSameName) {
        cancelRoomCleanupTimer(room);
        clearPlayerTimers(offlineSameName);
        offlineSameName.isDisconnected = false;
        offlineSameName.disconnectedAt = null;
        bindSocketToPlayer(socket, room, offlineSameName);

        socket.emit('joined_room', {
          code,
          playerId: offlineSameName.socketId,
          sessionToken: offlineSameName.sessionToken,
          isHost: room.hostId === offlineSameName.socketId,
          options: room.options,
          isRejoin: true
        });
        if (room.phase !== 'LOBBY' && room.phase !== 'GAMEOVER') {
          broadcastLog(room.code, `📶 **${offlineSameName.name}** เชื่อมต่อกลับเข้าสู่ศาลแล้ว!`);
        }
        syncRejoinedPlayerState(room, offlineSameName, socket);
        return;
      }
    }

    if (room.phase !== 'LOBBY') return socket.emit('error_msg', 'ห้องนี้เริ่มการไต่สวนไปแล้ว ไม่สามารถเข้าร่วมกลางคันได้');
    if (room.players.length >= 12) return socket.emit('error_msg', 'ห้องศาลเต็มแล้ว');
    const actorId = getActorId(socket);
    if (room.players.some(p => p.socketId === actorId)) return;

    cancelRoomCleanupTimer(room);
    const playerId = generatePlayerId();
    const sessionToken = generateSessionToken();
    const assignedChar = ALL_CHARACTERS[room.players.length % ALL_CHARACTERS.length];
    const newPlayer = {
      socketId: playerId,
      liveSocketId: socket.id,
      sessionToken,
      name: trimmedName || `ชาวเมือง ${room.players.length + 1}`,
      isHost: false,
      isDisconnected: false,
      hasLeftRoom: false,
      disconnectedAt: null,
      lobbyRemoveTimer: null,
      hostTransferTimer: null,
      char: assignedChar,
      charState: createInitialCharState(),
      isAlive: true,
      tryals: [],
      hand: [],
      redPoints: 0,
      redCardsOnTable: [],
      blueCards: [],
      isWitch: false,
      witchRank: null,
      isConfessed: false
    };

    room.players.push(newPlayer);
    bindSocketToPlayer(socket, room, newPlayer);

    socket.emit('joined_room', {
      code,
      playerId,
      sessionToken,
      isHost: false,
      options: room.options
    });
    io.to(code).emit('update_room', buildLobbyPayload(room));
  });

  // รีคอนเนคอัตโนมัติเมื่อเปิดหน้าจอมือถือกลับมา / สลับแอปกลับมา / รีเฟรชหน้าเว็บ
  socket.on('rejoin_room', ({ roomCode, playerId, sessionToken }) => {
    const code = (roomCode || '').toUpperCase().trim();
    const room = rooms[code];
    if (!room) {
      return socket.emit('session_expired', { reason: 'ห้องนี้ถูกปิดไปแล้ว' });
    }
    const player = room.players.find(
      p => p.socketId === playerId && p.sessionToken === sessionToken && !p.hasLeftRoom
    );
    if (!player) {
      return socket.emit('session_expired', { reason: 'ไม่พบที่นั่งเดิมของท่านในห้องนี้' });
    }

    cancelRoomCleanupTimer(room);
    clearPlayerTimers(player);
    const wasDisconnected = Boolean(player.isDisconnected);
    player.isDisconnected = false;
    player.disconnectedAt = null;
    bindSocketToPlayer(socket, room, player);

    socket.emit('joined_room', {
      code: room.code,
      playerId: player.socketId,
      sessionToken: player.sessionToken,
      isHost: room.hostId === player.socketId,
      options: room.options,
      isRejoin: true
    });

    if (wasDisconnected && room.phase !== 'LOBBY' && room.phase !== 'GAMEOVER') {
      broadcastLog(room.code, `📶 **${player.name}** เชื่อมต่อกลับเข้าสู่ศาลแล้ว!`);
    }

    syncRejoinedPlayerState(room, player, socket);
  });

  // ผู้เล่นตั้งใจกดปุ่ม "ออกจากห้อง" ด้วยตนเอง
  socket.on('leave_room', ({ roomCode }) => {
    const code = ((roomCode || socket.roomCode || '') + '').toUpperCase().trim();
    const room = rooms[code];
    const actorId = getActorId(socket);

    socket.playerId = null;
    socket.roomCode = null;
    if (code) socket.leave(code);
    if (actorId) socket.leave(actorId);
    socket.emit('left_room_confirmed');

    if (!room) return;
    const pIdx = room.players.findIndex(p => p.socketId === actorId);
    if (pIdx === -1) return;

    const p = room.players[pIdx];
    clearPlayerTimers(p);
    p.liveSocketId = null;

    if (room.phase === 'LOBBY' || room.phase === 'GAMEOVER') {
      const wasHost = (room.hostId === p.socketId);
      room.players.splice(pIdx, 1);
      if (room.players.length === 0) {
        clearAllRoomTimers(room);
        delete rooms[code];
        return;
      }
      if (wasHost) {
        promoteOnlineHostIfNeeded(room);
      }
      if (room.phase === 'LOBBY') {
        io.to(code).emit('update_room', buildLobbyPayload(room));
      }
      scheduleRoomCleanupIfAllOffline(room);
      return;
    }

    // หากกดออกจากห้องกลางเกม ให้ตัดสิทธิ์ตัวละครนั้นทันทีและโอน Host หากจำเป็น
    p.isDisconnected = true;
    p.hasLeftRoom = true;
    if (room.hostId === p.socketId) {
      promoteOnlineHostIfNeeded(room, 'หัวหน้าห้องเดิมกดออกจากห้อง');
    }
    eliminateDisconnectedPlayer(room, p, "กดออกจากห้องพิจารณาคดี");
    scheduleRoomCleanupIfAllOffline(room);
  });

  // แบบ A: หลังจบเกม หัวหน้าห้องกดปุ่มเดียวพาสมาชิกทุกคนกลับสู่ห้อง Lobby เดิมเพื่อรอเริ่มตาใหม่
  socket.on('return_to_lobby', ({ roomCode }) => {
    const code = (roomCode || '').toUpperCase().trim();
    const room = rooms[code];
    const actorId = getActorId(socket);
    if (!room || room.phase !== 'GAMEOVER') return;
    if (room.hostId !== actorId) return socket.emit('error_msg', 'เฉพาะหัวหน้าห้องเท่านั้นที่สามารถพากลับสู่ล็อบบี้ได้');

    clearAllRoomTimers(room);

    // ตัดเฉพาะคนที่กดออกจากห้องไปแล้ว ส่วนคนที่แค่จอดับชั่วคราวตอนดูผลจบเกมยังเก็บที่นั่งไว้ให้ (และตั้งเวลาตัดอัตโนมัติใน Lobby)
    room.players = room.players.filter(p => !p.hasLeftRoom);
    if (room.players.length === 0) {
      delete rooms[code];
      return;
    }
    if (!room.players.some(p => p.socketId === room.hostId)) {
      promoteOnlineHostIfNeeded(room);
    }

    room.phase = 'LOBBY';
    room.lastGameOverPayload = null;
    room.dawnState = null;
    room.deck = [];
    room.discardPile = [];
    room.gameLog = [];
    room.activePlayerIdx = 0;
    room.blackCatOwnerId = null;
    room.turnActionTaken = null;
    room.nightSubPhase = null;
    room.nightTargetId = null;
    room.gavelTargetId = null;
    room.previousGavelTargetId = null;
    room.confessionRemaining = 0;
    room.conspiracyEndsAt = null;
    room.conspiracyCatOwnerId = null;
    room.conspiracySelections = {};
    room.tryalEffectQueue = [];
    room.activeTryalEffect = null;
    room.afterTryalQueueCallback = null;
    room.drawQueue = [];
    room.gilesDrawTracker = null;
    room.pendingVictimPick = null;
    room.postDrawTurnEnd = false;
    room.titubaEndsAt = null;
    room.awaitingTitubaReorder = null;
    room.pendingCurse = null;

    room.players.forEach((p, idx) => {
      p.isHost = (p.socketId === room.hostId);
      p.char = ALL_CHARACTERS[idx % ALL_CHARACTERS.length];
      p.charState = createInitialCharState();
      p.isAlive = true;
      p.tryals = [];
      p.hand = [];
      p.redPoints = 0;
      p.redCardsOnTable = [];
      p.blueCards = [];
      p.isWitch = false;
      p.witchRank = null;
      p.isConfessed = false;
      if (p.isDisconnected) {
        scheduleLobbyOfflineRemoval(room, p);
      }
    });

    const lobbyPayload = buildLobbyPayload(room);
    io.to(code).emit('returned_to_lobby', lobbyPayload);
    io.to(code).emit('update_room', lobbyPayload);
  });

  // หัวหน้าห้องจัดการเตะผู้เล่นใน Lobby หรือตัดสิทธิ์ผู้เล่นที่ออฟไลน์หายไประหว่างเกม
  socket.on('host_kick_player', ({ roomCode, targetPlayerId }) => {
    const code = (roomCode || '').toUpperCase().trim();
    const room = rooms[code];
    const actorId = getActorId(socket);
    if (!room || room.hostId !== actorId) return;
    if (!targetPlayerId || targetPlayerId === actorId) return;

    const pIdx = room.players.findIndex(p => p.socketId === targetPlayerId);
    if (pIdx === -1) return;
    const target = room.players[pIdx];

    if (room.phase === 'LOBBY') {
      clearPlayerTimers(target);
      io.to(target.socketId).emit('kicked_from_room', { reason: 'หัวหน้าห้องได้นำชื่อท่านออกจากห้องล็อบบี้' });
      if (target.liveSocketId) {
        const tSock = io.sockets.sockets.get(target.liveSocketId);
        if (tSock) {
          tSock.playerId = null;
          tSock.roomCode = null;
          tSock.leave(code);
          tSock.leave(target.socketId);
        }
      }
      room.players.splice(pIdx, 1);
      io.to(code).emit('update_room', buildLobbyPayload(room));
      return;
    }

    if (room.phase !== 'GAMEOVER') {
      if (!target.isDisconnected) {
        return socket.emit('error_msg', 'สามารถตัดสิทธิ์กลางเกมได้เฉพาะผู้เล่นที่ออฟไลน์อยู่เท่านั้น!');
      }
      clearPlayerTimers(target);
      target.hasLeftRoom = true;
      broadcastLog(room.code, `⚖️ หัวหน้าห้องตัดสินใจตัดสิทธิ์ **${target.name}** (เนื่องจากหลุดการเชื่อมต่อ)`);
      eliminateDisconnectedPlayer(room, target, "ถูกตัดสิทธิ์เนื่องจากหลุดการเชื่อมต่อ");
    }
  });

  // หัวหน้าห้องกดข้ามเทิร์น / สุ่มดำเนินการแทนผู้เล่นที่ออฟไลน์ชั่วคราว (โดยไม่ฆ่าตัวละครนั้น)
  socket.on('host_skip_offline_turn', ({ roomCode, targetPlayerId }) => {
    const code = (roomCode || '').toUpperCase().trim();
    const room = rooms[code];
    const actorId = getActorId(socket);
    if (!room || room.hostId !== actorId || room.phase !== 'COURT') return;

    const targetIdx = room.players.findIndex(p => p.socketId === targetPlayerId);
    if (targetIdx === -1) return;
    const target = room.players[targetIdx];
    if (!target || !target.isAlive || !target.isDisconnected) {
      return socket.emit('error_msg', 'ผู้เล่นคนนี้กลับมาออนไลน์แล้ว หรือไม่ได้มีชีวิตอยู่');
    }

    // กรณีค้างรอเลือกเปิดไพ่ไต่สวนของเหยื่อ
    if (room.pendingVictimPick && room.pendingVictimPick.prompted && room.pendingVictimPick.attackerId === target.socketId) {
      const vTarget = room.players.find(pl => pl.socketId === room.pendingVictimPick.targetId);
      room.pendingVictimPick = null;
      if (vTarget && vTarget.isAlive) {
        const unrevIndices = vTarget.tryals.map((t, i) => (t && !t.revealed ? i : -1)).filter(i => i !== -1);
        if (unrevIndices.length > 0) {
          const randIdx = unrevIndices[Math.floor(Math.random() * unrevIndices.length)];
          broadcastLog(room.code, `⏭️ หัวหน้าห้องสั่งสุ่มเปิดการ์ดไต่สวนแทน **${target.name}** (ออฟไลน์)`);
          revealTryalCard(room, vTarget, randIdx, target.socketId, 'ACCUSATION');
          if (checkVictory(room)) return;
          broadcastCourtUpdate(room);
          processNextTryalEffect(room);
          return;
        }
      }
    }

    // กรณีค้างรอเลือกล้างการ์ดสีฟ้า (Curse)
    if (room.pendingCurse && room.pendingCurse.attackerId === target.socketId) {
      room.pendingCurse = null;
    }

    // กรณีค้างรอเรียงสำรับ Tituba
    if (room.awaitingTitubaReorder === target.socketId) {
      clearTimeout(room.titubaTimer);
      room.titubaTimer = null;
      room.awaitingTitubaReorder = null;
    }

    if (room.activePlayerIdx === targetIdx && !room.activeTryalEffect) {
      while (target.hand && target.hand.length > 12) {
        const dropped = target.hand.pop();
        addToDiscard(room, [dropped]);
      }
      broadcastLog(room.code, `⏭️ หัวหน้าห้องสั่งข้ามเทิร์นของ **${target.name}** (ออฟไลน์ชั่วคราว)`);
      passNextTurn(room);
      return;
    }

    broadcastCourtUpdate(room);
  });

  socket.on('update_lobby_options', ({ roomCode, options }) => {
    const code = ((roomCode || socket.roomCode || '') + '').toUpperCase().trim();
    const room = rooms[code];
    const actorId = getActorId(socket);
    if (!room || room.phase !== 'LOBBY' || room.hostId !== actorId) return;
    room.options = {
      ...room.options,
      ...options,
      specialTryals: {
        ...(room.options.specialTryals || {}),
        ...((options && options.specialTryals) || {})
      }
    };
    io.to(code).emit('options_updated', room.options);
    io.to(code).emit('update_room', buildLobbyPayload(room));
  });

  socket.on('start_game', ({ roomCode, options }) => {
    const code = ((roomCode || socket.roomCode || '') + '').toUpperCase().trim();
    const room = rooms[code];
    if (!room) {
      return socket.emit('error_msg', 'ไม่พบห้องนี้ (ห้องอาจถูกปิดไปแล้ว กรุณาสร้างห้องใหม่)');
    }
    const actorId = getActorId(socket);
    if (room.hostId !== actorId) {
      return socket.emit('error_msg', 'เฉพาะหัวหน้าห้องเท่านั้นที่สามารถกดเปิดศาลได้ (กรุณารีเฟรชหน้าเว็บ 1 ครั้ง)');
    }
    if (room.phase !== 'LOBBY') return;
    if (room.players.length < 3) return socket.emit('error_msg', 'ต้องมีผู้เล่นอย่างน้อย 3 คนจึงจะเปิดศาลได้!');

    if (options) {
      room.options = {
        ...room.options,
        ...options,
        specialTryals: {
          ...(room.options.specialTryals || {}),
          ...((options && options.specialTryals) || {})
        }
      };
    }

    clearAllRoomTimers(room);
    room.players.forEach(p => clearPlayerTimers(p));
    room.phase = 'REVEAL';
    room.lastGameOverPayload = null;
    room.dawnState = null;

    // สุ่มตัวละครไม่ซ้ำกันให้ผู้เล่นทุกคนเมื่อเริ่มเกม
    const shuffledChars = shuffleArray([...ALL_CHARACTERS]);
    const initialTryalsList = dealInitialTryals(room.players.length, room.options);
    let baseDeck = getBasePlayableCards();

    room.discardPile = [];
    room.gameLog = [];
    room.blackCatOwnerId = null;
    room.turnActionTaken = null;
    room.nightSubPhase = null;
    room.nightTargetId = null;
    room.gavelTargetId = null;
    room.previousGavelTargetId = null;
    room.conspiracyCatOwnerId = null;
    room.conspiracySelections = {};
    room.tryalEffectQueue = [];
    room.activeTryalEffect = null;
    room.afterTryalQueueCallback = null;
    room.drawQueue = [];
    room.gilesDrawTracker = null;
    room.pendingVictimPick = null;
    room.postDrawTurnEnd = false;
    room.awaitingTitubaReorder = null;
    room.pendingCurse = null;

    let assignedWitches = [];
    room.players.forEach((p, idx) => {
      p.char = shuffledChars[idx % shuffledChars.length];
      p.charState = createInitialCharState();
      p.isAlive = true;
      p.isDisconnected = Boolean(p.isDisconnected);
      p.hasLeftRoom = false;
      p.redPoints = 0;
      p.redCardsOnTable = [];
      p.blueCards = [];
      p.isWitch = false;
      p.witchRank = null;
      p.isConfessed = false;

      p.tryals = initialTryalsList[idx];
      if (p.tryals.some(t => t.type === 'WITCH')) {
        p.isWitch = true;
        assignedWitches.push(p);
      }
      p.hand = [baseDeck.pop(), baseDeck.pop(), baseDeck.pop()];
    });

    assignedWitches.forEach((w, index) => { w.witchRank = index + 1; });
    room.deck = setupDeckWithSpecialCards(baseDeck);

    const enabledSpecials = [];
    if (room.options.specialTryals.charlatan) enabledSpecials.push('Charlatan');
    if (room.options.specialTryals.gravedigger) enabledSpecials.push('Gravedigger');
    if (room.options.specialTryals.inquisitor) enabledSpecials.push('Inquisitor');
    if (room.options.specialTryals.pickpocket) enabledSpecials.push('Pickpocket');

    broadcastLog(room.code, `🏛️ **ศาลเปิดแล้ว!** ผู้เล่น ${room.players.length} คน (โหมดตัวละคร: **${room.options.useCharacterAbilities ? 'เปิด' : 'ปิด'}**, การ์ดพิเศษ: **${enabledSpecials.length > 0 ? enabledSpecials.join(', ') : 'ไม่มี'}**)`);
    room.players.forEach(p => {
      io.to(p.socketId).emit('deal_tryals', { tryals: p.tryals });
    });
    room.dawnTimer = setTimeout(() => {
      if (room.phase === 'REVEAL') runDawnSequence(room);
    }, 3500);
  });

  socket.on('witch_place_black_cat', ({ roomCode, targetSocketId }) => {
    const room = rooms[roomCode];
    if (!room || room.phase !== 'DAWN') return;
    const actorId = getActorId(socket);
    const activeLead = getActiveLeadWitch(room);
    if (!activeLead || actorId !== activeLead.socketId) return;

    const target = room.players.find(p => p.socketId === targetSocketId && p.isAlive);
    if (!target) return;

    // ตรวจสอบ Mary Warren (ไม่ได้รับผลจากการ์ดแมวดำ)
    if (getEffectiveCharId(room, target) === 'mary') {
      return socket.emit('error_msg', `🛡️ ${target.name} (${target.char.th}) ไม่ได้รับผลจากการ์ดแมวดำ กรุณาเลือกผู้เล่นคนอื่น!`);
    }

    clearTimeout(room.dawnTimer);
    room.dawnTimer = null;
    room.dawnState = null;
    room.blackCatOwnerId = targetSocketId;
    target.blueCards.push({ 
      id: 'black_cat', 
      name: "Black Cat (แมวดำ)", 
      type: "BLUE",
      val: 0,
      desc: "ถือตราแมวดำ (ต้องเปิดการ์ดเมื่อเกิด Conspiracy)" 
    });
    
    room.activePlayerIdx = room.players.findIndex(p => p.socketId === targetSocketId);
    room.turnActionTaken = null;
    room.phase = 'COURT';

    broadcastLog(room.code, `🐈‍⬛ แม่มดตัดสินใจวาง **แมวดำ (Black Cat)** หน้าการ์ดของ **${target.name}**!`);
    io.to(room.code).emit('dawn_completed');
    broadcastCourtUpdate(room);
  });

  // จั่วปกติ 2 ใบแล้วจบเทิร์น (ผ่านระบบคิว รองรับ Giles Corey และการคั่นด้วยการ์ดดำ)
  socket.on('action_draw_two', ({ roomCode }) => {
    const room = rooms[roomCode];
    const check = validateActiveCourtTurn(room, socket, { forbidAfterPlay: true });
    if (check.silent) return;
    if (check.err) return socket.emit('error_msg', check.err);
    const { current } = check;

    room.turnActionTaken = 'PLAYED';

    broadcastLog(room.code, `🎴 **${current.name}** เลือกจั่วการ์ด 2 ใบจากสำรับ`);
    room.gilesDrawTracker = { playerId: current.socketId, cards: [] };
    room.postDrawTurnEnd = true;
    enqueueDraws(room, current.socketId, 2, 'NORMAL_DRAW');
    processDrawQueue(room);
  });

  // สกิล Samuel Parris: เปิดดูและเลือกหยิบการ์ด 2 ใบจากกองทิ้งแทนการจั่วปกติ
  socket.on('samuel_request_discard_pile', ({ roomCode }) => {
    const room = rooms[roomCode];
    const check = validateActiveCourtTurn(room, socket, { forbidAfterPlay: true });
    if (check.silent) return;
    if (check.err) return socket.emit('error_msg', check.err);
    const { current } = check;

    if (getEffectiveCharId(room, current) !== 'samuel') return socket.emit('error_msg', 'ท่านไม่ได้ถือความสามารถของ Samuel Parris!');
    if (!current.charState || current.charState.samuelUsesLeft <= 0) return socket.emit('error_msg', 'ท่านใช้ความสามารถของ Samuel Parris ครบ 2 ครั้งไปแล้ว!');

    const eligibleCards = (room.discardPile || [])
      .map((c, idx) => ({ card: c, discardIdx: idx }))
      .filter(item => item.card && item.card.type !== 'BLACK');

    if (eligibleCards.length < 2) {
      return socket.emit('error_msg', 'ในกองทิ้งมีการ์ดปกติ (ที่ไม่ใช่สีดำ) ไม่ถึง 2 ใบ ยังไม่สามารถใช้สกิลได้!');
    }

    socket.emit('prompt_samuel_discard_pick', {
      usesLeft: current.charState.samuelUsesLeft,
      cards: eligibleCards.map(item => ({
        discardIdx: item.discardIdx,
        id: item.card.id,
        name: item.card.name,
        type: item.card.type,
        val: item.card.val,
        desc: item.card.desc
      }))
    });
  });

  socket.on('samuel_confirm_discard_pick', ({ roomCode, selectedDiscardIndices }) => {
    const room = rooms[roomCode];
    const check = validateActiveCourtTurn(room, socket, { forbidAfterPlay: true });
    if (check.silent) return;
    if (check.err) return socket.emit('error_msg', check.err);
    const { current } = check;

    if (getEffectiveCharId(room, current) !== 'samuel' || !current.charState || current.charState.samuelUsesLeft <= 0) return;

    const uniqueIndices = Array.from(new Set(selectedDiscardIndices || [])).map(Number);
    if (uniqueIndices.length !== 2) return socket.emit('error_msg', 'กรุณาเลือกการ์ดให้ครบ 2 ใบ!');

    // ตรวจสอบว่าการ์ดทั้ง 2 ใบมีอยู่จริงและไม่ใช่การ์ดสีดำ
    for (const idx of uniqueIndices) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= room.discardPile.length) {
        return socket.emit('error_msg', 'ตำแหน่งการ์ดในกองทิ้งไม่ถูกต้อง!');
      }
      const c = room.discardPile[idx];
      if (!c || c.type === 'BLACK') return socket.emit('error_msg', 'ไม่สามารถหยิบการ์ดสีดำได้!');
    }

    // เรียงจากมากไปน้อยเพื่อ splice ออกโดยไม่ให้ index เคลื่อน
    uniqueIndices.sort((a, b) => b - a);
    const pickedCards = [];
    uniqueIndices.forEach(idx => {
      pickedCards.push(room.discardPile.splice(idx, 1)[0]);
    });

    current.hand.push(...pickedCards);
    current.charState.samuelUsesLeft -= 1;
    room.turnActionTaken = 'PLAYED';

    broadcastLog(room.code, `♻️ **${current.name}** (Samuel Parris) ใช้สกิลเลือกหยิบการ์ด 2 ใบจากกองทิ้งขึ้นมือแล้วจบเทิร์น! (เหลือ ${current.charState.samuelUsesLeft}/2 ครั้ง)`);
    broadcastCourtUpdate(room);
    passNextTurn(room);
  });

  // สกิล Tituba: เปิดดูและจัดเรียงลำดับการ์ดในกองจั่วภายในเวลา 60 วินาที (1 ครั้งในเกม)
  socket.on('tituba_request_reorder', ({ roomCode }) => {
    const room = rooms[roomCode];
    const check = validateActiveCourtTurn(room, socket, { forbidAfterPlay: true });
    if (check.silent) return;
    if (check.err) return socket.emit('error_msg', check.err);
    const { current } = check;

    if (getEffectiveCharId(room, current) !== 'tituba') return socket.emit('error_msg', 'ท่านไม่ได้ถือความสามารถของ Tituba!');
    if (!current.charState || current.charState.titubaUsesLeft <= 0) return socket.emit('error_msg', 'ท่านใช้ความสามารถของ Tituba ไปแล้วในเกมนี้!');
    if (!room.deck || room.deck.length === 0) return socket.emit('error_msg', 'ไม่มีการ์ดในสำรับจั่ว!');

    current.charState.titubaUsesLeft = 0;
    current.charState.titubaUsedThisTurn = true;
    room.awaitingTitubaReorder = current.socketId;
    room.titubaEndsAt = Date.now() + 60000;

    // ส่งการ์ดเรียงจาก "ใบบนสุดของสำรับ" (ท้ายอาเรย์ room.deck) ไปยัง "ใบล่างสุดของสำรับ" (ต้นอาเรย์ room.deck)
    const deckTopToBottom = [...room.deck].reverse().map((c, idx) => ({
      topOrderIdx: idx,
      id: c.id,
      name: c.name,
      type: c.type,
      val: c.val,
      desc: c.desc
    }));

    broadcastLog(room.code, `🔮 **${current.name}** (Tituba) กำลังใช้ความสามารถจัดเรียงลำดับการ์ดในสำรับจั่ว (เวลา 60 วินาที)...`);
    broadcastCourtUpdate(room);

    socket.emit('prompt_tituba_reorder', {
      duration: 60,
      cards: deckTopToBottom
    });

    clearTimeout(room.titubaTimer);
    room.titubaTimer = setTimeout(() => {
      io.to(current.socketId).emit('tituba_reorder_timeout');
      // สำรองกรณีผู้เล่นหลุดหรือไม่ได้ส่งกลับภายใน 3 วินาทีหลังหมดเวลา เพื่อไม่ให้เกมค้าง
      room.titubaTimer = setTimeout(() => {
        room.titubaTimer = null;
        if (room.awaitingTitubaReorder === current.socketId) {
          room.awaitingTitubaReorder = null;
          room.titubaEndsAt = null;
          broadcastLog(room.code, `⏳ **${current.name}** (Tituba) หมดเวลาจัดเรียงกองจั่ว ใช้ลำดับสำรับเดิมต่อ`);
          broadcastCourtUpdate(room);
        }
      }, 3000);
    }, 60000);
  });

  socket.on('tituba_submit_reorder', ({ roomCode, chosenTopIndices }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || room.phase !== 'COURT') return;
    if (room.awaitingTitubaReorder !== actorId) return;
    const pIdx = room.players.findIndex(p => p.socketId === actorId);
    if (pIdx === -1 || room.activePlayerIdx !== pIdx) return;

    clearTimeout(room.titubaTimer);
    room.titubaTimer = null;
    room.titubaEndsAt = null;
    room.awaitingTitubaReorder = null;

    const currentTopToBottom = [...room.deck].reverse();
    const total = currentTopToBottom.length;
    const validChosen = [];
    const seen = new Set();

    (chosenTopIndices || []).forEach(rawIdx => {
      const idx = Number(rawIdx);
      if (Number.isInteger(idx) && idx >= 0 && idx < total && !seen.has(idx)) {
        seen.add(idx);
        validChosen.push(idx);
      }
    });

    const newTopToBottom = [];
    validChosen.forEach(idx => newTopToBottom.push(currentTopToBottom[idx]));
    for (let i = 0; i < total; i++) {
      if (!seen.has(i)) newTopToBottom.push(currentTopToBottom[i]);
    }

    // แปลงกลับเป็น room.deck (ซึ่ง pop() จากท้ายอาเรย์)
    room.deck = newTopToBottom.reverse();
    const current = room.players[pIdx];
    broadcastLog(room.code, `🔮 **${current.name}** (Tituba) จัดเรียงลำดับการ์ดในสำรับจั่วเสร็จสิ้นแล้ว!`);
    broadcastCourtUpdate(room);
  });

  socket.on('action_discard_card', ({ roomCode, cardIdx }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room) return;
    const p = room.players.find(pl => pl.socketId === actorId);
    if (!p || !p.isAlive || p.hand.length <= 12) return socket.emit('error_msg', 'คุณไม่ได้มีการ์ดเกิน 12 ใบ');
    if (!Number.isInteger(cardIdx) || cardIdx < 0 || cardIdx >= p.hand.length) return;
    if (room.pendingCurse && room.pendingCurse.attackerId === actorId) {
      room.pendingCurse = null;
    }

    const card = p.hand.splice(cardIdx, 1)[0];
    addToDiscard(room, [card]);
    broadcastLog(room.code, `🗑️ **${p.name}** ทิ้งการ์ด 1 ใบ (จัดการการ์ดในมือที่เกิน 12 ใบ)`);
    broadcastCourtUpdate(room);
  });

  socket.on('action_play_card', ({ roomCode, cardIdx, targetSocketId, extraTargetId, playAsWitness }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    const check = validateActiveCourtTurn(room, socket);
    if (check.silent) return;
    if (check.err) return socket.emit('error_msg', check.err);
    const { current } = check;

    if (actorId === targetSocketId) return socket.emit('error_msg', 'ห้ามเล่นการ์ดใส่ตนเองตามกฎข้อที่ 1');

    const card = current.hand[cardIdx];
    const target = room.players.find(p => p.socketId === targetSocketId);
    if (!card || !target || !target.isAlive) return socket.emit('error_msg', 'เป้าหมายไม่ถูกต้องหรือเสียชีวิตแล้ว!');

    // ตรวจสอบเป้าหมายที่ 2 สำหรับการ์ดที่ต้องใช้ผู้เล่น 2 คน (Robbery และ Scapegoat) ก่อนหักการ์ดออกจากมือ
    let dest = null;
    if (card.id === 'robbery' || card.id === 'scapegoat') {
      const otherAliveCount = room.players.filter(p => p.isAlive && p.socketId !== actorId).length;
      if (otherAliveCount < 2) {
        return socket.emit('error_msg', 'ต้องมีผู้เล่นอื่นที่ยังมีชีวิตอย่างน้อย 2 คนจึงจะใช้การ์ดใบนี้ได้!');
      }
      dest = room.players.find(p => p.socketId === extraTargetId);
      if (!dest || !dest.isAlive || dest.socketId === actorId || dest.socketId === target.socketId) {
        return socket.emit('error_msg', 'ผู้เล่นเป้าหมายคนที่สองไม่ถูกต้องหรือเสียชีวิตแล้ว!');
      }
    }

    const currentEffChar = getEffectiveCharId(room, current);
    const targetEffChar = getEffectiveCharId(room, target);

    // ตรวจสอบ Will Griggs เล่น Alibi เสมือน Witness (+7)
    const isWillWitnessPlay = Boolean(card.id === 'alibi' && playAsWitness && currentEffChar === 'will');

    if ((card.type === 'RED' || isWillWitnessPlay) && target.blueCards.some(b => b && b.id === 'piety')) {
      return socket.emit('error_msg', `🛡️ ${target.name} มีการ์ด Piety (พลังศรัทธา) คุ้มกันอยู่ ไม่สามารถลงการ์ดข้อกล่าวหาใส่ได้!`);
    }

    // ตรวจสอบ Mary Warren (ไม่ได้รับผลจาก Matchmaker และ Black Cat)
    if ((card.id === 'matchmaker' || card.id === 'black_cat') && targetEffChar === 'mary') {
      return socket.emit('error_msg', `🛡️ ${target.name} (Mary Warren) ไม่ได้รับผลจากการ์ดแม่สื่อและแมวดำ!`);
    }

    // ตรวจสอบ Sarah Good (การ์ด Robbery และ Arson ไร้ผลและลงกองทิ้ง)
    if (targetEffChar === 'sarah' && (card.id === 'robbery' || card.id === 'arson')) {
      current.hand.splice(cardIdx, 1);
      addToDiscard(room, [card]);
      room.turnActionTaken = 'PLAYED';
      io.to(room.code).emit('animate_card_play', { sourceId: actorId, targetId: target.socketId, card: card });
      broadcastLog(room.code, `🛡️ **${target.name}** (Sarah Good) ปัดเป่าผลของ **${card.name}** ทิ้งลงกองทิ้งทันที!`);
      broadcastCourtUpdate(room);
      return;
    }

    if (card.id === 'stocks' && target.blueCards.some(b => b && b.id === 'stocks')) {
      return socket.emit('error_msg', `🔗 ${target.name} ติดขื่อคา (Stocks) อยู่แล้ว ไม่สามารถวางซ้ำได้!`);
    }

    if (card.id === 'curse') {
      if (target.blueCards.length === 0) {
        current.hand.splice(cardIdx, 1);
        addToDiscard(room, [card]);
        room.turnActionTaken = 'PLAYED';
        broadcastLog(room.code, `📜 **${current.name}** ร่าย **Curse** ใส่ **${target.name}** แต่เป้าหมายไม่มีการ์ดสีฟ้าให้ทำลาย`);
        
        io.to(room.code).emit('animate_card_play', { sourceId: actorId, targetId: target.socketId, card: card });
        if (!checkVictory(room)) broadcastCourtUpdate(room);
        return;
      } else if (target.blueCards.length === 1) {
        const removedBlue = target.blueCards.pop();
        if (removedBlue && removedBlue.id === 'black_cat') {
          room.blackCatOwnerId = null;
        }
        current.hand.splice(cardIdx, 1);
        addToDiscard(room, [card, removedBlue]);
        room.turnActionTaken = 'PLAYED';
        broadcastLog(room.code, `📜 **${current.name}** ร่าย **Curse** ทำลายการ์ด **${removedBlue.name}** ของ **${target.name}** ทิ้งไป!`);
        
        io.to(room.code).emit('animate_card_play', { sourceId: actorId, targetId: target.socketId, card: card });
        if (!checkVictory(room)) broadcastCourtUpdate(room);
        return;
      } else {
        room.pendingCurse = { attackerId: actorId, targetId: target.socketId, cardIdx: cardIdx };
        socket.emit('prompt_curse_select', { targetName: target.name, blueCards: target.blueCards });
        return;
      }
    }

    current.hand.splice(cardIdx, 1);
    room.turnActionTaken = 'PLAYED';
    if (isWillWitnessPlay) {
      broadcastLog(room.code, `👁️ **${current.name}** (Will Griggs) ใช้ความสามารถร่าย **${card.name}** เสมือนเป็นการ์ด **พยาน (+7 ข้อกล่าวหา)** ใส่ **${target.name}**!`);
    } else if (dest) {
      broadcastLog(room.code, `📜 **${current.name}** ร่ายการ์ด **${card.name}** จาก **${target.name}** ไปยัง **${dest.name}**`);
    } else {
      broadcastLog(room.code, `📜 **${current.name}** ร่ายการ์ด **${card.name}** ใส่ **${target.name}**`);
    }
    
    io.to(room.code).emit('animate_card_play', { sourceId: actorId, targetId: target.socketId, card: card });

    if (card.type === 'RED' || isWillWitnessPlay) {
      let addedVal = isWillWitnessPlay ? 7 : card.val;
      if (!isWillWitnessPlay && targetEffChar === 'cotton' && card.id === 'evidence') {
        addedVal = 1;
        broadcastLog(room.code, `✨ **${target.name}** (Cotton Mather) ลดทอนผลของ Evidence เหลือเพียง 1 ข้อกล่าวหา!`);
      }

      target.redCardsOnTable.push({ ...card, _appliedVal: addedVal, _playedAsWitness: isWillWitnessPlay });
      target.redPoints = target.redCardsOnTable.reduce((sum, rc) => sum + (rc._appliedVal || 0), 0);
      const threshold = getAccusationThreshold(room, current, target);
      broadcastLog(room.code, `🔥 ข้อกล่าวหาของ **${target.name}** สะสมเป็น ${target.redPoints}/${threshold} แต้ม`);

      if (target.redPoints >= threshold) {
        triggerAccusationThresholdReached(room, current, target);
        return;
      }
    } else if (card.type === 'GREEN') {
      if (card.id === 'alibi') {
        let pointsToRemove = 3;
        const discardedReds = [];
        while (pointsToRemove > 0 && target.redCardsOnTable.length > 0) {
          let bestIdx = -1;
          let bestVal = -1;
          for (let i = target.redCardsOnTable.length - 1; i >= 0; i--) {
            const rc = target.redCardsOnTable[i];
            const rcVal = rc._appliedVal !== undefined ? rc._appliedVal : ((rc.id === 'evidence' && targetEffChar === 'cotton') ? 1 : (rc._playedAsWitness || rc.id === 'alibi' ? 7 : (rc.val || 1)));
            if (rcVal <= pointsToRemove && rcVal > bestVal) {
              bestVal = rcVal;
              bestIdx = i;
            }
          }
          if (bestIdx !== -1) {
            discardedReds.push(target.redCardsOnTable.splice(bestIdx, 1)[0]);
            pointsToRemove -= bestVal;
          } else {
            const topCard = target.redCardsOnTable[target.redCardsOnTable.length - 1];
            const curVal = topCard._appliedVal !== undefined ? topCard._appliedVal : (topCard._playedAsWitness || topCard.id === 'alibi' ? 7 : (topCard.val || 1));
            topCard._appliedVal = Math.max(0, curVal - pointsToRemove);
            pointsToRemove = 0;
            if (topCard._appliedVal === 0) {
              discardedReds.push(target.redCardsOnTable.pop());
            }
            break;
          }
        }
        target.redPoints = target.redCardsOnTable.reduce((sum, rc) => sum + (rc._appliedVal !== undefined ? rc._appliedVal : (rc.val || 1)), 0);
        addToDiscard(room, [card, ...discardedReds]);
      } else if (card.id === 'arson') {
        addToDiscard(room, target.hand);
        target.hand = [];
        addToDiscard(room, [card]);
      } else if (card.id === 'robbery') {
        if (dest && dest.isAlive) {
          dest.hand.push(...target.hand);
          target.hand = [];
        }
        addToDiscard(room, [card]);
      } else if (card.id === 'scapegoat') {
        if (dest && dest.isAlive && dest.socketId !== target.socketId) {
          const destEffChar = getEffectiveCharId(room, dest);
          const destHasPiety = dest.blueCards.some(b => b && b.id === 'piety') || target.blueCards.some(b => b && b.id === 'piety');

          if (destHasPiety) {
            if (target.redCardsOnTable.length > 0) {
              addToDiscard(room, target.redCardsOnTable);
              broadcastLog(room.code, `🛡️ **${dest.name}** มีการ์ด Piety คุ้มครอง การ์ดข้อกล่าวหาที่ย้ายมาจึงสลายลงกองทิ้ง!`);
            }
          } else {
            target.redCardsOnTable.forEach(rc => {
              let movedVal;
              if (rc._playedAsWitness || rc.id === 'alibi') {
                movedVal = rc._appliedVal !== undefined ? rc._appliedVal : 7;
              } else if (rc.id === 'evidence') {
                movedVal = (destEffChar === 'cotton') ? 1 : 3;
              } else {
                movedVal = rc._appliedVal !== undefined ? rc._appliedVal : (rc.val || 1);
              }
              dest.redCardsOnTable.push({ ...rc, _appliedVal: movedVal });
            });
            dest.redPoints = dest.redCardsOnTable.reduce((sum, rc) => sum + (rc._appliedVal !== undefined ? rc._appliedVal : (rc.val || 1)), 0);
          }

          target.blueCards.forEach(blue => {
            if (!blue) return;
            if ((blue.id === 'matchmaker' || blue.id === 'black_cat') && destEffChar === 'mary') {
              if (blue.id === 'black_cat') room.blackCatOwnerId = null;
              addToDiscard(room, [blue]);
              broadcastLog(room.code, `🛡️ **${dest.name}** (Mary Warren) ไม่ได้รับผลจาก **${blue.name}** การ์ดจึงถูกทิ้งลงกองทิ้ง`);
            } else if (blue.id === 'matchmaker' && dest.blueCards.some(b => b && b.id === 'matchmaker')) {
              addToDiscard(room, [blue]);
            } else if (blue.id === 'stocks' && dest.blueCards.some(b => b && b.id === 'stocks')) {
              addToDiscard(room, [blue]);
            } else if (blue.id === 'piety' && dest.blueCards.some(b => b && b.id === 'piety')) {
              addToDiscard(room, [blue]);
            } else if (blue.id === 'asylum' && dest.blueCards.some(b => b && b.id === 'asylum')) {
              addToDiscard(room, [blue]);
            } else {
              dest.blueCards.push(blue);
              if (blue.id === 'black_cat') {
                room.blackCatOwnerId = dest.socketId;
              }
            }
          });

          target.redPoints = 0;
          target.redCardsOnTable = [];
          target.blueCards = [];

          addToDiscard(room, [card]);

          const destThreshold = getAccusationThreshold(room, current, dest);
          if (dest.redPoints >= destThreshold) {
            triggerAccusationThresholdReached(room, current, dest);
            return;
          }
        } else {
          addToDiscard(room, [card]);
        }
      }
    } else if (card.type === 'BLUE') {
      if (card.id === 'stocks') {
        target.blueCards.push(card);
      } else if (card.id === 'matchmaker' && target.blueCards.some(b => b && b.id === 'matchmaker')) {
        addToDiscard(room, [card]);
        broadcastLog(room.code, `💔 **${target.name}** มีการ์ด Matchmaker อยู่แล้ว การ์ดใบที่ 2 จึงสลายลงกองทิ้งทันที`);
      } else {
        target.blueCards.push(card);
        if (card.id === 'black_cat') {
          room.blackCatOwnerId = target.socketId;
        }
      }
    }

    if (!checkVictory(room)) {
      broadcastCourtUpdate(room);
      ensureActivePlayerAlive(room);
    }
  });

  socket.on('action_resolve_curse', ({ roomCode, blueCardIdx }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || room.phase !== 'COURT' || !room.pendingCurse) return;
    if (room.pendingCurse.attackerId !== actorId) return;

    const attacker = room.players.find(p => p.socketId === actorId);
    const target = room.players.find(p => p.socketId === room.pendingCurse.targetId);
    if (!attacker || !attacker.isAlive || !target || !target.isAlive) {
      room.pendingCurse = null;
      return;
    }
    if (!Number.isInteger(blueCardIdx) || blueCardIdx < 0 || blueCardIdx >= target.blueCards.length) return;

    const curseCard = attacker.hand[room.pendingCurse.cardIdx];
    if (!curseCard || curseCard.id !== 'curse') {
      room.pendingCurse = null;
      return;
    }

    const removedBlue = target.blueCards.splice(blueCardIdx, 1)[0];
    if (removedBlue && removedBlue.id === 'black_cat') {
      room.blackCatOwnerId = null;
    }
    
    attacker.hand.splice(room.pendingCurse.cardIdx, 1);
    addToDiscard(room, [curseCard, removedBlue]);
    
    room.turnActionTaken = 'PLAYED';
    room.pendingCurse = null;

    broadcastLog(room.code, `📜 **${attacker.name}** ร่าย **Curse** เลือกล้างการ์ด **${removedBlue.name}** ของ **${target.name}** ทิ้งไป!`);
    
    io.to(room.code).emit('animate_card_play', { sourceId: attacker.socketId, targetId: target.socketId, card: curseCard });
    
    if (!checkVictory(room)) broadcastCourtUpdate(room);
  });

  socket.on('action_cancel_curse', ({ roomCode }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || !room.pendingCurse) return;
    if (room.pendingCurse.attackerId !== actorId) return;
    room.pendingCurse = null; 
  });

  socket.on('submit_chosen_victim_tryal', ({ roomCode, targetSocketId, tryalIndex }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || !room.pendingVictimPick || !room.pendingVictimPick.prompted) return;
    if (room.pendingVictimPick.attackerId !== actorId || room.pendingVictimPick.targetId !== targetSocketId) return;

    const target = room.players.find(p => p.socketId === targetSocketId);
    if (!target || !target.isAlive || !target.tryals[tryalIndex] || target.tryals[tryalIndex].revealed) return;

    room.pendingVictimPick = null;
    revealTryalCard(room, target, tryalIndex, actorId, 'ACCUSATION');
    if (checkVictory(room)) return;
    broadcastCourtUpdate(room);
    processNextTryalEffect(room);
  });

  socket.on('submit_charlatan_targets', ({ roomCode, targetSocketIds }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || !room.activeTryalEffect || room.activeTryalEffect.type !== 'CHARLATAN') return;
    if (room.activeTryalEffect.actorId !== actorId) return;

    const actor = room.players.find(p => p.socketId === actorId);
    if (!actor) return;

    clearTimeout(room.tryalEffectTimer);
    room.tryalEffectTimer = null;
    resolveCharlatanEffect(room, actor, targetSocketIds);
  });

  socket.on('submit_gravedigger_target', ({ roomCode, targetSocketId, tryalIndex }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || !room.activeTryalEffect || room.activeTryalEffect.type !== 'GRAVEDIGGER') return;
    if (room.activeTryalEffect.actorId !== actorId) return;

    const actor = room.players.find(p => p.socketId === actorId);
    if (!actor) return;

    clearTimeout(room.tryalEffectTimer);
    room.tryalEffectTimer = null;
    resolveGravediggerEffect(room, actor, targetSocketId, tryalIndex, room.activeTryalEffect.killAfter);
  });

  socket.on('submit_inquisitor_target', ({ roomCode, targetSocketId, tryalIndex }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || !room.activeTryalEffect || room.activeTryalEffect.type !== 'INQUISITOR') return;
    if (room.activeTryalEffect.actorId !== actorId) return;

    const actor = room.players.find(p => p.socketId === actorId);
    if (!actor) return;

    clearTimeout(room.tryalEffectTimer);
    room.tryalEffectTimer = null;
    resolveInquisitorEffect(room, actor, targetSocketId, tryalIndex, room.activeTryalEffect.killAfter);
  });

  socket.on('conspiracy_cat_reveal_submit', ({ roomCode, tryalIndex }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || room.phase !== 'CONSPIRACY') return;
    if (room.conspiracyCatOwnerId !== actorId) return;
    const catOwner = room.players.find(p => p.socketId === actorId);
    if (!catOwner || !catOwner.tryals[tryalIndex] || catOwner.tryals[tryalIndex].revealed) return;

    clearTimeout(room.conspiracyTimer);
    room.conspiracyTimer = null;
    room.conspiracyCatOwnerId = null;
    revealTryalCard(room, catOwner, tryalIndex, null, 'CONSPIRACY_CAT');
    broadcastCourtUpdate(room);

    if (checkVictory(room)) return;

    room.afterTryalQueueCallback = 'CONSPIRACY_PICK';
    processNextTryalEffect(room);
  });

  socket.on('submit_conspiracy_pick', ({ roomCode, tryalIndex }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || room.phase !== 'CONSPIRACY' || room.conspiracyCatOwnerId || !room.conspiracyEndsAt) return;

    const alive = room.players.filter(p => p.isAlive);
    const myAliveIdx = alive.findIndex(p => p.socketId === actorId);
    if (myAliveIdx === -1) return;

    // ผู้เล่นทางซ้ายมือบนโต๊ะ 3D (ตามเข็มนาฬิกา: index + 1)
    const leftP = alive[(myAliveIdx + 1) % alive.length];
    if (!leftP || !leftP.tryals[tryalIndex] || leftP.tryals[tryalIndex].revealed) {
      return socket.emit('error_msg', 'การ์ดใบนี้ถูกเปิดแล้ว กรุณาเลือกใบที่ยังคว่ำอยู่!');
    }

    room.conspiracySelections[actorId] = tryalIndex;
    socket.emit('conspiracy_pick_confirmed', { chosenIndex: tryalIndex, leftPlayerName: leftP.name });

    const allPicked = alive.every(ap => room.conspiracySelections[ap.socketId] !== undefined);
    if (allPicked) {
      clearTimeout(room.conspiracyTimer);
      room.conspiracyTimer = null;
      resolveConspiracyPicks(room);
    }
  });

  socket.on('action_finish_turn', ({ roomCode }) => {
    const room = rooms[roomCode];
    const check = validateActiveCourtTurn(room, socket, { requirePlayed: true });
    if (check.silent) return;
    if (check.err) return socket.emit('error_msg', check.err);
    passNextTurn(room);
  });

  socket.on('witch_execute_kill', ({ roomCode, targetSocketId }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || room.phase !== 'NIGHT' || room.nightSubPhase !== 'WITCH') return;
    const sender = room.players.find(p => p.socketId === actorId);
    if (!sender || !sender.isWitch || !sender.isAlive) return;
    const target = room.players.find(p => p.socketId === targetSocketId && p.isAlive);
    if (!target) return socket.emit('error_msg', 'เป้าหมายไม่ถูกต้องหรือเสียชีวิตแล้ว!');

    clearTimeout(room.nightActionTimer);
    room.nightActionTimer = null;

    room.nightTargetId = targetSocketId;
    broadcastLog(room.code, `🗡️ แม่มดได้ลงมติเลือกเหยื่อสังหารในความมืดเรียบร้อยแล้ว!`);
    
    proceedToConstablePhase(room);
  });

  socket.on('constable_place_gavel', ({ roomCode, targetSocketId }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || room.phase !== 'NIGHT' || room.nightSubPhase !== 'CONSTABLE') return;
    const sender = room.players.find(p => p.socketId === actorId);
    if (!hasActiveConstableCard(sender)) return;

    if (targetSocketId === actorId) return socket.emit('error_msg', 'ไม่สามารถวางค้อนคุ้มกันตัวเองได้!');
    if (targetSocketId === room.previousGavelTargetId) return socket.emit('error_msg', 'ไม่สามารถวางค้อนคุ้มกันคนเดิมซ้ำสองคืนติดกันได้!');
    const target = room.players.find(p => p.socketId === targetSocketId && p.isAlive);
    if (!target) return socket.emit('error_msg', 'เป้าหมายไม่ถูกต้องหรือเสียชีวิตแล้ว!');

    clearTimeout(room.nightActionTimer);
    room.nightActionTimer = null;

    room.gavelTargetId = targetSocketId;
    broadcastLog(room.code, `🔨 สายตรวจ (Constable) ได้เลือกวางค้อน Gavel เรียบร้อยแล้ว`);
    socket.emit('constable_gavel_placed');

    startConfessionPhase(room);
  });

  socket.on('constable_skip_gavel', ({ roomCode }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || room.phase !== 'NIGHT' || room.nightSubPhase !== 'CONSTABLE') return;
    const sender = room.players.find(p => p.socketId === actorId);
    if (!hasActiveConstableCard(sender)) return;

    clearTimeout(room.nightActionTimer);
    room.nightActionTimer = null;
    room.gavelTargetId = null;
    broadcastLog(room.code, `🔨 สายตรวจ (Constable) ไม่สามารถวางค้อนคุ้มกันผู้ใดได้ในคืนนี้`);
    socket.emit('constable_gavel_placed');

    startConfessionPhase(room);
  });

  socket.on('player_submit_confession', ({ roomCode, tryalIndex, usePhipsSkill }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || room.phase !== 'CONFESSION') return;
    const p = room.players.find(pl => pl.socketId === actorId);
    if (!p || !p.isAlive || p.isConfessed) return;

    // สกิล William Phips: สารภาพโดยไม่ต้องหงายการ์ดไต่สวน (1 ครั้งในเกม)
    if (usePhipsSkill && getEffectiveCharId(room, p) === 'william' && p.charState && p.charState.phipsUsesLeft > 0) {
      p.charState.phipsUsesLeft = 0;
      p.isConfessed = true;
      broadcastLog(room.code, `🕊️✨ **${p.name}** (William Phips) ใช้ความสามารถพิเศษ สารภาพบาปโดยไม่ต้องหงายการ์ดไต่สวน!`);
      socket.emit('confession_confirmed');
      broadcastCourtUpdate(room);

      const aliveAfter = room.players.filter(pl => pl.isAlive);
      if (aliveAfter.length > 0 && aliveAfter.every(pl => pl.isConfessed)) {
        finishConfessionPhase(room);
      }
      return;
    }

    if (tryalIndex !== undefined && p.tryals[tryalIndex] && !p.tryals[tryalIndex].revealed) {
      p.isConfessed = true;
      broadcastLog(room.code, `🕊️ **${p.name}** ยอมรับการสารภาพบาป และเปิดการ์ดไต่สวนของตนเองเพื่อเอาชีวิตรอด!`);
      revealTryalCard(room, p, tryalIndex, null, 'CONFESSION');
      socket.emit('confession_confirmed');
      if (checkVictory(room)) return;
      broadcastCourtUpdate(room);

      const aliveAfter = room.players.filter(pl => pl.isAlive);
      if (aliveAfter.length > 0 && aliveAfter.every(pl => pl.isConfessed)) {
        finishConfessionPhase(room);
      }
    }
  });

  socket.on('witch_chat_msg', ({ roomCode, text }) => {
    const room = rooms[roomCode];
    const actorId = getActorId(socket);
    if (!room || room.phase !== 'NIGHT') return;
    const sender = room.players.find(p => p.socketId === actorId);
    if (!sender || !sender.isWitch || !sender.isAlive) return;
    room.players.filter(p => p.isWitch && p.isAlive).forEach(w => {
      io.to(w.socketId).emit('witch_chat_received', { senderName: sender.name, rank: sender.witchRank, text });
    });
  });

  socket.on('disconnect', () => {
    if (socket._replaced) return;

    for (const code of Object.keys(rooms)) {
      const room = rooms[code];
      if (!room) continue;

      const pIdx = room.players.findIndex(p =>
        p.liveSocketId === socket.id || (!p.liveSocketId && p.socketId === getActorId(socket))
      );
      if (pIdx === -1) continue;

      const p = room.players[pIdx];
      // ป้องกันกรณี Socket เก่าของมือถือเพิ่งหมดเวลาหลังจากผู้เล่นเชื่อมต่อใหม่ด้วย Socket ใหม่ไปแล้ว
      if (p.liveSocketId && p.liveSocketId !== socket.id) continue;

      p.liveSocketId = null;
      if (p.hasLeftRoom) continue;

      const wasAlreadyDisconnected = Boolean(p.isDisconnected);
      p.isDisconnected = true;
      p.disconnectedAt = Date.now();

      if (room.phase === 'LOBBY') {
        scheduleLobbyOfflineRemoval(room, p);
        scheduleHostTransferIfOffline(room, p);
        io.to(code).emit('update_room', buildLobbyPayload(room));
        scheduleRoomCleanupIfAllOffline(room);
        continue;
      }

      if (room.phase === 'GAMEOVER') {
        scheduleHostTransferIfOffline(room, p);
        scheduleRoomCleanupIfAllOffline(room);
        continue;
      }

      // ระหว่างเกม: ไม่ฆ่าตัวละครอัตโนมัติเมื่อพับจอหรือจอดับ ให้ขึ้นสถานะออฟไลน์รอเชื่อมต่อใหม่
      // (และให้หัวหน้าห้องมีปุ่มข้ามเทิร์น/ตัดสิทธิ์ได้หากผู้เล่นคนนั้นหายไปจริง ๆ)
      if (!wasAlreadyDisconnected) {
        broadcastLog(room.code, `📴 **${p.name}** สัญญาณขาดหายชั่วคราว (พับจอ/ออฟไลน์) — รอเชื่อมต่อกลับเข้าสู่ศาล...`);
      }
      scheduleHostTransferIfOffline(room, p);
      broadcastCourtUpdate(room);
      scheduleRoomCleanupIfAllOffline(room);
    }
  });

});

// จัดการเมื่อผู้เล่นใส่ความเป้าหมายจนครบเกณฑ์เปิดไพ่ไต่สวน (Abigail Williams & Ann Putnam)
function triggerAccusationThresholdReached(room, attacker, target) {
  target.redPoints = 0;
  addToDiscard(room, target.redCardsOnTable);
  target.redCardsOnTable = [];

  const attackerEffChar = getEffectiveCharId(room, attacker);

  // สกิล Abigail Williams: ลบล้างข้อกล่าวหาทั้งหมดที่อยู่หน้าตัวเองลงกองทิ้ง
  if (attackerEffChar === 'abigail' && (attacker.redPoints > 0 || attacker.redCardsOnTable.length > 0)) {
    addToDiscard(room, attacker.redCardsOnTable);
    attacker.redCardsOnTable = [];
    attacker.redPoints = 0;
    broadcastLog(room.code, `✨ **${attacker.name}** (Abigail Williams) ใส่ความสำเร็จ จึงลบล้างข้อกล่าวหาทั้งหมดที่อยู่หน้าตนเองลงกองทิ้ง!`);
  }

  broadcastLog(room.code, `⚖️ ข้อกล่าวหาครบเกณฑ์! การ์ดแดงทั้งหมดถูกทิ้ง และ **${attacker.name}** ได้สิทธิ์เปิดการ์ดไต่สวนของ **${target.name}**`);

  // สกิล Ann Putnam: ก่อนเลือกหงายการ์ด สามารถจั่วการ์ดได้ 2 ใบ และยังอยู่ในตาเล่นต่อ
  if (attackerEffChar === 'ann') {
    broadcastLog(room.code, `✨ **${attacker.name}** (Ann Putnam) ใช้ความสามารถจั่วการ์ด 2 ใบก่อนเลือกเปิดการ์ดไต่สวน และยังอยู่ในเทิร์นเล่นต่อ!`);
    room.pendingVictimPick = { attackerId: attacker.socketId, targetId: target.socketId, prompted: false };
    enqueueDraws(room, attacker.socketId, 2, 'ANN_SKILL');
    processDrawQueue(room);
    return;
  }

  if (target.isAlive && target.tryals.some(t => t && !t.revealed)) {
    room.pendingVictimPick = { attackerId: attacker.socketId, targetId: target.socketId, prompted: true };
    broadcastCourtUpdate(room);
    io.to(attacker.socketId).emit('prompt_pick_victim_tryal', {
      targetSocketId: target.socketId,
      targetName: target.name,
      tryals: target.tryals.map((t, idx) => ({ index: idx, revealed: t.revealed }))
    });
  } else {
    broadcastCourtUpdate(room);
  }
}

function triggerConspiracyEvent(room) {
  room.phase = 'CONSPIRACY';
  room.conspiracyCatOwnerId = null;
  broadcastCourtUpdate(room); 

  const catOwner = room.players.find(p => p.isAlive && p.blueCards.some(b => b && b.id === 'black_cat') && getEffectiveCharId(room, p) !== 'mary');
  if (catOwner && catOwner.tryals.some(t => t && !t.revealed)) {
    room.conspiracyCatOwnerId = catOwner.socketId;
    io.to(catOwner.socketId).emit('prompt_conspiracy_cat_reveal', {
      tryals: catOwner.tryals.map((t, idx) => ({ index: idx, revealed: t.revealed }))
    });

    clearTimeout(room.conspiracyTimer);
    room.conspiracyTimer = setTimeout(() => {
      if (room.phase === 'CONSPIRACY') {
        room.conspiracyCatOwnerId = null;
        if (catOwner.isAlive) {
          const unrevIdx = catOwner.tryals.findIndex(t => t && !t.revealed);
          if (unrevIdx !== -1) {
            broadcastLog(room.code, `⏳ **${catOwner.name}** หมดเวลาเลือก ระบบจึงสุ่มเปิดการ์ดแมวดำให้อัตโนมัติ`);
            revealTryalCard(room, catOwner, unrevIdx, null, 'CONSPIRACY_CAT');
            broadcastCourtUpdate(room);
            if (checkVictory(room)) return;
          }
        }
        room.afterTryalQueueCallback = 'CONSPIRACY_PICK';
        processNextTryalEffect(room);
      }
    }, 15000);
  } else {
    startConspiracyPickPhase(room);
  }
}

function startConspiracyPickPhase(room) {
  if (checkVictory(room)) return;
  room.conspiracyCatOwnerId = null;

  const alive = room.players.filter(p => p.isAlive);
  if (alive.length <= 1) {
    room.phase = 'COURT';
    broadcastCourtUpdate(room);
    processDrawQueue(room);
    return;
  }

  room.conspiracySelections = {};
  const duration = 15;
  room.conspiracyEndsAt = Date.now() + duration * 1000;

  broadcastLog(room.code, `🌀 **เจตนาร้าย (Conspiracy):** ผู้เล่นทุกคนกำลังเลือกหยิบการ์ดไต่สวนที่คว่ำอยู่ 1 ใบจากผู้เล่นทางซ้ายมือ...`);
  broadcastCourtUpdate(room);

  alive.forEach((p, idx) => {
    // ผู้เล่นทางซ้ายมือบนโต๊ะ 3D (index + 1)
    const leftP = alive[(idx + 1) % alive.length];
    const hasUnrevealed = leftP.tryals.some(t => t && !t.revealed);

    if (!hasUnrevealed) {
      room.conspiracySelections[p.socketId] = -1;
    } else {
      io.to(p.socketId).emit('prompt_conspiracy_pick_left', {
        duration,
        leftPlayerName: leftP.name,
        tryals: leftP.tryals.map((t, i) => ({
          index: i,
          revealed: t.revealed,
          type: t.revealed ? t.type : 'UNKNOWN'
        }))
      });
    }
  });

  if (alive.every(ap => room.conspiracySelections[ap.socketId] !== undefined)) {
    resolveConspiracyPicks(room);
    return;
  }

  clearTimeout(room.conspiracyTimer);
  room.conspiracyTimer = setTimeout(() => {
    if (room.phase === 'CONSPIRACY') {
      broadcastLog(room.code, `⏳ หมดเวลาเลือกหยิบการ์ด ระบบสุ่มหยิบการ์ดให้ผู้ที่ยังไม่ได้เลือกอัตโนมัติ`);
      resolveConspiracyPicks(room);
    }
  }, duration * 1000);
}

function resolveConspiracyPicks(room) {
  clearTimeout(room.conspiracyTimer);
  room.conspiracyTimer = null;
  room.conspiracyEndsAt = null;
  room.conspiracyCatOwnerId = null;

  const alive = room.players.filter(p => p.isAlive);
  const shiftedInfo = [];

  alive.forEach((p, idx) => {
    const leftP = alive[(idx + 1) % alive.length];
    let chosenIdx = room.conspiracySelections ? room.conspiracySelections[p.socketId] : undefined;

    if (chosenIdx === undefined || chosenIdx < 0 || !leftP.tryals[chosenIdx] || leftP.tryals[chosenIdx].revealed) {
      const unrevIndices = leftP.tryals
        .map((t, i) => (t && !t.revealed ? i : -1))
        .filter(i => i !== -1);
      if (unrevIndices.length > 0) {
        chosenIdx = unrevIndices[Math.floor(Math.random() * unrevIndices.length)];
      } else {
        chosenIdx = -1;
      }
    }

    if (chosenIdx !== -1 && leftP.tryals[chosenIdx]) {
      shiftedInfo.push({
        to: p,
        from: leftP,
        chosenIdx: chosenIdx,
        card: leftP.tryals[chosenIdx]
      });
    }
  });

  // ดึงการ์ดที่ถูกเพื่อนทางขวามือหยิบออกไป โดยเว้นเป็น slot ว่าง (null) ไว้ที่ตำแหน่งเดิม เพื่อไม่ให้ใบอื่นเลื่อนตำแหน่ง
  shiftedInfo.forEach(s => {
    const idxInFrom = (s.from.tryals[s.chosenIdx] === s.card)
      ? s.chosenIdx
      : s.from.tryals.indexOf(s.card);
    if (idxInFrom !== -1) {
      s.from.tryals[idxInFrom] = null;
    }
  });

  // นำการ์ดที่ได้จากเพื่อนทางซ้ายมือ วางเสียบแทนลงใน slot ว่างที่ถูกเพื่อนอีกคนหยิบออกไป (ไม่ต่อท้ายขวาสุด)
  shiftedInfo.forEach(s => {
    const emptySlotIdx = s.to.tryals.findIndex(t => t === null);
    let placedSlotIdx;
    if (emptySlotIdx !== -1) {
      s.to.tryals[emptySlotIdx] = s.card;
      placedSlotIdx = emptySlotIdx;
    } else {
      s.to.tryals.push(s.card);
      placedSlotIdx = s.to.tryals.length - 1;
    }

    if (s.card.type === 'WITCH') {
      s.to.isWitch = true;
      if (!s.to.witchRank) s.to.witchRank = getNextWitchRank(room);
    }
    io.to(s.to.socketId).emit('conspiracy_inspect_received_card', {
      fromPlayerName: s.from.name,
      cardType: s.card.type,
      slotIndex: placedSlotIdx
    });
  });

  // ป้องกันกรณีพิเศษที่มี slot ว่างตกค้าง (เช่น ผู้เล่นซ้ายมือไม่มีการ์ดคว่ำเหลือให้หยิบ) ไม่ให้มีค่า null ค้างในอาเรย์
  alive.forEach(p => {
    if (p.tryals.some(t => t === null)) {
      p.tryals = p.tryals.filter(t => t !== null);
    }
  });

  room.conspiracySelections = {};
  broadcastCourtUpdate(room);

  room.conspiracyTimer = setTimeout(() => {
    if (room.phase !== 'CONSPIRACY') return;
    room.phase = 'COURT';
    broadcastLog(room.code, `✓ เหตุการณ์ Conspiracy เสร็จสิ้น กลับเข้าสู่การพิจารณาคดี`);
    broadcastCourtUpdate(room);
    // จั่วการ์ดที่ค้างอยู่ในคิวต่อให้ครบ (เช่น แอนน์ พุตแนม, รีเบคก้า เนิร์ส หรือคนที่จั่วเจอ Conspiracy)
    processDrawQueue(room);
  }, 4000);
}

function handleNight(room) {
  room.phase = 'NIGHT';
  room.nightSubPhase = 'WITCH';
  room.nightTargetId = null;
  room.previousGavelTargetId = room.gavelTargetId;
  room.gavelTargetId = null;
  room.players.forEach(p => p.isConfessed = false);

  broadcastCourtUpdate(room);
  broadcastNightState(room);

  clearTimeout(room.nightActionTimer);
  room.nightActionTimer = setTimeout(() => {
    if (room.phase === 'NIGHT' && room.nightSubPhase === 'WITCH') {
      broadcastLog(room.code, `⏳ แม่มดปรึกษากันนานเกินไป! (ข้ามการลอบสังหาร)`);
      proceedToConstablePhase(room);
    }
  }, 20000); 
}

function proceedToConstablePhase(room) {
  room.nightSubPhase = 'CONSTABLE';
  
  // เฉพาะสายตรวจที่ยังมีชีวิตอยู่และมีการ์ด CONSTABLE ที่ยังคว่ำอยู่เท่านั้นที่วางค้อนคุ้มกันได้ (หากถูกหงายแล้วจะหมดสิทธิ์ตามกฎ Salem 1692)
  const hasAliveConstable = room.players.some(p => hasActiveConstableCard(p));

  if (hasAliveConstable) {
    broadcastLog(room.code, `🔨 สายตรวจกำลังลืมตาเพื่อปกป้องชาวเมือง...`);
    broadcastNightState(room);

    clearTimeout(room.nightActionTimer);
    room.nightActionTimer = setTimeout(() => {
      if (room.phase === 'NIGHT' && room.nightSubPhase === 'CONSTABLE') {
        broadcastLog(room.code, `⏳ สายตรวจหลับลึกหรือหายตัวไป... (หมดเวลาวางค้อน)`);
        startConfessionPhase(room);
      }
    }, 15000); 
  } else {
    startConfessionPhase(room); 
  }
}

function broadcastNightState(room) {
  const alivePlayers = room.players.filter(p => p.isAlive).map(p => ({ 
    socketId: p.socketId, 
    name: p.name,
    hasAsylum: p.blueCards.some(b => b && b.id === 'asylum') 
  }));

  room.players.forEach(p => {
    const isConstable = hasActiveConstableCard(p);
    io.to(p.socketId).emit('night_sync', {
      subPhase: room.nightSubPhase,
      isWitch: p.isWitch,
      isConstable: isConstable,
      isAlive: p.isAlive,
      witchRank: p.witchRank,
      alivePlayers,
      previousGavelId: room.previousGavelTargetId 
    });
  });
}

function finishConfessionPhase(room) {
  if (!room || room.phase !== 'CONFESSION') return;
  if (room.confessionCountdownTimer) {
    clearInterval(room.confessionCountdownTimer);
    room.confessionCountdownTimer = null;
  }
  room.confessionRemaining = 0;
  if (checkVictory(room)) return;
  if (room.activeTryalEffect || (room.tryalEffectQueue && room.tryalEffectQueue.length > 0)) {
    room.afterTryalQueueCallback = 'RESOLVE_NIGHT';
    processNextTryalEffect(room);
  } else {
    resolveNightActions(room);
  }
}

function startConfessionPhase(room) {
  room.phase = 'CONFESSION';
  let countdown = 10;
  room.confessionRemaining = countdown;

  broadcastCourtUpdate(room); 
  broadcastLog(room.code, `🕯️ **ช่วงเวลาสารภาพบาป (The Confession)!** ผู้เล่นทุกคนมีเวลา 10 วินาทีเพื่อสารภาพบาป`);
  io.to(room.code).emit('confession_phase_started', { duration: countdown });

  if (room.confessionCountdownTimer) clearInterval(room.confessionCountdownTimer);
  room.confessionCountdownTimer = setInterval(() => {
    countdown--;
    room.confessionRemaining = Math.max(0, countdown);
    if (countdown <= 0) {
      finishConfessionPhase(room);
    }
  }, 1000);
}

function resolveNightActions(room) {
  if (room.nightTargetId) {
    const victim = room.players.find(p => p.socketId === room.nightTargetId);
    if (victim && victim.isAlive) {
      const isAsylum = victim.blueCards.some(b => b && b.id === 'asylum');
      const isGavel = (room.gavelTargetId === victim.socketId);
      const isConfessed = victim.isConfessed;

      if (isConfessed) {
        broadcastLog(room.code, `🕊️ **${victim.name}** รอดชีวิตจากการถูกลอบสังหาร เพราะได้สารภาพบาปไปแล้ว!`);
      } else if (isGavel) {
        broadcastLog(room.code, `🔨 **${victim.name}** รอดชีวิตเพราะมีค้อน Gavel ของมือปราบคุ้มกันอยู่!`);
      } else if (isAsylum) {
        broadcastLog(room.code, `🏥 **${victim.name}** รอดชีวิตเพราะซ่อนตัวอยู่ใน Asylum!`);
      } else {
        killPlayer(room, victim, "ถูกลอบสังหารในคืนรัตติกาล");
      }
    }
  }

  broadcastLog(room.code, `🔄 เช้าวันใหม่มาถึง! นำการ์ดกองทิ้งมาสับใหม่ โดยสอดการ์ด Night ไว้ใต้สุด`);

  const hadCatInDiscard = room.discardPile.some(c => c && c.id === 'black_cat');
  if (hadCatInDiscard) {
    broadcastLog(room.code, `🐈‍⬛ **Black Cat** (แมวดำ) ได้กระโดดออกจากกองทิ้ง สับสุ่มกลับเข้าไปซ่อนตัวในกองจั่วอีกครั้ง!`);
  }

  // รวมการ์ดปกติทั้งหมดในกองทิ้งและสำรับที่เหลือเข้าด้วยกันแล้วสับแบบสุ่มจริง (Fisher-Yates)
  const hadConspiracyInDeckOrDiscard =
    room.deck.some(c => c && c.id === 'conspiracy') ||
    room.discardPile.some(c => c && c.id === 'conspiracy');

  let combinedPlayable = [
    ...room.discardPile.filter(c => c && c.id !== 'night' && c.id !== 'conspiracy'),
    ...room.deck.filter(c => c && c.id !== 'night' && c.id !== 'conspiracy')
  ];
  shuffleArray(combinedPlayable);

  if (hadConspiracyInDeckOrDiscard || combinedPlayable.length > 0) {
    const mid = Math.floor(combinedPlayable.length / 2);
    combinedPlayable.splice(mid, 0, { id: 'conspiracy', name: "Conspiracy (เจตนาร้าย)", type: "BLACK", desc: "เปิดการ์ดแมวดำ และสลับการ์ดเวียนซ้าย" });
  }
  combinedPlayable.unshift({ id: 'night', name: "Night (รัตติกาล)", type: "BLACK", desc: "ค่ำคืนล่าสังหารและวางค้อนคุ้มกัน" });

  room.deck = combinedPlayable;
  room.discardPile = [];
  room.phase = 'COURT';

  io.to(room.code).emit('night_ended');
  if (checkVictory(room)) return;
  broadcastCourtUpdate(room);

  // หากมีคิวจั่วการ์ดหรือเปิดไพ่ค้างอยู่จากก่อนเข้า Night ให้ประมวลผลต่อ
  if ((room.drawQueue && room.drawQueue.length > 0) || room.pendingVictimPick) {
    processDrawQueue(room);
  } else {
    room.postDrawTurnEnd = false;
    passNextTurn(room);
  }
}

// เปิดการ์ดไต่สวน พร้อมตรวจสอบสกิล Rebecca Nurse และการเปิดการ์ดพิเศษ 4 ใบ
function revealTryalCard(room, target, tryalIdx, revealerSocketId, source = 'ACCUSATION') {
  const card = target.tryals[tryalIdx];
  if (!card || card.revealed) return;
  card.revealed = true;
  broadcastLog(room.code, `📜 การ์ดไต่สวนของ **${target.name}** ถูกเปิดเผย: **${card.type}**!`);

  // สกิล Rebecca Nurse: ทุกครั้งที่มีการหงายการ์ดไต่สวนของผู้เล่นอื่น (ไม่นับการตายหรือสารภาพบาป) ได้จั่วการ์ด 1 ใบ
  if (source !== 'CONFESSION') {
    room.players.forEach(p => {
      if (p.isAlive && p.socketId !== target.socketId && getEffectiveCharId(room, p) === 'rebecca') {
        enqueueDraws(room, p.socketId, 1, 'REBECCA_SKILL');
      }
    });
  }

  if (card.type === 'WITCH') {
    killPlayer(room, target, "ถูกเปิดโปงว่าเป็นแม่มด");
    return;
  }

  if (card.type === 'CONSTABLE') {
    broadcastLog(room.code, `🔨 การ์ด **Constable (สายตรวจ)** ถูกเปิดเผยแล้ว! บทบาทสายตรวจจะไม่สามารถวางค้อนคุ้มกันในคืนรัตติกาลได้อีก (เว้นแต่การ์ดจะถูกคว่ำกลับ)`);
  }

  const isLastCard = target.tryals.every(t => t && t.revealed);

  if (card.type === 'PICKPOCKET') {
    if (revealerSocketId && revealerSocketId !== target.socketId) {
      const revealer = room.players.find(p => p.socketId === revealerSocketId);
      if (revealer && revealer.hand && revealer.hand.length > 0) {
        const stolenCount = revealer.hand.length;
        target.hand.push(...revealer.hand);
        revealer.hand = [];
        broadcastLog(room.code, `🧤 **Pickpocket!** **${target.name}** ฉกการ์ดบนมือทั้งหมด (${stolenCount} ใบ) ของ **${revealer.name}** มาไว้ในมือทันที! (Sarah Good ป้องกันไม่ได้)`);
      } else if (revealer) {
        broadcastLog(room.code, `🧤 **Pickpocket!** **${target.name}** พยายามล้วงกระเป๋า **${revealer.name}** แต่ไม่มีการ์ดในมือให้ขโมย!`);
      }
    } else {
      broadcastLog(room.code, `🧤 **${target.name}** เปิดพบ **Pickpocket** ด้วยตนเอง จึงไม่มีผู้ใดถูกล้วงกระเป๋า`);
    }

    if (isLastCard) {
      killPlayer(room, target, "การ์ดไต่สวนถูกเปิดจนหมดสิ้น");
    }
    return;
  }

  if (card.type === 'CHARLATAN') {
    room.tryalEffectQueue.push({
      type: 'CHARLATAN',
      actorId: target.socketId,
      killAfter: isLastCard
    });
    return;
  }

  if (card.type === 'GRAVEDIGGER') {
    room.tryalEffectQueue.push({
      type: 'GRAVEDIGGER',
      actorId: target.socketId,
      killAfter: isLastCard
    });
    return;
  }

  if (card.type === 'INQUISITOR') {
    room.tryalEffectQueue.push({
      type: 'INQUISITOR',
      actorId: target.socketId,
      killAfter: isLastCard
    });
    return;
  }

  if (isLastCard) {
    killPlayer(room, target, "การ์ดไต่สวนถูกเปิดจนหมดสิ้น");
  }
}

function processNextTryalEffect(room) {
  if (checkVictory(room)) return;
  if (room.activeTryalEffect) return;

  if (!room.tryalEffectQueue || room.tryalEffectQueue.length === 0) {
    if (room.afterTryalQueueCallback === 'CONSPIRACY_PICK') {
      room.afterTryalQueueCallback = null;
      startConspiracyPickPhase(room);
      return;
    }
    if (room.afterTryalQueueCallback === 'RESOLVE_NIGHT') {
      room.afterTryalQueueCallback = null;
      resolveNightActions(room);
      return;
    }
    // ประมวลผลคิวจั่วการ์ดที่อาจเกิดจากสกิล Rebecca Nurse
    if (room.drawQueue && room.drawQueue.length > 0 && room.phase === 'COURT') {
      processDrawQueue(room);
      return;
    }
    broadcastCourtUpdate(room);
    ensureActivePlayerAlive(room);
    return;
  }

  const effect = room.tryalEffectQueue.shift();
  const actor = room.players.find(p => p.socketId === effect.actorId);
  if (!actor) return processNextTryalEffect(room);

  if (effect.type === 'CHARLATAN') {
    const eligible = room.players.filter(p => p.isAlive && p.tryals.some(t => t && !t.revealed));
    if (eligible.length < 2) {
      broadcastLog(room.code, `🎭 มีผู้เล่นที่เหลือการ์ดคว่ำไม่เพียงพอสำหรับความสามารถ **Charlatan**`);
      if (effect.killAfter && actor.isAlive && actor.tryals.every(t => t && t.revealed)) {
        killPlayer(room, actor, "การ์ดไต่สวนถูกเปิดจนหมดสิ้น");
      }
      broadcastCourtUpdate(room);
      return processNextTryalEffect(room);
    }

    const requiredCount = Math.min(3, eligible.length);
    room.activeTryalEffect = { ...effect, requiredCount };
    broadcastCourtUpdate(room);

    broadcastLog(room.code, `🎭 รอ **${actor.name}** ใช้ความสามารถ **Charlatan** เลือกผู้เล่น ${requiredCount} คนเพื่อนำการ์ดไต่สวนมาสับและแจกคืน...`);
    io.to(actor.socketId).emit('prompt_charlatan_select', {
      requiredCount,
      players: eligible.map(p => ({ socketId: p.socketId, name: p.name }))
    });

    clearTimeout(room.tryalEffectTimer);
    room.tryalEffectTimer = setTimeout(() => {
      if (room.activeTryalEffect && room.activeTryalEffect.type === 'CHARLATAN') {
        const autoIds = eligible.slice(0, requiredCount).map(p => p.socketId);
        broadcastLog(room.code, `⏳ **${actor.name}** หมดเวลาเลือก ระบบจึงสุ่มเลือกเป้าหมาย Charlatan ให้อัตโนมัติ`);
        resolveCharlatanEffect(room, actor, autoIds);
      }
    }, 20000);
    return;
  }

  if (effect.type === 'GRAVEDIGGER') {
    const eligible = room.players.filter(p => {
      if (p.socketId === actor.socketId) return false;
      if (p.hasLeftRoom) return false; // ห้ามชุบชีวิตผู้เล่นที่กดออกจากห้องหรือถูกตัดสิทธิ์ไปแล้ว (แต่หากแค่จอมือถือดับยังชุบได้)
      const hasRevNonWitch = p.tryals.some(t => t && t.revealed && t.type !== 'WITCH');
      if (!hasRevNonWitch) return false;
      if (p.isAlive) return true;
      return !p.isWitch;
    });

    if (eligible.length === 0) {
      broadcastLog(room.code, `⛏️ ไม่มีผู้เล่นอื่นที่สามารถใช้ความสามารถ **Gravedigger** คว่ำการ์ดให้ได้`);
      if (effect.killAfter && actor.isAlive && actor.tryals.every(t => t && t.revealed)) {
        killPlayer(room, actor, "การ์ดไต่สวนถูกเปิดจนหมดสิ้น");
      }
      broadcastCourtUpdate(room);
      return processNextTryalEffect(room);
    }

    room.activeTryalEffect = effect;
    broadcastCourtUpdate(room);
    broadcastLog(room.code, `⛏️ รอ **${actor.name}** ใช้ความสามารถ **Gravedigger** เลือกคว่ำการ์ดไต่สวนที่หงายแล้วของผู้เล่นอื่น 1 ใบ...`);
    io.to(actor.socketId).emit('prompt_gravedigger_select', {
      players: eligible.map(p => ({
        socketId: p.socketId,
        name: p.name,
        isAlive: p.isAlive,
        tryals: p.tryals.map((t, idx) => ({
          index: idx,
          revealed: t.revealed,
          type: t.revealed ? t.type : 'UNKNOWN'
        }))
      }))
    });

    clearTimeout(room.tryalEffectTimer);
    room.tryalEffectTimer = setTimeout(() => {
      if (room.activeTryalEffect && room.activeTryalEffect.type === 'GRAVEDIGGER') {
        const randP = eligible[0];
        const revIdx = randP.tryals.findIndex(t => t && t.revealed && t.type !== 'WITCH');
        broadcastLog(room.code, `⏳ **${actor.name}** หมดเวลาเลือก ระบบสุ่มใช้ความสามารถ Gravedigger ให้อัตโนมัติ`);
        resolveGravediggerEffect(room, actor, randP.socketId, revIdx, effect.killAfter);
      }
    }, 20000);
    return;
  }

  if (effect.type === 'INQUISITOR') {
    const eligible = room.players.filter(p => p.isAlive && p.socketId !== actor.socketId && p.tryals.some(t => t && !t.revealed));
    if (eligible.length === 0) {
      broadcastLog(room.code, `🔍 ไม่มีผู้เล่นอื่นที่เหลือการ์ดคว่ำให้ **Inquisitor** เปิดเผยได้`);
      if (effect.killAfter && actor.isAlive && actor.tryals.every(t => t && t.revealed)) {
        killPlayer(room, actor, "การ์ดไต่สวนถูกเปิดจนหมดสิ้น");
      }
      broadcastCourtUpdate(room);
      return processNextTryalEffect(room);
    }

    room.activeTryalEffect = effect;
    broadcastCourtUpdate(room);
    broadcastLog(room.code, `🔍 รอ **${actor.name}** ใช้ความสามารถ **Inquisitor** เลือกเปิดการ์ดไต่สวนของใครก็ได้ 1 ใบทันที!`);
    io.to(actor.socketId).emit('prompt_inquisitor_select', {
      players: eligible.map(p => ({
        socketId: p.socketId,
        name: p.name,
        tryals: p.tryals.map((t, idx) => ({
          index: idx,
          revealed: t.revealed,
          type: t.revealed ? t.type : 'UNKNOWN'
        }))
      }))
    });

    clearTimeout(room.tryalEffectTimer);
    room.tryalEffectTimer = setTimeout(() => {
      if (room.activeTryalEffect && room.activeTryalEffect.type === 'INQUISITOR') {
        const randP = eligible[0];
        const unrevIdx = randP.tryals.findIndex(t => t && !t.revealed);
        broadcastLog(room.code, `⏳ **${actor.name}** หมดเวลาเลือก ระบบสุ่มใช้ความสามารถ Inquisitor ให้อัตโนมัติ`);
        resolveInquisitorEffect(room, actor, randP.socketId, unrevIdx, effect.killAfter);
      }
    }, 20000);
    return;
  }
}

function resolveCharlatanEffect(room, actor, targetSocketIds) {
  const reqCount = room.activeTryalEffect ? room.activeTryalEffect.requiredCount : 3;
  const killAfter = room.activeTryalEffect ? room.activeTryalEffect.killAfter : false;
  const uniqueIds = Array.from(new Set(targetSocketIds || []));
  const chosenPlayers = uniqueIds
    .map(id => room.players.find(p => p.socketId === id && p.isAlive && p.tryals.some(t => t && !t.revealed)))
    .filter(Boolean)
    .slice(0, reqCount);

  if (chosenPlayers.length < reqCount) {
    return;
  }

  const extractedSlots = [];
  const extractedCards = [];
  chosenPlayers.forEach(p => {
    const unrevIndices = p.tryals.map((t, i) => (t && !t.revealed ? i : -1)).filter(i => i !== -1);
    const randIdx = unrevIndices[Math.floor(Math.random() * unrevIndices.length)];
    extractedCards.push(p.tryals[randIdx]);
    p.tryals[randIdx] = null;
    extractedSlots.push({ player: p, slotIdx: randIdx });
  });

  shuffleArray(extractedCards);

  extractedSlots.forEach(({ player: p, slotIdx }) => {
    const newCard = extractedCards.pop();
    p.tryals[slotIdx] = newCard;
    if (newCard.type === 'WITCH') {
      p.isWitch = true;
      if (!p.witchRank) p.witchRank = getNextWitchRank(room);
    }
    io.to(p.socketId).emit('conspiracy_inspect_received_card', {
      fromPlayerName: `การสับไพ่ Charlatan (${actor.name})`,
      cardType: newCard.type,
      slotIndex: slotIdx
    });
  });

  broadcastLog(room.code, `🎭 **${actor.name}** (Charlatan) นำการ์ดไต่สวนที่คว่ำอยู่ของ **${chosenPlayers.map(p => p.name).join(', ')}** คนละ 1 ใบมาสับรวมกันแล้วแจกคืนเรียบร้อย!`);
  room.activeTryalEffect = null;

  if (killAfter && actor.isAlive && actor.tryals.every(t => t && t.revealed)) {
    killPlayer(room, actor, "การ์ดไต่สวนถูกเปิดจนหมดสิ้น (หลังใช้ความสามารถ Charlatan)");
  }

  broadcastCourtUpdate(room);
  processNextTryalEffect(room);
}

function resolveGravediggerEffect(room, actor, targetSocketId, tryalIndex, killAfter) {
  const target = room.players.find(p => p.socketId === targetSocketId);
  if (!target || target.hasLeftRoom || target.socketId === actor.socketId) return;
  if (!target.tryals[tryalIndex] || !target.tryals[tryalIndex].revealed || target.tryals[tryalIndex].type === 'WITCH') return;
  if (!target.isAlive && target.isWitch) return;

  const wasDead = !target.isAlive;
  target.tryals[tryalIndex].revealed = false;

  if (wasDead) {
    target.isAlive = true;
    target.isConfessed = false;
    target.redPoints = 0;
    target.redCardsOnTable = [];
    broadcastLog(room.code, `⛏️✨ **ปาฏิหาริย์สัปเหร่อ!** **${actor.name}** (Gravedigger) เลือกคว่ำการ์ดไต่สวนให้ **${target.name}** และชุบชีวิตกลับเข้าสู่ศาลอีกครั้ง!`);
  } else {
    broadcastLog(room.code, `⛏️ **${actor.name}** (Gravedigger) เลือกคว่ำการ์ดไต่สวนที่หงายแล้วของ **${target.name}** กลับลงไป 1 ใบ และนำการ์ดที่คว่ำอยู่ทั้งหมดมาสับวางใหม่!`);
  }

  const unrevCards = target.tryals.filter(t => !t.revealed);
  shuffleArray(unrevCards);
  let uIdx = 0;
  target.tryals = target.tryals.map(t => (t.revealed ? t : unrevCards[uIdx++]));

  room.activeTryalEffect = null;

  if (killAfter && actor.isAlive && actor.tryals.every(t => t && t.revealed)) {
    killPlayer(room, actor, "การ์ดไต่สวนถูกเปิดจนหมดสิ้น (หลังใช้ความสามารถ Gravedigger)");
  }

  broadcastCourtUpdate(room);
  processNextTryalEffect(room);
}

function resolveInquisitorEffect(room, actor, targetSocketId, tryalIndex, killAfter) {
  const target = room.players.find(p => p.socketId === targetSocketId);
  if (!target || !target.isAlive || target.socketId === actor.socketId) return;
  if (!target.tryals[tryalIndex] || target.tryals[tryalIndex].revealed) return;

  room.activeTryalEffect = null;
  broadcastLog(room.code, `🔍 **${actor.name}** (Inquisitor) ใช้อำนาจผู้สอบสวนสั่งเปิดการ์ดไต่สวนใบที่ ${tryalIndex + 1} ของ **${target.name}** ทันที!`);

  revealTryalCard(room, target, tryalIndex, actor.socketId, 'INQUISITOR');
  if (checkVictory(room)) return;

  if (killAfter && actor.isAlive && actor.tryals.every(t => t && t.revealed)) {
    killPlayer(room, actor, "การ์ดไต่สวนถูกเปิดจนหมดสิ้น (หลังใช้ความสามารถ Inquisitor)");
  }

  broadcastCourtUpdate(room);
  processNextTryalEffect(room);
}

// จัดการเมื่อผู้เล่นเสียชีวิต พร้อมตรวจสอบสกิล John Proctor และ Matchmaker
function killPlayer(room, victim, reason) {
  if (!victim.isAlive) return; 
  const victimWasMary = (getEffectiveCharId(room, victim) === 'mary');
  victim.isAlive = false;
  victim.tryals.forEach(t => { if (t) t.revealed = true; });
  
  const hadMatchmaker = !victimWasMary && victim.blueCards.some(b => b && b.id === 'matchmaker');
  const hadBlackCat = victim.blueCards.some(b => b && b.id === 'black_cat');
  if (hadBlackCat && room.blackCatOwnerId === victim.socketId) {
    room.blackCatOwnerId = null;
  }

  addToDiscard(room, victim.redCardsOnTable || []);
  victim.redCardsOnTable = [];
  victim.redPoints = 0;

  // สกิล John Proctor: เมื่อมีผู้เล่นตาย จะได้รับการ์ดสีน้ำเงินที่อยู่ด้านหน้าและการ์ดบนมือทั้งหมดของผู้เล่นคนนั้นขึ้นมือ
  const johnPlayers = room.players
    .filter(p => p.isAlive && p.socketId !== victim.socketId && getEffectiveCharId(room, p) === 'john')
    .sort((a, b) => (a.char && a.char.id === 'john' ? -1 : 1) - (b.char && b.char.id === 'john' ? -1 : 1));

  if (johnPlayers.length > 0) {
    const matchmakersToDiscard = victim.blueCards.filter(b => b && b.id === 'matchmaker');
    const transferableBlues = victim.blueCards
      .filter(b => b && b.id !== 'matchmaker')
      .map(b => ({ ...b, type: 'BLUE', val: 0 }));
    const lootCards = [...(victim.hand || []), ...transferableBlues];

    addToDiscard(room, matchmakersToDiscard);
    if (lootCards.length > 0) {
      const receivedCounts = new Map();
      lootCards.forEach((c, idx) => {
        const receiver = johnPlayers[idx % johnPlayers.length];
        receiver.hand.push(c);
        receivedCounts.set(receiver, (receivedCounts.get(receiver) || 0) + 1);
      });
      receivedCounts.forEach((cnt, receiver) => {
        broadcastLog(room.code, `✨ **${receiver.name}** (John Proctor) ได้รับการ์ดมรดก (${cnt} ใบ) ของ **${victim.name}** ขึ้นมือ!`);
      });
    }
  } else {
    addToDiscard(room, [...victim.hand, ...victim.blueCards]);
  }

  victim.hand = [];
  victim.blueCards = [];
  broadcastLog(room.code, `⚰️ **${victim.name}** เสียชีวิตแล้ว! (${reason})`);

  if (hadMatchmaker) {
    const lovers = room.players.filter(p => p.isAlive && p.blueCards.some(b => b && b.id === 'matchmaker'));
    lovers.forEach(lover => {
      if (getEffectiveCharId(room, lover) === 'mary') {
        const mmCards = lover.blueCards.filter(b => b && b.id === 'matchmaker');
        lover.blueCards = lover.blueCards.filter(b => !b || b.id !== 'matchmaker');
        addToDiscard(room, mmCards);
        broadcastLog(room.code, `🛡️ **${lover.name}** (Mary Warren) ไม่ได้รับผลจากการ์ดแม่สื่อ จึงรอดพ้นจากการตายตามคู่รัก!`);
      } else {
        broadcastLog(room.code, `💔 **${lover.name}** ขาดใจตายตามคู่รัก! (ผลจากการ์ด Matchmaker)`);
        killPlayer(room, lover, "ตายตามคนรัก (Matchmaker)");
      }
    });
  }
}

function getActiveLeadWitch(room) {
  const aliveWitches = room.players.filter(p => p.isWitch && p.isAlive).sort((a, b) => (a.witchRank || 99) - (b.witchRank || 99));
  return aliveWitches[0] || null;
}

function passNextTurn(room) {
  if (checkVictory(room)) return;
  if (!room.players.some(p => p.isAlive)) return;
  clearTimeout(room.stocksTimer);
  clearTimeout(room.titubaTimer);
  room.awaitingTitubaReorder = null;
  room.pendingCurse = null;
  room.turnActionTaken = null;

  let safety = 0;
  do {
    room.activePlayerIdx = (room.activePlayerIdx + 1) % room.players.length;
    safety++;
  } while (!room.players[room.activePlayerIdx].isAlive && safety <= room.players.length);

  const current = room.players[room.activePlayerIdx];
  if (!current || !current.isAlive) return;
  if (current.charState) current.charState.titubaUsedThisTurn = false;

  const stocksIdx = current.blueCards.findIndex(b => b && b.id === 'stocks');
  if (stocksIdx !== -1) {
    const discardedStocks = current.blueCards.splice(stocksIdx, 1)[0];
    addToDiscard(room, [discardedStocks]);
    room.turnActionTaken = 'SKIPPED_BY_STOCKS';
    broadcastLog(room.code, `⛓️ **${current.name}** ติดขื่อคา (Stocks) ถูกข้ามเทิร์นนี้!`);
    broadcastCourtUpdate(room);
    room.stocksTimer = setTimeout(() => {
      if (room.phase === 'COURT') passNextTurn(room);
    }, 1500);
    return;
  }

  broadcastCourtUpdate(room);
}

function clearAllRoomTimers(room) {
  if (!room) return;
  clearTimeout(room.dawnTimer);
  clearTimeout(room.titubaTimer);
  clearTimeout(room.conspiracyTimer);
  clearTimeout(room.nightActionTimer);
  clearTimeout(room.tryalEffectTimer);
  clearTimeout(room.stocksTimer);
  clearTimeout(room.roomCleanupTimer);
  clearInterval(room.confessionCountdownTimer);
  room.dawnTimer = null;
  room.titubaTimer = null;
  room.conspiracyTimer = null;
  room.nightActionTimer = null;
  room.tryalEffectTimer = null;
  room.stocksTimer = null;
  room.roomCleanupTimer = null;
  room.confessionCountdownTimer = null;
}

function checkVictory(room) {
  if (!room || room.phase === 'GAMEOVER') return true;
  const alive = room.players.filter(p => p.isAlive);
  
  const buildGameOverPayload = (winner, reason) => {
    room.phase = 'GAMEOVER';
    clearAllRoomTimers(room);
    const payload = {
      winner,
      reason,
      hostId: room.hostId,
      roomCode: room.code,
      players: room.players.map(p => ({
        name: p.name,
        char: p.char ? p.char.th : 'ชาวเมือง',
        isAlive: p.isAlive,
        isWitch: p.isWitch,
        finalTryals: p.tryals.map(t => t ? t.type : 'UNKNOWN')
      })),
      log: room.gameLog || []
    };
    room.lastGameOverPayload = payload;
    return payload;
  };

  if (alive.length > 0 && alive.every(p => p.isWitch)) {
    io.to(room.code).emit('game_over', buildGameOverPayload("เหล่าแม่มด (WITCHES)", "ผู้รอดชีวิตทั้งหมดกลายเป็นแม่มด!"));
    return true;
  }

  let witchesLeft = 0;
  room.players.forEach(p => p.tryals.forEach(t => { if (t && t.type === 'WITCH' && !t.revealed) witchesLeft++; }));
  if (witchesLeft === 0) {
    io.to(room.code).emit('game_over', buildGameOverPayload("ชาวเมือง (TOWNSPEOPLE)", "การ์ดแม่มดทั้งหมดถูกเปิดเผยและกำจัดสิ้นแล้ว!"));
    return true;
  }

  if (alive.length === 0) {
    io.to(room.code).emit('game_over', buildGameOverPayload("ไม่มีผู้รอดชีวิต (DRAW)", "ทุกคนในเมืองเสียชีวิตทั้งหมด!"));
    return true;
  }
  return false;
}

function runDawnSequence(room) {
  if (!room || room.phase === 'GAMEOVER') return;
  room.phase = 'DAWN';
  room.dawnState = { step: 1, endsAt: Date.now() + 5000 };
  io.to(room.code).emit('dawn_step_1_sleep', { duration: 5, voiceText: "ทุกคนในหมู่บ้านหลับตา" });

  clearTimeout(room.dawnTimer);
  room.dawnTimer = setTimeout(() => {
    if (room.phase !== 'DAWN') return;
    room.dawnState = { step: 2, endsAt: Date.now() + 7000 };
    const witches = room.players.filter(p => p.isWitch).map(w => ({ name: w.name, rank: w.witchRank }));
    room.players.forEach(p => {
      io.to(p.socketId).emit('dawn_step_2_witches_wake', { duration: 7, voiceText: "ทุกคนหลับตา แม่มดลืมตาเจอหน้ากัน", isWitch: p.isWitch, witchFriends: witches });
    });

    room.dawnTimer = setTimeout(() => {
      if (room.phase !== 'DAWN') return;
      const leadWitch = getActiveLeadWitch(room);
      const step3Duration = 15;
      room.dawnState = { step: 3, endsAt: Date.now() + step3Duration * 1000 };
      const aliveTargets = room.players.filter(pl => pl.isAlive);
      room.players.forEach(p => {
        io.to(p.socketId).emit('dawn_step_3_black_cat', {
          duration: step3Duration,
          voiceText: "แม่มด ทำการวางการ์ดแมวดำ",
          isWitch: p.isWitch,
          isDecider: Boolean(leadWitch && leadWitch.socketId === p.socketId),
          deciderName: leadWitch ? leadWitch.name : '',
          players: aliveTargets.map(pl => ({
            socketId: pl.socketId,
            name: pl.name,
            isMaryImmune: getEffectiveCharId(room, pl) === 'mary'
          }))
        });
      });

      // หากแม่มดไม่เลือกภายในเวลาที่กำหนด ให้ระบบสุ่มวางแมวดำให้อัตโนมัติเพื่อไม่ให้เกมค้าง
      room.dawnTimer = setTimeout(() => {
        if (room.phase !== 'DAWN') return;
        room.dawnTimer = null;
        room.dawnState = null;
        const eligibleTargets = room.players.filter(pl => pl.isAlive && getEffectiveCharId(room, pl) !== 'mary');
        const fallbackTarget = eligibleTargets.length > 0
          ? eligibleTargets[Math.floor(Math.random() * eligibleTargets.length)]
          : room.players.find(pl => pl.isAlive);

        if (fallbackTarget) {
          room.blackCatOwnerId = fallbackTarget.socketId;
          fallbackTarget.blueCards.push({
            id: 'black_cat',
            name: "Black Cat (แมวดำ)",
            type: "BLUE",
            val: 0,
            desc: "ถือตราแมวดำ (ต้องเปิดการ์ดเมื่อเกิด Conspiracy)"
          });
          room.activePlayerIdx = room.players.findIndex(p => p.socketId === fallbackTarget.socketId);
          broadcastLog(room.code, `⏳ หมดเวลาเลือก! ระบบสุ่มวาง **แมวดำ (Black Cat)** หน้าการ์ดของ **${fallbackTarget.name}** อัตโนมัติ!`);
        }
        room.turnActionTaken = null;
        room.phase = 'COURT';
        io.to(room.code).emit('dawn_completed');
        broadcastCourtUpdate(room);
      }, step3Duration * 1000);
    }, 7000);
  }, 5000);
}

function broadcastCourtUpdate(room) {
  const discardNonBlackCount = (room.discardPile || []).filter(c => c && c.type !== 'BLACK').length;
  const pendingVictimPickAttackerId =
    (room.pendingVictimPick && room.pendingVictimPick.prompted)
      ? room.pendingVictimPick.attackerId
      : null;
  const pendingCurseAttackerId = room.pendingCurse ? room.pendingCurse.attackerId : null;
  const awaitingTitubaId = room.awaitingTitubaReorder || null;

  room.players.forEach(receiver => {
    const activeTryalEffectType =
      (room.activeTryalEffect && room.activeTryalEffect.actorId === receiver.socketId)
        ? room.activeTryalEffect.type
        : null;
    const awaitingVictimPick = Boolean(
      room.pendingVictimPick &&
      room.pendingVictimPick.prompted &&
      room.pendingVictimPick.attackerId === receiver.socketId
    );
    const awaitingConspiracyCat = Boolean(
      room.phase === 'CONSPIRACY' &&
      room.conspiracyCatOwnerId === receiver.socketId
    );

    const statePayload = {
      code: room.code,
      hostId: room.hostId,
      activePlayerIdx: room.activePlayerIdx,
      blackCatOwnerId: room.blackCatOwnerId,
      turnActionTaken: room.turnActionTaken,
      phase: room.phase,
      options: room.options,
      deckCount: room.deck ? room.deck.length : 0,
      discardCount: room.discardPile ? room.discardPile.length : 0,
      discardNonBlackCount,
      activeTryalEffectType,
      awaitingVictimPick,
      awaitingConspiracyCat,
      pendingVictimPickAttackerId,
      pendingCurseAttackerId,
      awaitingTitubaId,
      players: room.players.map(p => {
        const effInfo = getEffectiveCharInfo(room, p);
        const maxRedThreshold = (effInfo.id === 'george') ? 8 : 7;
        return {
          socketId: p.socketId,
          name: p.name || 'Unknown',
          isHost: p.socketId === room.hostId,
          isDisconnected: Boolean(p.isDisconnected),
          hasLeftRoom: Boolean(p.hasLeftRoom),
          char: p.char || null,
          effectiveChar: effInfo.charObj || null,
          copiedFromName: effInfo.copiedFromName || null,
          charState: p.charState || createInitialCharState(),
          maxRedThreshold,
          isAlive: p.isAlive,
          isWitch: p.socketId === receiver.socketId ? p.isWitch : undefined, 
          redPoints: p.redPoints || 0,
          blueCards: p.blueCards || [],
          handCount: (p.hand || []).length,
          hand: p.socketId === receiver.socketId ? (p.hand || []) : new Array((p.hand || []).length).fill({ name: '?' }),
          tryals: (p.tryals || []).map(t => ({ 
            revealed: t ? t.revealed : false, 
            type: (t && (t.revealed || p.socketId === receiver.socketId)) ? t.type : 'UNKNOWN' 
          }))
        };
      })
    };
    io.to(receiver.socketId).emit('court_sync', statePayload);
  });
}

function broadcastLog(roomCode, msg) {
  const time = new Date().toTimeString().split(' ')[0];
  const room = rooms[roomCode];
  if (room) {
    if (!room.gameLog) room.gameLog = [];
    room.gameLog.push({ time, msg });
  }
  io.to(roomCode).emit('court_log', { time, msg });
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Salem 1692 Server ready: http://localhost:${PORT}`));
