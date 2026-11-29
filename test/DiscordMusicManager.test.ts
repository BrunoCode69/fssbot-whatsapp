import { describe, expect, test } from 'bun:test';
import { AudioPlayerStatus, VoiceConnectionStatus } from '@discordjs/voice';
import { ChannelType } from 'discord.js';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import {
  DiscordMusicManager,
  buildProgressBar,
  defaultAssertSafeStreamUrl,
  formatMusicDuration,
  isBlockedMusicIp,
  sanitizeFfmpegHeaders,
} from '../src/discord/DiscordMusicManager';
import DiscordBot from '../src/discord/DiscordBot';

function createMockConnection() {
  const conn: any = new EventEmitter();
  conn.state = { status: VoiceConnectionStatus.Ready };
  conn.destroyed = false;
  conn.subscribed = null;
  conn.subscribe = (player: any) => {
    conn.subscribed = player;
    const sub = { connection: conn, player, unsubscribe: () => {} };
    if (Array.isArray(player?.subscribers) && !player.subscribers.includes(sub)) {
      player.subscribers.push(sub);
    }
    return sub;
  };
  conn.destroy = () => {
    conn.destroyed = true;
    conn.state = { status: VoiceConnectionStatus.Destroyed };
    conn.emit(VoiceConnectionStatus.Destroyed);
  };
  return conn;
}

function createFakeFfmpegSpawn(spawnCalls: Array<{ bin: string; args: string[]; proc: any }>) {
  return ((bin: string, args: string[]) => {
    const proc: any = new EventEmitter();
    proc.stdout = new PassThrough();
    proc.stderr = new PassThrough();
    proc.killed = false;
    proc.kill = () => {
      proc.killed = true;
      proc.emit('close', 0);
      return true;
    };
    spawnCalls.push({ bin, args, proc });
    // Emite 1 quadro PCM silencioso (20 ms, 48kHz estéreo s16le = 3840 bytes) para acionar Buffering -> Playing
    queueMicrotask(() => {
      if (!proc.killed) proc.stdout.write(Buffer.alloc(3840));
    });
    return proc;
  }) as any;
}

describe('DiscordMusicManager', () => {
  test('helpers de formatação, progressBar, headers e proteção SSRF funcionam corretamente', async () => {
    expect(formatMusicDuration(0)).toBe('00:00');
    expect(formatMusicDuration(125)).toBe('02:05');
    expect(formatMusicDuration(3661)).toBe('01:01:01');
    expect(buildProgressBar(60, 120, 10)).toContain('01:00 / 02:00');
    expect(buildProgressBar(0, 0)).toContain('AO VIVO');

    expect(sanitizeFfmpegHeaders({ 'User-Agent': 'BDFW\r\nInjected: bad', 'Referer': 'https://soundcloud.com' })).toBe(
      'User-Agent: BDFW  Injected: bad\r\nReferer: https://soundcloud.com\r\n',
    );

    expect(isBlockedMusicIp('127.0.0.1')).toBe(true);
    expect(isBlockedMusicIp('10.1.2.3')).toBe(true);
    expect(isBlockedMusicIp('169.254.169.254')).toBe(true);
    expect(isBlockedMusicIp('192.168.1.1')).toBe(true);
    expect(isBlockedMusicIp('::1')).toBe(true);
    expect(isBlockedMusicIp('8.8.8.8')).toBe(false);

    await expect(defaultAssertSafeStreamUrl('http://127.0.0.1:3001/health')).rejects.toThrow(/segurança/);
    await expect(defaultAssertSafeStreamUrl('http://localhost:80/internal')).rejects.toThrow(/segurança/);
    await expect(defaultAssertSafeStreamUrl('/etc/passwd')).rejects.toThrow(/Fonte de áudio inválida/);
    await expect(defaultAssertSafeStreamUrl('https://1.1.1.1/stream.mp3')).resolves.toBeUndefined();
  });

  test('enfileira, controla volume, loop, skip, seek, shuffle, remove e destrói processos no leave/stop', async () => {
    const connections: any[] = [];
    const spawnCalls: Array<{ bin: string; args: string[]; proc: any }> = [];
    const events: any[] = [];

    const mockVoiceChannel = {
      id: 'vc_1',
      name: 'Lounge Voz',
      type: ChannelType.GuildVoice,
      members: new Map([['u_1', { user: { id: 'u_1', bot: false } }]]) as any,
    };
    mockVoiceChannel.members.filter = (fn: any) => {
      const kept: any[] = [];
      for (const v of mockVoiceChannel.members.values()) if (fn(v)) kept.push(v);
      return { size: kept.length };
    };

    const mockGuild: any = {
      id: 'g_music_1',
      name: 'Servidor Música',
      voiceAdapterCreator: () => ({}),
      channels: {
        cache: new Map([['vc_1', mockVoiceChannel]]),
        fetch: async (id: string) => (id === 'vc_1' ? mockVoiceChannel : null),
      },
      voiceStates: {
        cache: new Map([['u_1', { channelId: 'vc_1', channel: mockVoiceChannel }]]),
      },
      members: {
        me: { id: 'bot_1' },
        fetch: async () => null,
      },
    };

    const manager = new DiscordMusicManager({
      resolveGuild: async () => mockGuild,
      onEvent: (ev) => { events.push(ev); },
      findFfmpeg: () => '/usr/bin/ffmpeg',
      assertSafeStreamUrl: async () => {},
      joinVoiceChannelImpl: (() => {
        const c = createMockConnection();
        connections.push(c);
        return c;
      }) as any,
      spawnProcess: createFakeFfmpegSpawn(spawnCalls),
      idleTimeoutMs: 5000,
      emptyChannelTimeoutMs: 5000,
    });

    const memberVc = await manager.getMemberVoiceChannelId('g_music_1', 'u_1');
    expect(memberVc.channelId).toBe('vc_1');

    const res1 = await manager.enqueueAndPlay('g_music_1', 'vc_1', {
      title: 'Faixa 1',
      author: 'Artista A',
      durationSec: 200,
      streamUrl: 'https://cdn.example.com/1.mp3',
      requestedBy: 'Bruno',
    });
    expect(res1.status).toBe('playing');
    expect(res1.state.connected).toBe(true);
    expect(res1.state.playing).toBe(true);
    expect(spawnCalls.length).toBe(1);
    expect(spawnCalls[0]!.args).toContain('-reconnect');

    const res2 = await manager.enqueueAndPlay('g_music_1', 'vc_1', {
      title: 'Faixa 2',
      author: 'Artista B',
      durationSec: 180,
      streamUrl: 'https://cdn.example.com/2.mp3',
    });
    expect(res2.status).toBe('queued');
    expect(res2.position).toBe(1);

    const res3 = await manager.enqueueAndPlay('g_music_1', 'vc_1', {
      title: 'Faixa 3',
      author: 'Artista C',
      durationSec: 150,
      resolveStream: async () => ({
        streamUrl: 'https://cdn.example.com/3-fresh.m3u8',
        durationSec: 155,
      }),
    });
    expect(res3.status).toBe('queued');
    expect(res3.position).toBe(2);

    expect(await manager.setMusicVolume('g_music_1', 150)).toBe(150);
    expect(await manager.setMusicLoop('g_music_1', 'queue')).toBe('queue');

    const toggled1 = await manager.togglePauseMusic('g_music_1');
    expect(toggled1.paused).toBe(true);
    const toggled2 = await manager.togglePauseMusic('g_music_1');
    expect(toggled2.paused).toBe(false);

    // Seek reinicia o ffmpeg com -ss
    const seeked = await manager.seekMusic('g_music_1', 42);
    expect(seeked?.title).toBe('Faixa 1');
    expect(spawnCalls.length).toBe(2);
    expect(spawnCalls[1]!.args).toContain('-ss');
    expect(spawnCalls[1]!.args).toContain('42');
    expect(spawnCalls[0]!.proc.killed).toBe(true);

    // Skip deve resolver o stream lazy da Faixa 3 quando pular Faixa 2 ou testar remoção/skip
    const removed = await manager.removeMusicQueueItem('g_music_1', 1);
    expect(removed?.title).toBe('Faixa 2');

    const skipped = await manager.skipMusic('g_music_1', 1);
    expect(skipped.skipped?.title).toBe('Faixa 1');
    expect(skipped.next?.title).toBe('Faixa 3');
    expect(spawnCalls[2]!.args).toContain('https://cdn.example.com/3-fresh.m3u8');
    // HLS (.m3u8) não força -reconnect incompatível
    expect(spawnCalls[2]!.args).not.toContain('-reconnect');

    const st = await manager.getMusicStatus('g_music_1');
    expect(st.current?.title).toBe('Faixa 3');
    expect(st.volume).toBe(150);
    expect(st.loopMode).toBe('queue');

    expect(await manager.clearMusicQueue('g_music_1')).toBe(1);
    expect(await manager.leaveVoice('g_music_1')).toBe(true);
    expect(spawnCalls[2]!.proc.killed).toBe(true);
    expect(connections[0]!.destroyed).toBe(true);

    const afterLeave = await manager.getMusicStatus('g_music_1');
    expect(afterLeave.connected).toBe(false);
    expect(afterLeave.playing).toBe(false);
    expect(events.some((e) => e.action === 'start')).toBe(true);
    expect(events.some((e) => e.action === 'leave')).toBe(true);
  });

  test('DiscordBot bloqueia join/play se intent GuildVoiceStates não estiver habilitada', async () => {
    const bot = new DiscordBot({ intents: ['Guilds', 'GuildMessages'] });
    expect(() => bot.joinVoiceChannel('g_1', 'vc_1')).toThrow(/GuildVoiceStates/);
    expect(() => bot.playMusicTrack('g_1', 'vc_1', { title: 'Test', streamUrl: 'https://1.1.1.1/a.mp3' })).toThrow(/GuildVoiceStates/);
    await bot.stop();
  });
});
