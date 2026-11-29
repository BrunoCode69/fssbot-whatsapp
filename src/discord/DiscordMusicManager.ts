import {
  AudioPlayerStatus,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
  type AudioPlayer,
  type AudioResource,
  type DiscordGatewayAdapterCreator,
  type VoiceConnection,
} from '@discordjs/voice';
import { ChannelType, type Guild, type VoiceBasedChannel, type VoiceState } from 'discord.js';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export type MusicLoopMode = 'off' | 'track' | 'queue';

export interface MusicResolvedStream {
  streamUrl: string;
  httpHeaders?: Record<string, string>;
  title?: string;
  author?: string;
  durationSec?: number;
  thumbnail?: string;
  url?: string;
  source?: string;
}

export interface MusicTrackInput {
  id?: string;
  title: string;
  author?: string;
  url?: string;
  thumbnail?: string;
  durationSec?: number;
  source?: string;
  requestedBy?: string;
  requestedById?: string;
  streamUrl?: string;
  httpHeaders?: Record<string, string>;
  streamResolvedAt?: number;
  resolveStream?: () => Promise<MusicResolvedStream>;
}

export interface MusicTrackSnapshot {
  id: string;
  title: string;
  author: string;
  url: string;
  thumbnail: string;
  durationSec: number;
  duration: string;
  source: string;
  requestedBy: string;
  requestedById: string;
}

export interface MusicStatusSnapshot {
  guildId: string;
  connected: boolean;
  playing: boolean;
  paused: boolean;
  voiceChannelId: string;
  voiceChannelName: string;
  announceChannelId: string;
  stayConnected: boolean;
  volume: number;
  loopMode: MusicLoopMode;
  positionSec: number;
  position: string;
  durationSec: number;
  duration: string;
  progressBar: string;
  current: MusicTrackSnapshot | null;
  queue: MusicTrackSnapshot[];
  queueLength: number;
  historyLength: number;
}

export interface MusicPlayResult {
  status: 'playing' | 'queued';
  position: number;
  track: MusicTrackSnapshot;
  state: MusicStatusSnapshot;
}

export interface MusicEventPayload {
  action: 'start' | 'end' | 'error' | 'leave';
  guildId: string;
  voiceChannelId: string;
  announceChannelId: string;
  autoAdvance: boolean;
  track: MusicTrackSnapshot | null;
  error?: string;
}

export interface DiscordMusicManagerDeps {
  resolveGuild: (guildOrChannelId: string) => Promise<Guild>;
  onEvent?: (event: MusicEventPayload) => void | Promise<void>;
  joinVoiceChannelImpl?: typeof joinVoiceChannel;
  findFfmpeg?: () => string | null;
  spawnProcess?: typeof spawn;
  assertSafeStreamUrl?: (rawUrl: string) => Promise<void>;
  idleTimeoutMs?: number;
  emptyChannelTimeoutMs?: number;
}

interface InternalTrack extends MusicTrackSnapshot {
  streamUrl?: string;
  httpHeaders?: Record<string, string>;
  streamResolvedAt?: number;
  resolveStream?: () => Promise<MusicResolvedStream>;
}

interface GuildMusicSession {
  guildId: string;
  guildName: string;
  voiceChannelId: string;
  voiceChannelName: string;
  announceChannelId: string;
  stayConnected: boolean;
  connection: VoiceConnection | null;
  player: AudioPlayer;
  current: InternalTrack | null;
  resource: AudioResource | null;
  ffmpegProc: ChildProcess | null;
  queue: InternalTrack[];
  history: InternalTrack[];
  volume: number;
  loopMode: MusicLoopMode;
  paused: boolean;
  trackStartedAt: number;
  pausedAt: number | null;
  totalPausedMs: number;
  seekOffsetSec: number;
  playSeq: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  emptyTimer: ReturnType<typeof setTimeout> | null;
  isStoppingOrSkipping: boolean;
}

const MAX_QUEUE_SIZE = 100;
const MAX_HISTORY_SIZE = 25;
const STREAM_CACHE_MAX_AGE_MS = 4 * 60_000;
const DEFAULT_IDLE_TIMEOUT_MS = 180_000;
const DEFAULT_EMPTY_TIMEOUT_MS = 45_000;
const VOICE_READY_TIMEOUT_MS = 15_000;

let cachedFfmpegPath: string | null | undefined = undefined;

export function defaultFindFfmpegBinary(): string | null {
  if (cachedFfmpegPath !== undefined) return cachedFfmpegPath;
  const isWin = process.platform === 'win32';
  const binName = isWin ? 'ffmpeg.exe' : 'ffmpeg';
  const candidates = [
    path.join('/usr/local/bin', binName),
    path.join('/usr/bin', binName),
    path.resolve(process.cwd(), 'bin', binName),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      cachedFfmpegPath = candidate;
      return candidate;
    }
  }
  try {
    const res = spawnSync(isWin ? 'where' : 'which', ['ffmpeg'], { encoding: 'utf8' });
    if (res.status === 0 && res.stdout) {
      const resolved = res.stdout.split(/\r?\n/)[0]?.trim();
      if (resolved && fs.existsSync(resolved)) {
        cachedFfmpegPath = resolved;
        return resolved;
      }
    }
  } catch {}
  cachedFfmpegPath = null;
  return null;
}

export function formatMusicDuration(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '00:00';
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function buildProgressBar(positionSec: number, durationSec: number, width = 14): string {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return '🔘 AO VIVO';
  }
  const ratio = Math.min(1, Math.max(0, positionSec / durationSec));
  const index = Math.min(width - 1, Math.floor(ratio * (width - 1)));
  let bar = '';
  for (let i = 0; i < width; i++) {
    bar += i === index ? '🔘' : '▬';
  }
  return `${bar} \`${formatMusicDuration(positionSec)} / ${formatMusicDuration(durationSec)}\``;
}

export function isBlockedMusicIp(ip: string): boolean {
  const clean = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;
  if (clean.startsWith('::ffff:')) {
    return isBlockedMusicIp(clean.slice(7));
  }
  const v = net.isIP(clean);
  if (v === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a = 0, b = 0] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (v === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (/^(fc|fd)/i.test(clean)) return true;
    if (/^fe[89ab]/i.test(clean)) return true;
    return false;
  }
  return true;
}

export async function defaultAssertSafeStreamUrl(rawUrl: string): Promise<void> {
  const target = String(rawUrl || '').trim();
  if (!target) throw new Error('URL de áudio vazia.');

  // Permite apenas arquivos temporários gerenciados no bdfw-media/files quando explícitos,
  // bloqueando leitura arbitrária do sistema de arquivos.
  if (!/^https?:\/\//i.test(target)) {
    const resolved = path.resolve(target);
    const allowedRoots = [
      path.resolve(os.tmpdir(), 'bdfw-media'),
      path.resolve('/app/files'),
    ];
    if (!allowedRoots.some((root) => resolved.startsWith(root + path.sep))) {
      throw new Error('Fonte de áudio inválida: informe uma URL HTTP/HTTPS válida.');
    }
    return;
  }

  const parsed = new URL(target);
  const host = parsed.hostname.toLowerCase();
  const allowPrivate = String(process.env.BDFW_HTTP_ALLOW_PRIVATE || '').toLowerCase() === 'true';
  if (allowPrivate) return;

  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === 'metadata.google.internal') {
    throw new Error('URL de áudio bloqueada por segurança (endereço privado/interno).');
  }
  if (net.isIP(host)) {
    if (isBlockedMusicIp(host)) {
      throw new Error('URL de áudio bloqueada por segurança (IP privado/interno).');
    }
    return;
  }

  const records = await dns.lookup(host, { all: true }).catch(() => []);
  if (!records.length) {
    throw new Error(`Não foi possível resolver o host da URL de áudio (${host}).`);
  }
  for (const rec of records) {
    if (isBlockedMusicIp(rec.address)) {
      throw new Error('URL de áudio bloqueada por segurança (IP privado/interno).');
    }
  }
}

export function sanitizeFfmpegHeaders(headers?: Record<string, string>): string | null {
  if (!headers || typeof headers !== 'object') return null;
  const lines: string[] = [];
  for (const [key, val] of Object.entries(headers)) {
    const safeKey = String(key || '').replace(/[\r\n:]/g, '').trim();
    const safeVal = String(val || '').replace(/[\r\n]/g, ' ').trim();
    if (!safeKey || !safeVal) continue;
    lines.push(`${safeKey}: ${safeVal}`);
  }
  return lines.length > 0 ? `${lines.join('\r\n')}\r\n` : null;
}

function toSnapshot(track: InternalTrack): MusicTrackSnapshot {
  return {
    id: track.id,
    title: track.title,
    author: track.author,
    url: track.url,
    thumbnail: track.thumbnail,
    durationSec: track.durationSec,
    duration: track.duration,
    source: track.source,
    requestedBy: track.requestedBy,
    requestedById: track.requestedById,
  };
}

function toInternalTrack(input: MusicTrackInput): InternalTrack {
  const durationSec = Math.max(0, Math.round(Number(input.durationSec) || 0));
  return {
    id: String(input.id || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`),
    title: String(input.title || 'Faixa sem título').slice(0, 200),
    author: String(input.author || 'Artista desconhecido').slice(0, 120),
    url: String(input.url || ''),
    thumbnail: String(input.thumbnail || ''),
    durationSec,
    duration: durationSec > 0 ? formatMusicDuration(durationSec) : 'AO VIVO',
    source: String(input.source || 'audio'),
    requestedBy: String(input.requestedBy || ''),
    requestedById: String(input.requestedById || ''),
    streamUrl: input.streamUrl,
    httpHeaders: input.httpHeaders,
    streamResolvedAt: input.streamResolvedAt ?? (input.streamUrl ? Date.now() : undefined),
    resolveStream: input.resolveStream,
  };
}

export class DiscordMusicManager {
  private readonly sessions = new Map<string, GuildMusicSession>();
  private readonly deps: DiscordMusicManagerDeps;

  constructor(deps: DiscordMusicManagerDeps) {
    this.deps = deps;
  }

  public async getMemberVoiceChannelId(guildOrChannelId: string, userId: string): Promise<{
    guildId: string;
    channelId: string | null;
    channelName: string;
  }> {
    const guild = await this.deps.resolveGuild(guildOrChannelId);
    const cleanUserId = String(userId || '').trim();
    if (!cleanUserId) {
      return { guildId: String(guild.id), channelId: null, channelName: '' };
    }
    let voiceState = guild.voiceStates?.cache?.get(cleanUserId);
    if (!voiceState?.channelId) {
      const member = await guild.members.fetch(cleanUserId).catch(() => null);
      voiceState = member?.voice;
    }
    const channelId = voiceState?.channelId ? String(voiceState.channelId) : null;
    const channelName = voiceState?.channel?.name ? String(voiceState.channel.name) : '';
    return {
      guildId: String(guild.id),
      channelId,
      channelName,
    };
  }

  public async joinVoice(
    guildOrChannelId: string,
    voiceChannelId: string,
    announceChannelId?: string,
  ): Promise<{ guildId: string; channelId: string; channelName: string }> {
    const guild = await this.deps.resolveGuild(guildOrChannelId);
    const cleanChannelId = String(voiceChannelId || '').replace(/[<#>]/g, '').trim();
    if (!cleanChannelId) {
      throw new Error('Informe um canal de voz válido ou entre em um canal de voz primeiro.');
    }

    const fetchedChannel = guild.channels.cache.get(cleanChannelId)
      ?? await guild.channels.fetch(cleanChannelId).catch(() => null);
    if (
      !fetchedChannel
      || (fetchedChannel.type !== ChannelType.GuildVoice && fetchedChannel.type !== ChannelType.GuildStageVoice)
    ) {
      throw new Error(`Canal de voz (${cleanChannelId}) não encontrado neste servidor.`);
    }

    const voiceChannel = fetchedChannel as VoiceBasedChannel;
    const session = this.ensureSession(guild, cleanChannelId, voiceChannel.name, announceChannelId);
    await this.ensureConnected(guild, session, cleanChannelId, voiceChannel.name);
    this.clearEmptyTimer(session);
    this.resetIdleTimerIfIdle(session);

    return {
      guildId: session.guildId,
      channelId: session.voiceChannelId,
      channelName: session.voiceChannelName,
    };
  }

  public async leaveVoice(guildOrChannelId: string): Promise<boolean> {
    const guild = await this.deps.resolveGuild(guildOrChannelId);
    const guildId = String(guild.id);
    const session = this.sessions.get(guildId);
    const existingConn = getVoiceConnection(guildId);
    if (!session && !existingConn) return false;

    const voiceChannelId = session?.voiceChannelId || '';
    const announceChannelId = session?.announceChannelId || '';
    if (session) {
      this.cleanupSession(guildId);
    } else if (existingConn) {
      try { existingConn.destroy(); } catch {}
    }

    this.emitEvent({
      action: 'leave',
      guildId,
      voiceChannelId,
      announceChannelId,
      autoAdvance: false,
      track: null,
    });
    return true;
  }

  public async enqueueAndPlay(
    guildOrChannelId: string,
    voiceChannelId: string,
    trackInput: MusicTrackInput,
    options?: { announceChannelId?: string; front?: boolean; replaceCurrent?: boolean },
  ): Promise<MusicPlayResult> {
    const guild = await this.deps.resolveGuild(guildOrChannelId);
    const cleanChannelId = String(voiceChannelId || '').replace(/[<#>]/g, '').trim();
    if (!cleanChannelId) {
      throw new Error('Você precisa estar em um canal de voz ou informar o ID do canal.');
    }

    const fetchedChannel = guild.channels.cache.get(cleanChannelId)
      ?? await guild.channels.fetch(cleanChannelId).catch(() => null);
    if (
      !fetchedChannel
      || (fetchedChannel.type !== ChannelType.GuildVoice && fetchedChannel.type !== ChannelType.GuildStageVoice)
    ) {
      throw new Error(`Canal de voz (${cleanChannelId}) não encontrado neste servidor.`);
    }

    const session = this.ensureSession(guild, cleanChannelId, fetchedChannel.name, options?.announceChannelId);
    if (options?.announceChannelId && !session.announceChannelId) {
      session.announceChannelId = String(options.announceChannelId);
    }

    await this.ensureConnected(guild, session, cleanChannelId, fetchedChannel.name);
    this.clearEmptyTimer(session);
    this.clearIdleTimer(session);

    const track = toInternalTrack(trackInput);

    if (!session.current || options?.replaceCurrent) {
      if (options?.replaceCurrent && session.current) {
        this.pushHistory(session, session.current);
      }
      await this.startTrack(session, track, false);
      return {
        status: 'playing',
        position: 0,
        track: toSnapshot(track),
        state: this.buildStatusSnapshot(session),
      };
    }

    if (session.queue.length >= MAX_QUEUE_SIZE) {
      throw new Error(`A fila atingiu o limite máximo de ${MAX_QUEUE_SIZE} músicas.`);
    }

    if (options?.front) {
      session.queue.unshift(track);
      return {
        status: 'queued',
        position: 1,
        track: toSnapshot(track),
        state: this.buildStatusSnapshot(session),
      };
    }

    session.queue.push(track);
    return {
      status: 'queued',
      position: session.queue.length,
      track: toSnapshot(track),
      state: this.buildStatusSnapshot(session),
    };
  }

  public async pauseMusic(guildOrChannelId: string): Promise<boolean> {
    const session = await this.getSessionByTarget(guildOrChannelId);
    if (!session || !session.current || session.paused) return false;
    const status = session.player.state.status;
    if (status === AudioPlayerStatus.Playing) {
      session.player.pause(true);
    } else if (
      status !== AudioPlayerStatus.Paused
      && status !== AudioPlayerStatus.Buffering
      && status !== AudioPlayerStatus.AutoPaused
    ) {
      return false;
    }
    session.paused = true;
    session.pausedAt = Date.now();
    return true;
  }

  public async resumeMusic(guildOrChannelId: string): Promise<boolean> {
    const session = await this.getSessionByTarget(guildOrChannelId);
    if (!session || !session.current || !session.paused) return false;
    if (session.player.state.status === AudioPlayerStatus.Paused) {
      session.player.unpause();
    }
    if (session.pausedAt) {
      session.totalPausedMs += Math.max(0, Date.now() - session.pausedAt);
    }
    session.paused = false;
    session.pausedAt = null;
    return true;
  }

  public async togglePauseMusic(guildOrChannelId: string): Promise<{ paused: boolean }> {
    const session = await this.getSessionByTarget(guildOrChannelId);
    if (!session || !session.current) {
      throw new Error('Não há nenhuma música tocando no momento.');
    }
    if (session.paused) {
      await this.resumeMusic(session.guildId);
    } else {
      await this.pauseMusic(session.guildId);
    }
    return { paused: session.paused };
  }

  public async skipMusic(guildOrChannelId: string, count = 1): Promise<{
    skipped: MusicTrackSnapshot | null;
    next: MusicTrackSnapshot | null;
  }> {
    const session = await this.getSessionByTarget(guildOrChannelId);
    if (!session || !session.current) {
      return { skipped: null, next: null };
    }

    const skipCount = Math.max(1, Math.min(Math.floor(Number(count) || 1), MAX_QUEUE_SIZE));
    const skipped = toSnapshot(session.current);
    this.pushHistory(session, session.current);

    if (session.loopMode === 'queue' && session.current) {
      session.queue.push({ ...session.current });
    }

    for (let i = 1; i < skipCount && session.queue.length > 0; i++) {
      const dropped = session.queue.shift()!;
      this.pushHistory(session, dropped);
      if (session.loopMode === 'queue') {
        session.queue.push({ ...dropped });
      }
    }

    const nextTrack = session.queue.shift() || null;
    session.isStoppingOrSkipping = true;
    this.killFfmpeg(session);
    session.current = null;
    session.resource = null;
    session.paused = false;
    session.pausedAt = null;
    try { session.player.stop(true); } catch {}
    session.isStoppingOrSkipping = false;

    if (nextTrack) {
      await this.startTrack(session, nextTrack, false);
      return { skipped, next: toSnapshot(nextTrack) };
    }

    this.resetIdleTimerIfIdle(session);
    return { skipped, next: null };
  }

  public async stopMusic(guildOrChannelId: string, disconnect = false): Promise<boolean> {
    const session = await this.getSessionByTarget(guildOrChannelId);
    if (!session) return false;

    session.playSeq++;
    session.isStoppingOrSkipping = true;
    this.killFfmpeg(session);
    session.queue = [];
    session.current = null;
    session.resource = null;
    session.paused = false;
    session.pausedAt = null;
    session.totalPausedMs = 0;
    session.seekOffsetSec = 0;
    try { session.player.stop(true); } catch {}
    session.isStoppingOrSkipping = false;

    if (disconnect) {
      await this.leaveVoice(session.guildId);
    } else {
      this.resetIdleTimerIfIdle(session);
    }
    return true;
  }

  public async setMusicVolume(guildOrChannelId: string, volumePercent: number): Promise<number> {
    const session = await this.getSessionByTarget(guildOrChannelId);
    if (!session) {
      throw new Error('O bot não está conectado em nenhum canal de voz neste servidor.');
    }
    const vol = Math.max(0, Math.min(200, Math.round(Number(volumePercent) || 0)));
    session.volume = vol;
    try {
      session.resource?.volume?.setVolumeLogarithmic(vol / 100);
    } catch {}
    return vol;
  }

  public async setMusicLoop(guildOrChannelId: string, mode: string): Promise<MusicLoopMode> {
    const session = await this.getSessionByTarget(guildOrChannelId);
    if (!session) {
      throw new Error('O bot não está conectado em nenhum canal de voz neste servidor.');
    }
    const clean = String(mode || 'off').trim().toLowerCase();
    let normalized: MusicLoopMode = 'off';
    if (clean === 'track' || clean === 'song' || clean === 'musica' || clean === 'música' || clean === 'single') {
      normalized = 'track';
    } else if (clean === 'queue' || clean === 'fila' || clean === 'all') {
      normalized = 'queue';
    } else if (clean === 'toggle') {
      normalized = session.loopMode === 'off' ? 'track' : session.loopMode === 'track' ? 'queue' : 'off';
    }
    session.loopMode = normalized;
    return normalized;
  }

  public async shuffleMusicQueue(guildOrChannelId: string): Promise<number> {
    const session = await this.getSessionByTarget(guildOrChannelId);
    if (!session || session.queue.length < 2) return session?.queue.length || 0;
    for (let i = session.queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = session.queue[i]!;
      session.queue[i] = session.queue[j]!;
      session.queue[j] = tmp;
    }
    return session.queue.length;
  }

  public async removeMusicQueueItem(guildOrChannelId: string, index1Based: number): Promise<MusicTrackSnapshot | null> {
    const session = await this.getSessionByTarget(guildOrChannelId);
    if (!session) return null;
    const idx = Math.floor(Number(index1Based) || 0) - 1;
    if (idx < 0 || idx >= session.queue.length) return null;
    const [removed] = session.queue.splice(idx, 1);
    return removed ? toSnapshot(removed) : null;
  }

  public async clearMusicQueue(guildOrChannelId: string): Promise<number> {
    const session = await this.getSessionByTarget(guildOrChannelId);
    if (!session) return 0;
    const count = session.queue.length;
    session.queue = [];
    return count;
  }

  public async seekMusic(guildOrChannelId: string, seconds: number): Promise<MusicTrackSnapshot | null> {
    const session = await this.getSessionByTarget(guildOrChannelId);
    if (!session || !session.current) return null;
    const targetSec = Math.max(0, Math.floor(Number(seconds) || 0));
    if (session.current.durationSec > 0 && targetSec >= session.current.durationSec) {
      const res = await this.skipMusic(session.guildId, 1);
      return res.next;
    }
    const track = session.current;
    await this.startTrack(session, track, false, targetSec);
    return toSnapshot(track);
  }

  public async setMusicAnnounce(
    guildOrChannelId: string,
    channelId: string | null,
    stayConnected?: boolean,
  ): Promise<{ announceChannelId: string; stayConnected: boolean }> {
    const guild = await this.deps.resolveGuild(guildOrChannelId);
    const guildId = String(guild.id);
    const session = this.sessions.get(guildId);
    if (!session) {
      throw new Error('O bot precisa estar em um canal de voz ou com sessão ativa primeiro.');
    }
    if (channelId !== undefined) {
      session.announceChannelId = channelId ? String(channelId).replace(/[<#>]/g, '').trim() : '';
    }
    if (typeof stayConnected === 'boolean') {
      session.stayConnected = stayConnected;
      if (stayConnected) {
        this.clearIdleTimer(session);
        this.clearEmptyTimer(session);
      } else {
        this.resetIdleTimerIfIdle(session);
      }
    }
    return {
      announceChannelId: session.announceChannelId,
      stayConnected: session.stayConnected,
    };
  }

  public async getMusicStatus(guildOrChannelId: string): Promise<MusicStatusSnapshot> {
    const guild = await this.deps.resolveGuild(guildOrChannelId);
    const session = this.sessions.get(String(guild.id));
    if (!session) {
      return {
        guildId: String(guild.id),
        connected: false,
        playing: false,
        paused: false,
        voiceChannelId: '',
        voiceChannelName: '',
        announceChannelId: '',
        stayConnected: false,
        volume: 100,
        loopMode: 'off',
        positionSec: 0,
        position: '00:00',
        durationSec: 0,
        duration: '00:00',
        progressBar: buildProgressBar(0, 0),
        current: null,
        queue: [],
        queueLength: 0,
        historyLength: 0,
      };
    }
    return this.buildStatusSnapshot(session);
  }

  public async getMusicQueue(guildOrChannelId: string): Promise<MusicTrackSnapshot[]> {
    const status = await this.getMusicStatus(guildOrChannelId);
    return status.queue;
  }

  public handleVoiceStateUpdate(oldState: VoiceState, newState: VoiceState, botUserId?: string): void {
    const guild = newState.guild || oldState.guild;
    const guildId = String(guild?.id || '');
    if (!guildId) return;
    const session = this.sessions.get(guildId);
    if (!session) return;

    const myId = botUserId || guild.members?.me?.id || '';
    if (myId && String(newState.id || oldState.id) === myId) {
      if (oldState.channelId && !newState.channelId) {
        this.cleanupSession(guildId);
        this.emitEvent({
          action: 'leave',
          guildId,
          voiceChannelId: session.voiceChannelId,
          announceChannelId: session.announceChannelId,
          autoAdvance: false,
          track: null,
        });
        return;
      }
      if (newState.channelId && newState.channelId !== session.voiceChannelId) {
        session.voiceChannelId = String(newState.channelId);
        session.voiceChannelName = String(newState.channel?.name || session.voiceChannelName);
      }
    }

    if (session.stayConnected || !session.voiceChannelId) return;
    const vc = guild.channels.cache.get(session.voiceChannelId) as VoiceBasedChannel | undefined;
    if (!vc || !('members' in vc)) return;

    const humanCount = vc.members.filter((m) => !m.user?.bot).size;
    if (humanCount === 0) {
      if (!session.emptyTimer) {
        const timeoutMs = this.deps.emptyChannelTimeoutMs ?? DEFAULT_EMPTY_TIMEOUT_MS;
        session.emptyTimer = setTimeout(() => {
          session.emptyTimer = null;
          const active = this.sessions.get(guildId);
          if (!active || active.stayConnected) return;
          void this.leaveVoice(guildId).catch(() => {});
        }, timeoutMs);
        (session.emptyTimer as any).unref?.();
      }
    } else {
      this.clearEmptyTimer(session);
    }
  }

  public destroyAll(): void {
    for (const guildId of Array.from(this.sessions.keys())) {
      this.cleanupSession(guildId);
    }
  }

  private async getSessionByTarget(guildOrChannelId: string): Promise<GuildMusicSession | undefined> {
    const direct = this.sessions.get(String(guildOrChannelId || '').trim());
    if (direct) return direct;
    const guild = await this.deps.resolveGuild(guildOrChannelId);
    return this.sessions.get(String(guild.id));
  }

  private ensureSession(
    guild: Guild,
    voiceChannelId: string,
    voiceChannelName: string,
    announceChannelId?: string,
  ): GuildMusicSession {
    const guildId = String(guild.id);
    const existing = this.sessions.get(guildId);
    if (existing) {
      existing.voiceChannelName = voiceChannelName || existing.voiceChannelName;
      if (announceChannelId && !existing.announceChannelId) {
        existing.announceChannelId = String(announceChannelId);
      }
      return existing;
    }

    const player = createAudioPlayer({
      behaviors: {
        noSubscriber: NoSubscriberBehavior.Pause,
      },
    });

    const session: GuildMusicSession = {
      guildId,
      guildName: String(guild.name || ''),
      voiceChannelId,
      voiceChannelName,
      announceChannelId: announceChannelId ? String(announceChannelId) : '',
      stayConnected: false,
      connection: null,
      player,
      current: null,
      resource: null,
      ffmpegProc: null,
      queue: [],
      history: [],
      volume: 100,
      loopMode: 'off',
      paused: false,
      trackStartedAt: 0,
      pausedAt: null,
      totalPausedMs: 0,
      seekOffsetSec: 0,
      playSeq: 0,
      idleTimer: null,
      emptyTimer: null,
      isStoppingOrSkipping: false,
    };

    player.on(AudioPlayerStatus.Playing, () => {
      if (session.paused) {
        player.pause(true);
      }
    });

    player.on(AudioPlayerStatus.Idle, () => {
      if (session.isStoppingOrSkipping) return;
      void this.handleTrackFinished(session);
    });

    player.on('error', (err) => {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.emitEvent({
        action: 'error',
        guildId: session.guildId,
        voiceChannelId: session.voiceChannelId,
        announceChannelId: session.announceChannelId,
        autoAdvance: true,
        track: session.current ? toSnapshot(session.current) : null,
        error: errMsg,
      });
      if (!session.isStoppingOrSkipping) {
        void this.handleTrackFinished(session);
      }
    });

    this.sessions.set(guildId, session);
    return session;
  }

  private async ensureConnected(
    guild: Guild,
    session: GuildMusicSession,
    voiceChannelId: string,
    voiceChannelName: string,
  ): Promise<VoiceConnection> {
    const existing = session.connection || getVoiceConnection(session.guildId);
    if (
      existing
      && existing.state.status !== VoiceConnectionStatus.Destroyed
      && session.voiceChannelId === voiceChannelId
    ) {
      session.connection = existing;
      if (existing.state.status !== VoiceConnectionStatus.Ready) {
        await entersState(existing, VoiceConnectionStatus.Ready, VOICE_READY_TIMEOUT_MS);
      }
      return existing;
    }

    if (existing && existing.state.status !== VoiceConnectionStatus.Destroyed) {
      try { existing.destroy(); } catch {}
    }

    session.voiceChannelId = voiceChannelId;
    session.voiceChannelName = voiceChannelName;

    const joinFn = this.deps.joinVoiceChannelImpl || joinVoiceChannel;
    const connection = joinFn({
      channelId: voiceChannelId,
      guildId: session.guildId,
      adapterCreator: guild.voiceAdapterCreator as unknown as DiscordGatewayAdapterCreator,
      selfDeaf: true,
      selfMute: false,
    });

    connection.on('error', (err) => {
      this.emitEvent({
        action: 'error',
        guildId: session.guildId,
        voiceChannelId: session.voiceChannelId,
        announceChannelId: session.announceChannelId,
        autoAdvance: false,
        track: session.current ? toSnapshot(session.current) : null,
        error: err instanceof Error ? err.message : String(err),
      });
    });

    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      if (!this.sessions.has(session.guildId)) return;
      try {
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        this.cleanupSession(session.guildId);
      }
    });

    connection.on(VoiceConnectionStatus.Destroyed, () => {
      if (this.sessions.get(session.guildId)?.connection === connection) {
        this.cleanupSession(session.guildId);
      }
    });

    await entersState(connection, VoiceConnectionStatus.Ready, VOICE_READY_TIMEOUT_MS);
    connection.subscribe(session.player);
    session.connection = connection;
    return connection;
  }

  private async startTrack(
    session: GuildMusicSession,
    track: InternalTrack,
    autoAdvance: boolean,
    seekSec = 0,
  ): Promise<void> {
    this.clearIdleTimer(session);
    const seq = ++session.playSeq;

    session.isStoppingOrSkipping = true;
    this.killFfmpeg(session);
    try { session.player.stop(true); } catch {}
    session.isStoppingOrSkipping = false;

    const stale = !track.streamResolvedAt || (Date.now() - track.streamResolvedAt > STREAM_CACHE_MAX_AGE_MS);
    if ((!track.streamUrl || stale) && track.resolveStream) {
      const resolved = await track.resolveStream();
      if (seq !== session.playSeq || !this.sessions.has(session.guildId)) return;
      track.streamUrl = resolved.streamUrl;
      track.httpHeaders = resolved.httpHeaders;
      track.streamResolvedAt = Date.now();
      if (resolved.title) track.title = resolved.title;
      if (resolved.author) track.author = resolved.author;
      if (resolved.thumbnail) track.thumbnail = resolved.thumbnail;
      if (resolved.url) track.url = resolved.url;
      if (resolved.source) track.source = resolved.source;
      if (typeof resolved.durationSec === 'number' && resolved.durationSec > 0) {
        track.durationSec = Math.round(resolved.durationSec);
        track.duration = formatMusicDuration(track.durationSec);
      }
    }

    if (!track.streamUrl) {
      throw new Error(`Stream de áudio indisponível para "${track.title}".`);
    }

    const assertUrl = this.deps.assertSafeStreamUrl || defaultAssertSafeStreamUrl;
    await assertUrl(track.streamUrl);
    if (seq !== session.playSeq || !this.sessions.has(session.guildId)) return;

    const findFfmpeg = this.deps.findFfmpeg || defaultFindFfmpegBinary;
    const ffmpegBin = findFfmpeg();
    if (!ffmpegBin) {
      throw new Error('FFmpeg não está instalado neste ambiente para reproduzir áudio.');
    }

    const args: string[] = ['-loglevel', 'error', '-nostdin'];
    const isHttp = /^https?:\/\//i.test(track.streamUrl);
    if (isHttp && !track.streamUrl.toLowerCase().includes('.m3u8')) {
      args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
    }
    const headerBlock = sanitizeFfmpegHeaders(track.httpHeaders);
    if (isHttp && headerBlock) {
      args.push('-headers', headerBlock);
    }
    if (seekSec > 0) {
      args.push('-ss', String(Math.floor(seekSec)));
    }
    args.push('-i', track.streamUrl, '-vn', '-sn', '-dn', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1');

    const spawnFn = this.deps.spawnProcess || spawn;
    const ffmpegProc = spawnFn(ffmpegBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    session.ffmpegProc = ffmpegProc;

    let stderrBuf = '';
    ffmpegProc.stderr?.on('data', (chunk) => {
      if (stderrBuf.length < 1024) {
        stderrBuf += chunk.toString();
      }
    });
    ffmpegProc.on('error', (err) => {
      if (seq !== session.playSeq) return;
      this.emitEvent({
        action: 'error',
        guildId: session.guildId,
        voiceChannelId: session.voiceChannelId,
        announceChannelId: session.announceChannelId,
        autoAdvance,
        track: toSnapshot(track),
        error: err instanceof Error ? err.message : String(err),
      });
    });
    ffmpegProc.on('close', (code) => {
      if (session.ffmpegProc === ffmpegProc) {
        session.ffmpegProc = null;
      }
      if (code && code !== 0 && seq === session.playSeq && !session.isStoppingOrSkipping) {
        this.emitEvent({
          action: 'error',
          guildId: session.guildId,
          voiceChannelId: session.voiceChannelId,
          announceChannelId: session.announceChannelId,
          autoAdvance,
          track: toSnapshot(track),
          error: stderrBuf.trim() || `ffmpeg encerrou com código ${code}`,
        });
      }
    });

    if (!ffmpegProc.stdout) {
      this.killFfmpeg(session);
      throw new Error('Falha ao abrir fluxo de saída PCM do FFmpeg.');
    }

    const resource = createAudioResource(ffmpegProc.stdout, {
      inputType: StreamType.Raw,
      inlineVolume: true,
    });
    try {
      resource.volume?.setVolumeLogarithmic(session.volume / 100);
    } catch {}

    session.current = track;
    session.resource = resource;
    session.paused = false;
    session.pausedAt = null;
    session.totalPausedMs = 0;
    session.seekOffsetSec = Math.max(0, Math.floor(seekSec));
    session.trackStartedAt = Date.now();

    session.connection?.subscribe(session.player);
    session.player.play(resource);

    this.emitEvent({
      action: 'start',
      guildId: session.guildId,
      voiceChannelId: session.voiceChannelId,
      announceChannelId: session.announceChannelId,
      autoAdvance,
      track: toSnapshot(track),
    });
  }

  private async handleTrackFinished(session: GuildMusicSession): Promise<void> {
    if (!this.sessions.has(session.guildId)) return;
    const finished = session.current;
    this.killFfmpeg(session);
    session.current = null;
    session.resource = null;
    session.paused = false;
    session.pausedAt = null;
    session.totalPausedMs = 0;
    session.seekOffsetSec = 0;

    if (finished) {
      if (session.loopMode === 'track') {
        try {
          await this.startTrack(session, finished, true);
          return;
        } catch (err) {
          this.emitEvent({
            action: 'error',
            guildId: session.guildId,
            voiceChannelId: session.voiceChannelId,
            announceChannelId: session.announceChannelId,
            autoAdvance: true,
            track: toSnapshot(finished),
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      this.pushHistory(session, finished);
      if (session.loopMode === 'queue') {
        session.queue.push({ ...finished });
      }
    }

    while (session.queue.length > 0) {
      const next = session.queue.shift()!;
      try {
        await this.startTrack(session, next, true);
        return;
      } catch (err) {
        this.emitEvent({
          action: 'error',
          guildId: session.guildId,
          voiceChannelId: session.voiceChannelId,
          announceChannelId: session.announceChannelId,
          autoAdvance: true,
          track: toSnapshot(next),
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    this.emitEvent({
      action: 'end',
      guildId: session.guildId,
      voiceChannelId: session.voiceChannelId,
      announceChannelId: session.announceChannelId,
      autoAdvance: true,
      track: finished ? toSnapshot(finished) : null,
    });
    this.resetIdleTimerIfIdle(session);
  }

  private buildStatusSnapshot(session: GuildMusicSession): MusicStatusSnapshot {
    let positionSec = 0;
    if (session.current && session.trackStartedAt > 0) {
      const refNow = session.paused && session.pausedAt ? session.pausedAt : Date.now();
      const elapsedMs = Math.max(0, refNow - session.trackStartedAt - session.totalPausedMs);
      positionSec = Math.floor(session.seekOffsetSec + elapsedMs / 1000);
      if (session.current.durationSec > 0) {
        positionSec = Math.min(positionSec, session.current.durationSec);
      }
    }
    const durationSec = session.current?.durationSec || 0;
    const connected = Boolean(session.connection && session.connection.state.status !== VoiceConnectionStatus.Destroyed);
    return {
      guildId: session.guildId,
      connected,
      playing: Boolean(session.current),
      paused: session.paused,
      voiceChannelId: session.voiceChannelId,
      voiceChannelName: session.voiceChannelName,
      announceChannelId: session.announceChannelId,
      stayConnected: session.stayConnected,
      volume: session.volume,
      loopMode: session.loopMode,
      positionSec,
      position: formatMusicDuration(positionSec),
      durationSec,
      duration: session.current?.duration || '00:00',
      progressBar: buildProgressBar(positionSec, durationSec),
      current: session.current ? toSnapshot(session.current) : null,
      queue: session.queue.map(toSnapshot),
      queueLength: session.queue.length,
      historyLength: session.history.length,
    };
  }

  private pushHistory(session: GuildMusicSession, track: InternalTrack): void {
    session.history.unshift(track);
    if (session.history.length > MAX_HISTORY_SIZE) {
      session.history.length = MAX_HISTORY_SIZE;
    }
  }

  private killFfmpeg(session: GuildMusicSession): void {
    const proc = session.ffmpegProc;
    if (!proc) return;
    session.ffmpegProc = null;
    try { proc.stdout?.destroy(); } catch {}
    try { proc.stderr?.destroy(); } catch {}
    try {
      if (!proc.killed) {
        proc.kill('SIGTERM');
        const forceTimer = setTimeout(() => {
          try { if (!proc.killed) proc.kill('SIGKILL'); } catch {}
        }, 800);
        (forceTimer as any).unref?.();
      }
    } catch {}
  }

  private clearIdleTimer(session: GuildMusicSession): void {
    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
      session.idleTimer = null;
    }
  }

  private clearEmptyTimer(session: GuildMusicSession): void {
    if (session.emptyTimer) {
      clearTimeout(session.emptyTimer);
      session.emptyTimer = null;
    }
  }

  private resetIdleTimerIfIdle(session: GuildMusicSession): void {
    this.clearIdleTimer(session);
    if (session.stayConnected || session.current || session.queue.length > 0) return;
    const timeoutMs = this.deps.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    session.idleTimer = setTimeout(() => {
      session.idleTimer = null;
      const active = this.sessions.get(session.guildId);
      if (!active || active.stayConnected || active.current || active.queue.length > 0) return;
      void this.leaveVoice(session.guildId).catch(() => {});
    }, timeoutMs);
    (session.idleTimer as any).unref?.();
  }

  private cleanupSession(guildId: string): void {
    const session = this.sessions.get(guildId);
    if (!session) return;
    this.sessions.delete(guildId);
    session.playSeq++;
    session.isStoppingOrSkipping = true;
    this.clearIdleTimer(session);
    this.clearEmptyTimer(session);
    this.killFfmpeg(session);
    session.queue = [];
    session.current = null;
    session.resource = null;
    try { session.player.stop(true); } catch {}
    try { session.player.removeAllListeners(); } catch {}
    if (session.connection && session.connection.state.status !== VoiceConnectionStatus.Destroyed) {
      try { session.connection.destroy(); } catch {}
    }
    session.connection = null;
  }

  private emitEvent(payload: MusicEventPayload): void {
    try {
      const maybe = this.deps.onEvent?.(payload);
      if (maybe && typeof (maybe as Promise<void>).catch === 'function') {
        (maybe as Promise<void>).catch(() => {});
      }
    } catch {}
  }
}
