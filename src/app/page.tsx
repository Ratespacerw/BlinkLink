'use client';

// Clean TypeScript import: importing 'type FormEvent' directly removes the dashed warning
import { useState, type SyntheticEvent } from 'react';
import { Flame, UserRoundX, Clock, ArrowRight, Copy, Check } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Toaster,
  toast,
  usePageTransition,
  socketRequest,
} from './components/shared';

// Slider stops in minutes: 15m, 30m, 1h, 2h, 3h, 5h, 10h, 15h, 20h, 24h
const DURATION_STEPS: number[] = [15, 30, 60, 120, 180, 300, 600, 900, 1200, 1440];

// Short label under the slider: 15 -> "15m", 120 -> "2h"
const formatTick = (minutes: number): string =>
  minutes < 60 ? `${minutes}m` : `${minutes / 60}h`;

// 15 -> "15 mins", 60 -> "1 hour", 90 -> "1h 30m", 1440 -> "24 hours"
const formatDuration = (minutes: number): string => {
  if (minutes < 60) return `${minutes} mins`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (m === 0) return h === 1 ? '1 hour' : `${h} hours`;
  return `${h}h ${m}m`;
};

export default function Home() {
  // Page transition helper (fades out, then navigates)
  const { leaving, go } = usePageTransition();

  // Tab & Duration selections typed with union types
  const [activeTab, setActiveTab] = useState<'create' | 'join'>('create');
  const [durationIndex, setDurationIndex] = useState(0); // starts at 15 mins
  const duration = DURATION_STEPS[durationIndex]; // minutes
  const [joinCode, setJoinCode] = useState('');
  
  // Holds the generated code (string) or null if not yet created
  const [createdCode, setCreatedCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  // Helper to generate readable gamer-style codes like "VOID-492"
  const generateRoomCode = () => {
    const prefixes = ['VOID', 'ECHO', 'ZERO', 'MIST', 'DARK', 'SYNC'];
    const randomPrefix = prefixes[Math.floor(Math.random() * prefixes.length)];
    const randomNumber = Math.floor(100 + Math.random() * 900);
    return `${randomPrefix}-${randomNumber}`;
  };

  // 1. Function to handle creating a new room
  //    The room is now registered on the server, which starts ONE shared timer
  const handleCreateRoom = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (isCreating) return;
    setIsCreating(true);

    // Retry with a new code if the generated one happens to be taken
    for (let attempt = 0; attempt < 5; attempt++) {
      const newCode = generateRoomCode();
      const res = await socketRequest('create-room', {
        roomCode: newCode,
        ttlMinutes: duration,
      });

      if (res.ok) {
        setCreatedCode(newCode);
        toast.success('Room created. Share the link to invite people.');
        setIsCreating(false);
        return;
      }
      if (res.error !== 'exists') break;
    }

    toast.error("Couldn't create the room. Check your connection and try again.");
    setIsCreating(false);
  };

  // 2. Function to handle joining an existing room
  const handleJoinRoom = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) {
      toast.error('Enter a room code first.');
      return;
    }
    go(`/room/${joinCode.trim().toUpperCase()}`);
  };

  // 3. Function to copy the shareable link to the clipboard
  const copyToClipboard = async () => {
    if (!createdCode) return;
    const url = `${window.location.origin}/room/${createdCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success('Link copied to clipboard.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy the link. Copy it from the address bar instead.");
    }
  };

  // 4. Going back just returns to the form; the room keeps running until it expires
  const handleBackToCreate = () => {
    setCreatedCode(null);
    toast.info('That room stays live until its timer runs out.');
  };

  return (
    <>
    <main className={`h-[100dvh] bg-[#09090b] text-zinc-100 flex flex-col justify-between p-4 md:p-6 relative overflow-x-hidden overflow-y-auto ${leaving ? 'bl-page-leave' : 'bl-page-enter'}`}>
      {/* Background ambient orange glow */}
      <div className="absolute top-[-10%] left-[50%] -translate-x-1/2 w-[600px] h-[300px] bg-orange-600/10 blur-[130px] rounded-full pointer-events-none" />

      {/* Navigation Bar */}
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between gap-3 shrink-0 z-10">
        <div className="flex items-center space-x-2">
          <div className="bg-orange-500/10 p-2 rounded-xl border border-orange-500/20 text-orange-500">
            <Flame className="w-5 h-5 animate-pulse" />
          </div>
          <span className="font-bold text-xl tracking-tight text-zinc-100">
            Blink<span className="text-orange-500">Link</span>
          </span>
        </div>
        <div className="flex items-center space-x-1 text-xs text-zinc-400 bg-zinc-900/80 border border-zinc-800 px-3 py-1.5 rounded-full shrink-0 whitespace-nowrap">
          <UserRoundX className="w-3.5 h-3.5 text-emerald-400 mr-1" />
          <span className="sm:hidden">No accounts</span>
          <span className="hidden sm:inline">No accounts needed • Nothing stored</span>
        </div>
      </header>

      {/* Hero Section */}
      <div className="max-w-2xl w-full mx-auto my-auto flex flex-col items-center text-center z-10 py-2">

        <h1
          className={`text-[length:clamp(1.6rem,min(6.5dvh,7.6vw),3.75rem)] font-extrabold tracking-tight mb-2 md:mb-3 leading-tight ${
            createdCode ? '[@media(max-height:820px)]:hidden' : ''
          }`}
        >
          Say what you need. <br />
          <span className="bg-gradient-to-r from-orange-400 via-amber-500 to-red-500 bg-clip-text text-transparent">
            Then let it expire.
          </span>
        </h1>

        <p
          className={`text-zinc-400 text-xs md:text-sm max-w-lg mb-4 md:mb-5 leading-relaxed [@media(max-height:600px)]:hidden ${
            createdCode ? '[@media(max-height:820px)]:hidden' : ''
          }`}
        >
          Temporary chat rooms with no sign-up, messages are never stored. The room disappears when the timer ends. 
          Create a room in seconds and invite others with a code, link, or QR, or join one instantly by entering its code.
        </p>

        {/* Action Card */}
        <div className="w-full max-w-md bg-zinc-900/70 backdrop-blur-xl border border-zinc-800 p-4 md:p-5 rounded-2xl shadow-2xl">
          {!createdCode ? (
            <>
              {/* Tab Switcher */}
              <div className="grid grid-cols-2 gap-1 bg-zinc-950 p-1 rounded-xl mb-4 border border-zinc-800/80">
                <button
                  onClick={() => setActiveTab('create')}
                  className={`py-2 text-xs font-semibold rounded-lg transition-all ${
                    activeTab === 'create'
                      ? 'bg-orange-800 text-white shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Create Room
                </button>
                <button
                  onClick={() => setActiveTab('join')}
                  className={`py-2 text-xs font-semibold rounded-lg transition-all ${
                    activeTab === 'join'
                      ? 'bg-orange-800 text-white shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Enter with Code
                </button>
              </div>

              {activeTab === 'create' ? (
                <form onSubmit={handleCreateRoom} className="space-y-5 bl-fade-in">
                  <div className="text-left">
                    <label className="text-xs font-medium text-zinc-400 flex items-center mb-2">
                      <Clock className="w-3.5 h-3.5 mr-1.5 text-zinc-500" />
                      Self-Destruct Timer
                    </label>
                    {/* Dynamic duration slider */}
                    <div className="bg-zinc-950 border border-zinc-800 rounded-xl px-4 pt-4 pb-3">
                      <p className="text-center font-mono font-bold text-2xl tracking-wide text-orange-400 mb-4">
                        {formatDuration(duration)}
                      </p>
                      <input
                        type="range"
                        min={0}
                        max={DURATION_STEPS.length - 1}
                        step={1}
                        value={durationIndex}
                        onChange={(e) => setDurationIndex(Number(e.target.value))}
                        aria-label="Self-destruct timer"
                        aria-valuetext={formatDuration(duration)}
                        style={{
                          background: `linear-gradient(to right, #f97316 ${(durationIndex / (DURATION_STEPS.length - 1)) * 100}%, #27272a ${(durationIndex / (DURATION_STEPS.length - 1)) * 100}%)`,
                        }}
                        className="w-full h-2 rounded-full appearance-none cursor-pointer
                          [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-orange-500 [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-zinc-950 [&::-webkit-slider-thumb]:shadow-lg [&::-webkit-slider-thumb]:shadow-orange-500/30 [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:active:scale-125
                          [&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-orange-500 [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-zinc-950"
                      />
                      <div className="relative h-4 mt-2">
                        {DURATION_STEPS.map((m, i) => (
                          <span
                            key={m}
                            style={{ left: `calc(10px + (100% - 20px) * ${i / (DURATION_STEPS.length - 1)})` }}
                            className={`absolute -translate-x-1/2 text-[10px] transition-colors ${
                              i === durationIndex ? 'text-orange-400 font-semibold' : 'text-zinc-600'
                            }`}
                          >
                            {formatTick(m)}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isCreating}
                    className="w-full bg-orange-500 hover:bg-orange-600 disabled:opacity-60 disabled:cursor-wait text-zinc-950 font-bold text-sm py-3 rounded-xl transition-all flex items-center justify-center space-x-2 shadow-lg shadow-orange-500/20 active:scale-[0.98] cursor-pointer"
                  >
                    <span>{isCreating ? 'Creating room... (may take ~1 min if server is inactive)' : 'Generate Room'}</span>
                    {!isCreating && <ArrowRight className="w-4 h-4" />}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleJoinRoom} className="space-y-4 bl-fade-in">
                  <div className="text-left">
                    <label className="text-xs font-medium text-zinc-400 mb-2 block">
                      Enter Room Code
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. VOID-492"
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                      className="w-full bg-zinc-950 border border-zinc-800 focus:border-orange-500 focus:outline-none rounded-xl px-4 py-3 text-sm font-mono tracking-wider text-center text-zinc-100 placeholder:text-zinc-600 uppercase"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-sm py-3 rounded-xl transition-all flex items-center justify-center space-x-2 active:scale-[0.98] cursor-pointer"
                  >
                    <span>Join Room</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )}
            </>
          ) : (
            /* Created Room Screen with Code & QR */
            <div className="space-y-4 md:space-y-5 bl-pop-in">
              <div className="text-center">
                <p className="text-xs text-orange-400 font-semibold tracking-wide uppercase">
                  Room is Live
                </p>
                <h3 className="text-3xl font-mono font-bold tracking-widest text-zinc-100 mt-1">
                  {createdCode}
                </h3>
                <p className="text-xs text-zinc-400 mt-1">Expires in {formatDuration(duration)}</p>
              </div>

              {/* QR Code */}
              <div className="bg-white p-3.5 rounded-2xl w-fit mx-auto shadow-md">
                <QRCodeSVG
                  value={typeof window !== 'undefined' ? `${window.location.origin}/room/${createdCode}` : createdCode}
                  size={150}
                />
              </div>

              <div className="flex space-x-2">
                <button
                  onClick={copyToClipboard}
                  className="flex-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium py-3 rounded-xl border border-zinc-700 flex items-center justify-center space-x-2 transition-all cursor-pointer"
                >
                  {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  <span>{copied ? 'Link Copied!' : 'Copy Link'}</span>
                </button>

                <button
                  onClick={() => go(`/room/${createdCode}`)}
                  className="flex-1 bg-orange-500 hover:bg-orange-600 text-zinc-950 font-bold text-xs py-3 rounded-xl flex items-center justify-center space-x-2 transition-all shadow-lg shadow-orange-500/20 cursor-pointer"
                >
                  <span>Enter Room</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <button
                onClick={handleBackToCreate}
                className="bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium px-4 py-2 rounded-xl border border-zinc-700 transition-colors cursor-pointer"
              >
                ← Back
              </button>
            </div>
          )}
        </div>
      </div>
    </main>
    <Toaster />
    </>
  );
}