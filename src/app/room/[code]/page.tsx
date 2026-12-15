'use client';

import { useState, useEffect, useRef, useCallback, Suspense, type SyntheticEvent } from 'react';
import { useParams } from 'next/navigation';
import { ShieldAlert, Send, Clock, User, LogOut, UserPlus, UserMinus } from 'lucide-react';
import { io, Socket } from 'socket.io-client';
import {
  Toaster,
  ConfirmDialog,
  toast,
  usePageTransition,
  getClientId,
  SOCKET_URL,
  type Ack,
} from '../../components/shared';

// TypeScript Interface: Shape of a chat message
interface Message {
  id: string;
  sender: string;
  text: string;
  timestamp: string;
  isSelf: boolean;
  isCreator?: boolean; // true if the sender is the person who created the room
  kind?: 'join' | 'left'; // join/left notices shown in the centre
}

// Clash of Clans dynamic upgrade timer formatter
const formatCoCTimer = (totalSeconds: number): string => {
  if (totalSeconds <= 0) return '0s';

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  // More than 1 hour: "1h 14m 30s"
  if (hours > 0) {
    return `${hours}h ${minutes}m ${seconds}s`;
  }
  // Under 1 hour: "14m 45s"
  if (minutes > 0) {
    return `${minutes}m ${seconds}s`;
  }
  // Under 1 minute (final countdown): "45s"
  return `${seconds}s`;
};

// Seconds remaining until a local timestamp (ms)
const remainingSeconds = (expiry: number): number =>
  Math.max(0, Math.ceil((expiry - Date.now()) / 1000));

function RoomContent() {
  const params = useParams();
  const { leaving, go } = usePageTransition();

  const roomCode = params.code as string;

  // Flow: connect -> check room exists -> pick alias -> "Enter Room" -> chat
  const [roomChecked, setRoomChecked] = useState(false); // room exists (alias screen can show)
  const [alias, setAlias] = useState('');
  const [isEntering, setIsEntering] = useState(false); // alias submitted, fading into the chat
  const [isAliasSet, setIsAliasSet] = useState(false); // true once we are inside the chat
  const [inputMessage, setInputMessage] = useState('');

  // Room state (comes from the server so everyone shares one timer)
  const [isCreator, setIsCreator] = useState(false);
  const [expiresAtLocal, setExpiresAtLocal] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [participantCount, setParticipantCount] = useState<number | null>(null);

  // App-styled dialogs (replace the browser confirm/alert popups)
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [hasExpired, setHasExpired] = useState(false);

  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'system-init',
      sender: 'System',
      text: `Room ${roomCode} initialized. Zero disk persistence. Messages will self-destruct when timer expires.`,
      timestamp: 'Now',
      isSelf: false,
    },
  ]);

  // Holds the active WebSocket connection across re-renders
  const socketRef = useRef<Socket | null>(null);
  // Set once the room is over (or we're leaving) so nothing fires twice
  const endedRef = useRef(false);
  // Alias we entered with, so we can slip back in after an automatic reconnect
  const aliasRef = useRef('');

  // Called when the room expires
  const handleRoomEnded = useCallback(() => {
    if (endedRef.current) return;
    endedRef.current = true;
    socketRef.current?.disconnect();
    setShowLeaveConfirm(false);
    setHasExpired(true);
  }, []);

  // Applies timer / creator / headcount info sent by the server
  const applyRoomInfo = useCallback((res: Ack) => {
    // Correct for clock differences between this device and the server,
    // so every participant counts down to the exact same moment
    const offset = (res.serverNow ?? Date.now()) - Date.now();
    const expiry = (res.expiresAt ?? Date.now()) - offset;
    setExpiresAtLocal(expiry);
    setSecondsLeft(remainingSeconds(expiry));
    setIsCreator(!!res.isCreator);
    if (typeof res.count === 'number') setParticipantCount(res.count);
  }, []);

  // WEBSOCKET CONNECTION LIFECYCLE
  useEffect(() => {
    const clientId = getClientId();
    const socket = io(SOCKET_URL);
    socketRef.current = socket;
    let hasChecked = false;

    // Runs on first connect AND after every automatic reconnect
    const onConnect = () => {
      if (aliasRef.current) {
        // Already inside the room before the drop: re-enter under the same alias
        socket.emit('enter-room', { roomCode, clientId, alias: aliasRef.current }, (res: Ack) => {
          if (!res?.ok) {
            handleRoomEnded();
            return;
          }
          applyRoomInfo(res);
          toast.success('Reconnected.');
        });
        return;
      }

      socket.emit('check-room', { roomCode, clientId }, (res: Ack) => {
        if (!res?.ok) {
          if (hasChecked) {
            handleRoomEnded();
          } else {
            endedRef.current = true;
            socket.disconnect();
            toast.error('Room not found. The code may be wrong or the room has already expired.');
            go('/');
          }
          return;
        }
        applyRoomInfo(res);
        hasChecked = true;
        setRoomChecked(true);
      });
    };

    socket.on('connect', onConnect);

    // Listen for incoming messages from other people
    socket.on('receive-message', (incomingMessage: Message) => {
      setMessages((prev) => [
        ...prev,
        { ...incomingMessage, isSelf: false }, // Mark as NOT self so it appears in dark zinc on the left
      ]);
    });

    // Room expired
    socket.on('room-destroyed', () => handleRoomEnded());

    // Number of people currently inside the room
    socket.on('room-count', (n: number) => setParticipantCount(n));

    // Someone joined / left: show a small centred notice in the chat
    const addNotice = (text: string, kind: 'join' | 'left') =>
      setMessages((prev) => [
        ...prev,
        {
          id: `sys-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          sender: 'System',
          text,
          timestamp: '',
          isSelf: false,
          kind,
        },
      ]);
    socket.on('user-joined', (d: { alias?: string }) => {
      if (d?.alias) addNotice(`${d.alias} joined`, 'join');
    });
    socket.on('user-left', (d: { alias?: string }) => {
      if (d?.alias) addNotice(`${d.alias} left`, 'left');
    });

    // Server unreachable before we ever got in
    socket.on('connect_error', () => {
      if (!hasChecked && !endedRef.current) {
        endedRef.current = true;
        socket.disconnect();
        toast.error("Can't reach the server. Try again in a moment.");
        go('/');
      }
    });

    // Connection dropped mid-chat (socket.io keeps retrying automatically)
    socket.on('disconnect', (reason) => {
      if (reason !== 'io client disconnect' && !endedRef.current) {
        toast.error('Connection lost. Reconnecting...');
      }
    });

    // Cleanup: disconnect socket when leaving the room
    return () => {
      socket.disconnect();
    };
  }, [roomCode, go, handleRoomEnded, applyRoomInfo]);

  // Countdown engine: counts down to the server's expiry time (same for everyone)
  useEffect(() => {
    if (expiresAtLocal === null) return;

    const timer = setInterval(() => {
      const remaining = remainingSeconds(expiresAtLocal);
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        clearInterval(timer);
        handleRoomEnded(); // fallback in case the server message is delayed
      }
    }, 500);

    return () => clearInterval(timer);
  }, [expiresAtLocal, handleRoomEnded]);

  // Alias screen submit: enter the room (only now do we count as "in the room")
  const handleSetAlias = (e: SyntheticEvent) => {
    e.preventDefault();
    const trimmed = alias.trim();
    if (!trimmed || isEntering) return;

    setIsEntering(true); // alias screen fades out while the server confirms
    const startedAt = Date.now();

    socketRef.current?.emit(
      'enter-room',
      { roomCode, clientId: getClientId(), alias: trimmed },
      (res: Ack) => {
        if (!res?.ok) {
          setIsEntering(false);
          handleRoomEnded(); // room is gone
          return;
        }
        applyRoomInfo(res);
        aliasRef.current = trimmed;
        setAlias(trimmed);
        // let the fade-out finish (about 250ms), then fade the chat in
        setTimeout(() => {
          setIsAliasSet(true);
          setIsEntering(false);
        }, Math.max(0, 250 - (Date.now() - startedAt)));
      }
    );
  };

  // Send message locally AND broadcast via WebSocket
  const handleSendMessage = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!inputMessage.trim()) return;

    const newMessage: Message = {
      id: Date.now().toString(),
      sender: alias,
      text: inputMessage.trim(),
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSelf: true,
      isCreator,
    };

    // Update your own screen
    setMessages((prev) => [...prev, newMessage]);

    // Broadcast over WebSocket to all other tabs/devices in this room
    socketRef.current?.emit('send-message', {
      roomCode,
      message: newMessage,
    });

    setInputMessage('');
  };

  // Leave Room (confirmed): ONLY this client leaves, the room keeps running for everyone else
  const handleLeaveRoom = () => {
    setShowLeaveConfirm(false);
    endedRef.current = true;
    socketRef.current?.disconnect();
    toast.info('You left the room.');
    go('/');
  };

  const expiredDialog = (
    <ConfirmDialog
      open={hasExpired}
      hideCancel
      icon={<Clock className="w-6 h-6" />}
      title="Room expired"
      message="The timer ran out. All messages and session state have been destroyed."
      confirmLabel="Back to Home"
      onConfirm={() => go('/')}
      onCancel={() => go('/')}
    />
  );

  // 0. Quick connect while the server confirms the room exists
  if (!roomChecked) {
    return (
      <>
        <div className="min-h-screen bg-[#09090b] text-zinc-500 flex items-center justify-center font-mono text-xs animate-pulse">
          Connecting...
        </div>
        <Toaster />
      </>
    );
  }

  // 1. ALIAS SCREEN: shown BEFORE entering the room
  if (!isAliasSet) {
    return (
      <>
        <main
          className={`min-h-screen bg-[#09090b] text-zinc-100 flex flex-col items-center justify-center p-6 relative overflow-hidden ${
            leaving || isEntering ? 'bl-page-leave' : 'bl-page-enter'
          }`}
        >
          <div className="absolute top-[-10%] left-[50%] -translate-x-1/2 w-[500px] h-[250px] bg-orange-600/10 blur-[130px] rounded-full pointer-events-none" />

          <div className="max-w-sm w-full bg-zinc-900/80 border border-zinc-800 p-6 rounded-2xl text-center shadow-2xl backdrop-blur-md z-10">
            <div className="bg-orange-500/10 p-3 rounded-2xl border border-orange-500/20 text-orange-500 w-fit mx-auto mb-4">
              <User className="w-6 h-6" />
            </div>
            <p className="font-mono text-xs tracking-widest text-zinc-500 mb-1">{roomCode}</p>
            <h2 className="text-lg font-bold text-zinc-100 mb-1">Pick a Temporary Alias</h2>
            <p className="text-xs text-zinc-400 mb-6">
              No account needed. Choose how you want to appear in this disposable room.
            </p>

            <form onSubmit={handleSetAlias} className="space-y-4">
              <input
                type="text"
                placeholder="e.g. RoguePhantom, Guest99"
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
                autoFocus
                maxLength={20}
                className="w-full bg-zinc-950 border border-zinc-800 focus:border-orange-500 focus:outline-none rounded-xl px-4 py-3 text-sm text-center text-zinc-100 placeholder:text-zinc-600"
              />
              <button
                type="submit"
                disabled={isEntering}
                className="w-full bg-orange-500 hover:bg-orange-600 disabled:opacity-60 text-zinc-950 font-bold text-sm py-3 rounded-xl transition-all shadow-lg shadow-orange-500/20 active:scale-[0.98] cursor-pointer"
              >
                Enter Room
              </button>
            </form>
          </div>

          <button
            onClick={() => go('/')}
            className="mt-4 text-xs text-zinc-500 hover:text-zinc-400 transition-colors cursor-pointer z-10"
          >
            ← Back to Home
          </button>
        </main>
        {expiredDialog}
        <Toaster />
      </>
    );
  }

  // 2. THE CHAT ROOM
  return (
    <>
    <main className={`min-h-screen bg-[#09090b] text-zinc-100 flex flex-col justify-between relative overflow-hidden ${leaving ? 'bl-page-leave' : 'bl-page-enter'}`}>
      {/* Ambient background glow */}
      <div className="absolute top-[-10%] left-[50%] -translate-x-1/2 w-[500px] h-[250px] bg-orange-600/10 blur-[130px] rounded-full pointer-events-none" />

      {/* 1. ROOM HEADER */}
      <header className="border-b border-zinc-800/80 bg-zinc-950/60 backdrop-blur-md px-6 py-4 flex items-center justify-between z-10 sticky top-0">
        <div className="flex items-center space-x-3">
          <div>
            <div className="flex items-center space-x-2">
              <span className="font-mono font-bold tracking-wider text-sm text-zinc-100">
                {roomCode}
              </span>
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shadow-[0_0_8px_2px_rgba(16,185,129,0.6)]" />
              <span className="text-[11px] font-semibold text-zinc-300" title="People currently in this room">
                {participantCount ?? 1}
                <span className="font-normal text-zinc-500 ml-1">online</span>
              </span>
            </div>

            {/* Clash of Clans style dynamic timer badge */}
            <p className="text-[10px] text-zinc-500 flex items-center mt-0.5">
              <Clock className="w-3 h-3 mr-1 text-orange-400" />
              Expires in: 
              <span className={`font-mono font-bold ml-1.5 px-2 py-0.5 rounded tracking-wide transition-all ${
                secondsLeft !== null && secondsLeft < 60 
                  ? 'bg-red-500/20 text-red-400 border border-red-500/30 animate-pulse' 
                  : 'bg-orange-500/10 text-orange-400 border border-orange-500/20'
              }`}>
                {secondsLeft === null ? '--' : formatCoCTimer(secondsLeft)}
              </span>
            </p>
          </div>
        </div>

        {/* Leave Room: only this person leaves, the room keeps running until it expires */}
        <button
          onClick={() => setShowLeaveConfirm(true)}
          className="bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 text-xs font-semibold px-3 py-1.5 rounded-xl flex items-center space-x-1.5 whitespace-nowrap transition-all active:scale-95 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Leave Room</span>
        </button>
      </header>

      {/* 2. MAIN CHAT AREA */}
      <div className="flex-1 max-w-3xl w-full mx-auto p-4 md:p-6 flex flex-col justify-between z-10 overflow-y-auto">
        <div className="space-y-4 flex flex-col flex-1 justify-end pb-4">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col bl-pop-in ${
                msg.sender === 'System'
                  ? (msg.kind ? 'items-center' : 'items-center my-4')
                  : msg.isSelf
                  ? 'items-end'
                  : 'items-start'
              }`}
            >
              {msg.sender === 'System' ? (
                <div className="flex items-center space-x-1.5 text-xs text-zinc-500 bg-zinc-900/60 border border-zinc-800/80 px-3 py-1.5 rounded-full">
                  {msg.kind === 'join' ? (
                    <UserPlus className="w-3.5 h-3.5 text-emerald-400" />
                  ) : msg.kind === 'left' ? (
                    <UserMinus className="w-3.5 h-3.5 text-red-400" />
                  ) : (
                    <ShieldAlert className="w-3.5 h-3.5 text-orange-400" />
                  )}
                  <span>{msg.text}</span>
                </div>
              ) : (
                <div className="max-w-[80%]">
                  <div className="flex items-center space-x-2 mb-1">
                    <span className="text-[11px] font-semibold text-zinc-400">
                      {msg.isSelf ? 'You' : msg.sender}
                    </span>
                    {/* Small title shown next to whoever created the room */}
                    {msg.isCreator && (
                      <span className="text-[9px] font-semibold text-orange-400 bg-orange-500/10 border border-orange-500/20 px-1.5 py-0.5 rounded-md">
                        Room Creator
                      </span>
                    )}
                    <span className="text-[10px] text-zinc-600">{msg.timestamp}</span>
                  </div>
                  <div
                    className={`p-3.5 rounded-2xl text-sm leading-relaxed ${
                      msg.isSelf
                        ? 'bg-orange-500 text-zinc-950 font-medium rounded-tr-none'
                        : 'bg-zinc-900 border border-zinc-800 text-zinc-200 rounded-tl-none'
                    }`}
                  >
                    {msg.text}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 3. MESSAGE INPUT DOCK */}
      <div className="border-t border-zinc-800/80 bg-zinc-950/80 backdrop-blur-md p-4 sticky bottom-0 z-10">
        <form
          onSubmit={handleSendMessage}
          className="max-w-3xl w-full mx-auto flex items-center space-x-2"
        >
          <input
            type="text"
            placeholder={`Message as ${alias}...`}
            value={inputMessage}
            onChange={(e) => setInputMessage(e.target.value)}
            className="flex-1 bg-zinc-900 border border-zinc-800 focus:border-orange-500 focus:outline-none rounded-xl px-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-500 transition-colors"
          />
          <button
            type="submit"
            disabled={!inputMessage.trim()}
            className="bg-orange-500 hover:bg-orange-600 disabled:opacity-50 disabled:hover:bg-orange-500 text-zinc-950 p-3 rounded-xl transition-all shadow-lg shadow-orange-500/20 active:scale-95 cursor-pointer disabled:cursor-not-allowed"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </main>

    {/* App-styled dialogs + toasts (replace browser popups) */}
    <ConfirmDialog
      open={showLeaveConfirm}
      icon={<LogOut className="w-6 h-6" />}
      title="Leave this room?"
      message="The room stays open for everyone else until it expires. You can rejoin with the same code, but you won't see earlier messages."
      confirmLabel="Leave Room"
      cancelLabel="Stay"
      onConfirm={handleLeaveRoom}
      onCancel={() => setShowLeaveConfirm(false)}
    />
    {expiredDialog}
    <Toaster />
    </>
  );
}

// Default export wrapped in Suspense boundary
export default function RoomPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#09090b] text-zinc-400 flex items-center justify-center font-mono text-xs">Loading secure room...</div>}>
      <RoomContent />
    </Suspense>
  );  
}