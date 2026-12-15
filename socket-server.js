const { Server } = require('socket.io');

// Port comes from the host (Render/Railway/etc.) in production, 3001 locally
const PORT = process.env.PORT || 3001;

const io = new Server(PORT, {
  cors: {
    // In production set CLIENT_ORIGIN to your Vercel URL, e.g. https://blinklink.vercel.app
    origin: process.env.CLIENT_ORIGIN || '*',
    methods: ['GET', 'POST'],
  },
});

console.log(`BlinkLink WebSocket relay running on port ${PORT}`);

// ---------------------------------------------------------------------------
// ROOM STATE (memory only - nothing is ever written to disk)
// roomCode -> { creatorId, expiresAt, timer, members }
//   members: socketId -> alias, ONLY people who picked an alias and pressed
//   "Enter Room". That is who counts as "in the room".
// The SERVER owns the expiry time, so every client sees the same countdown.
// ---------------------------------------------------------------------------
// Rooms can live anywhere from 15 minutes to 24 hours (the client slider picks the value)
const MIN_TTL_MINUTES = 15;
const MAX_TTL_MINUTES = 24 * 60;
const rooms = new Map();

const normalize = (code) => String(code || '').trim().toUpperCase();
const reply = (ack, data) => {
  if (typeof ack === 'function') ack(data);
};

// Info every client needs about a room
const roomInfo = (room, clientId) => ({
  ok: true,
  expiresAt: room.expiresAt,
  serverNow: Date.now(), // lets each client correct for clock differences
  isCreator: room.creatorId === clientId,
  count: room.members.size,
});

// Destroys a room and tells everyone inside (rooms only ever end by expiring)
function destroyRoom(roomCode, reason) {
  const room = rooms.get(roomCode);
  if (!room) return;
  clearTimeout(room.timer);
  rooms.delete(roomCode);
  io.to(roomCode).emit('room-destroyed', { reason });
  io.in(roomCode).socketsLeave(roomCode);
  console.log(`[Room] ${roomCode} destroyed (${reason})`);
}

io.on('connection', (socket) => {

  // 1. Create a room. Timer starts NOW and is shared by everyone who joins.
  socket.on('create-room', (payload, ack) => {
    const { roomCode, ttlMinutes, clientId } = payload || {};
    const code = normalize(roomCode);
    const minutes = Number(ttlMinutes);
    const seconds =
      Number.isInteger(minutes) && minutes >= MIN_TTL_MINUTES && minutes <= MAX_TTL_MINUTES
        ? minutes * 60
        : 0;

    if (!code || !seconds || !clientId) return reply(ack, { ok: false, error: 'invalid' });
    if (rooms.has(code)) return reply(ack, { ok: false, error: 'exists' });

    const expiresAt = Date.now() + seconds * 1000;
    const timer = setTimeout(() => destroyRoom(code, 'expired'), seconds * 1000);
    rooms.set(code, { creatorId: clientId, expiresAt, timer, members: new Map() });

    console.log(`[Room] ${code} created (${minutes}m)`);
    reply(ack, { ok: true, expiresAt, serverNow: Date.now() });
  });

  // 2. Check that a room exists (used on the "pick an alias" screen, before entering).
  //    The person is NOT in the room yet and is not counted.
  socket.on('check-room', (payload, ack) => {
    const { roomCode, clientId } = payload || {};
    const room = rooms.get(normalize(roomCode));
    if (!room) return reply(ack, { ok: false, error: 'not-found' });
    reply(ack, roomInfo(room, clientId));
  });

  // 3. Enter the room with an alias. Only now does the person count as "in the room".
  socket.on('enter-room', (payload, ack) => {
    const { roomCode, clientId, alias } = payload || {};
    const code = normalize(roomCode);
    const room = rooms.get(code);
    if (!room) return reply(ack, { ok: false, error: 'not-found' });

    const clean = String(alias || '').trim().slice(0, 24);
    if (!clean) return reply(ack, { ok: false, error: 'invalid' });

    const alreadyIn = room.members.has(socket.id);
    socket.join(code);
    socket.data.clientId = clientId;
    socket.data.roomCode = code;
    room.members.set(socket.id, clean);
    console.log(`[Socket] ${clean} (${socket.id}) entered room: ${code}`);

    if (!alreadyIn) socket.to(code).emit('user-joined', { alias: clean });
    io.to(code).emit('room-count', room.members.size);
    reply(ack, roomInfo(room, clientId));
  });

  // 4. Broadcast message to everyone ELSE in the same room
  //    (server checks the sender has really entered, and stamps the creator flag)
  socket.on('send-message', (payload) => {
    const { roomCode, message } = payload || {};
    const code = normalize(roomCode);
    const room = rooms.get(code);

    if (!room || !room.members.has(socket.id)) return;
    if (!message || typeof message !== 'object') return;

    socket.to(code).emit('receive-message', {
      ...message,
      isCreator: room.creatorId === socket.data.clientId,
    });
  });

  // 5. Handle disconnection: tell the room someone left (the room itself stays alive until it expires)
  socket.on('disconnect', () => {
    console.log(`[Socket] Disconnected: ${socket.id}`);

    const code = socket.data.roomCode;
    const room = code && rooms.get(code);
    if (!room || !room.members.has(socket.id)) return;

    const alias = room.members.get(socket.id);
    room.members.delete(socket.id);
    io.to(code).emit('user-left', { alias });
    io.to(code).emit('room-count', room.members.size);
  });

});