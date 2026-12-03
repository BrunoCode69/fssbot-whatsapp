import { describe, expect, test } from 'bun:test';
import { ChannelType, GatewayIntentBits, MessageFlags } from 'discord.js';
import {
  ButtonMessage,
  ButtonType,
  FileMessage,
  ListMessage,
  PollMessage,
  TextMessage,
} from '../src/messages';
import Client from '../src/client/Client';
import { BotStatus } from '../src/bot/BotStatus';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DiscordBot,
  buildDiscordPayload,
  resolveDiscordIntents,
  toDiscordEmbed,
} from '../src/discord';

describe('DiscordIntents e buildDiscordPayload', () => {
  test('resolveDiscordIntents resolve lista de nomes e bitmask numérico com fallback padrão', () => {
    const fromNames = resolveDiscordIntents(['Guilds', 'GuildMessages', 'MessageContent', 'GuildExpressions']);
    expect(fromNames).toEqual([
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      (GatewayIntentBits as any).GuildExpressions ?? GatewayIntentBits.GuildEmojisAndStickers,
    ]);

    const mask = Number(GatewayIntentBits.Guilds) | Number(GatewayIntentBits.DirectMessages);
    const fromMask = resolveDiscordIntents(mask);
    expect(fromMask).toContain(GatewayIntentBits.Guilds);
    expect(fromMask).toContain(GatewayIntentBits.DirectMessages);

    const defaults = resolveDiscordIntents([]);
    expect(defaults).toContain(GatewayIntentBits.Guilds);
    expect(defaults).toContain(GatewayIntentBits.MessageContent);
  });

  test('buildDiscordPayload converte Embed, ButtonMessage, ListMessage (select) e PollMessage para discord.js', () => {
    const embed = toDiscordEmbed({
      title: 'Painel VIP',
      description: 'Escolha abaixo',
      color: '#5865F2',
      fields: [{ name: 'Plano', value: 'Pro', inline: true }],
      footer: 'BDFW Discord',
      timestamp: true,
    });
    expect(embed.data.title).toBe('Painel VIP');
    expect(embed.data.color).toBe(0x5865f2);
    expect(embed.data.fields?.length).toBe(1);

    const btnMsg = new ButtonMessage('12345', 'Menu');
    btnMsg.extra = {
      discordEmbed: { title: 'Menu', color: '#57F287' },
    };
    btnMsg.addReply('Aceitar', 'ok', 'success', '✅');
    btnMsg.addUrl('Site', 'https://bdfw.dev');
    const btnPayload = buildDiscordPayload(btnMsg);
    expect(btnPayload.content).toBe('Menu');
    expect(btnPayload.embeds?.length).toBe(1);
    expect(btnPayload.components?.length).toBe(1);
    expect(btnPayload.components[0].components.length).toBe(2);

    const listMsg = new ListMessage('12345', 'Escolha');
    listMsg.button = 'Abrir cargos';
    listMsg.addCategory('Cargos');
    listMsg.addItem(0, 'Developer', 'Canal de devs', 'dev');
    const listPayload = buildDiscordPayload(listMsg);
    expect(listPayload.components?.length).toBe(1);
    expect(listPayload.components[0].components[0].options?.length).toBe(1);

    const roleSelect = new ListMessage('12345', 'Escolha membros');
    roleSelect.selectType = 'user';
    roleSelect.minValues = 1;
    roleSelect.maxValues = 3;
    const rolePayload = buildDiscordPayload(roleSelect);
    expect(rolePayload.components?.length).toBe(1);

    const pollMsg = new PollMessage('12345', 'Qual framework?', [{ id: '1', name: 'Discord.js' }, { id: '2', name: 'Rompot' }]);
    const pollPayload = buildDiscordPayload(pollMsg);
    expect(pollPayload.poll?.question?.text).toBe('Qual framework?');
    expect(pollPayload.poll?.answers?.length).toBe(2);
  });

  test('DiscordBot inicializa com platform=discord e intents personalizadas', () => {
    const bot = new DiscordBot({ intents: ['Guilds', 'GuildMessages'] });
    expect(bot.platform).toBe('discord');
    expect(bot.discord).toBeDefined();
    const txt = new TextMessage('999', 'Olá Discord');
    expect(buildDiscordPayload(txt).content).toBe('Olá Discord');
  });
  test('convertIncomingMessage e Client.downloadMediaToFile baixam anexos .ehi do Discord sem ENOENT', async () => {
    const ehiBytes = Buffer.from([0x00, 0x04, 0x45, 0x48, 0x49, 0x21, 0xaa, 0xbb, 0xcc, 0xdd]);
    const server = Bun.serve({
      port: 0,
      fetch() {
        return new Response(ehiBytes, {
          headers: {
            'content-type': 'application/octet-stream',
            'content-length': String(ehiBytes.length),
          },
        });
      },
    });
    const fileUrl = `http://127.0.0.1:${server.port}/attachments/123/456/TIM_EXPIRADO_2.ehi?ex=abc`;
    const tmpFile = path.join(os.tmpdir(), `rompot-discord-ehi-${Date.now()}.bin`);

    try {
      const bot = new DiscordBot({ intents: ['Guilds', 'GuildMessages'] });
      bot.status = BotStatus.Online;
      const client = new Client(bot);

      const fakeDiscordMsg: any = {
        id: '1999888777',
        content: '/decrypt',
        channelId: '777666555',
        createdTimestamp: Date.now(),
        channel: { id: '777666555', name: 'geral', isDMBased: () => false, isThread: () => false },
        guild: { id: '111222333', name: 'Servidor Teste', memberCount: 10 },
        author: { id: '444555666', username: 'bruno', tag: 'bruno#0001', bot: false },
        member: null,
        mentions: { users: new Map() },
        attachments: {
          first: () => ({
            url: fileUrl,
            proxyURL: fileUrl,
            name: 'TIM_EXPIRADO_2.ehi',
            contentType: 'application/octet-stream',
            size: ehiBytes.length,
          }),
        },
        stickers: { first: () => undefined },
      };

      const rompotMsg = await (bot as any).convertIncomingMessage(fakeDiscordMsg);
      expect(rompotMsg).toBeInstanceOf(FileMessage);
      expect(typeof (rompotMsg as any).file).toBe('object');
      expect((rompotMsg as any).file.stream.url).toBe(fileUrl);
      expect((rompotMsg as any).name).toBe('TIM_EXPIRADO_2.ehi');

      await client.downloadMediaToFile(rompotMsg as any, tmpFile, { maxBytes: 1024 * 1024 });
      const saved = await fsp.readFile(tmpFile);
      expect(Buffer.compare(saved, ehiBytes)).toBe(0);

      const streamed = await client.downloadStreamMessage(rompotMsg as any, { maxBytes: 1024 * 1024 });
      expect(Buffer.compare(streamed, ehiBytes)).toBe(0);

      await expect(
        client.downloadMediaToFile(rompotMsg as any, tmpFile, { maxBytes: 4 }),
      ).rejects.toThrow(/limite/i);
    } finally {
      server.stop(true);
      await fsp.rm(tmpFile, { force: true }).catch(() => {});
    }
  });

  test('handleInteraction converte slash command com anexo em FileMessage com slashOptions', async () => {
    const bot = new DiscordBot({ intents: ['Guilds'] });
    let emittedMsg: any = null;
    bot.on('message', (m) => { emittedMsg = m; });

    await (bot as any).handleInteraction({
      id: '987654321',
      channelId: '777666555',
      createdTimestamp: Date.now(),
      channel: { id: '777666555', name: 'geral', isDMBased: () => false, isThread: () => false },
      guild: { id: '111222333', name: 'Servidor' },
      user: { id: '444555666', username: 'bruno' },
      member: null,
      isChatInputCommand: () => true,
      isButton: () => false,
      isAnySelectMenu: () => false,
      isModalSubmit: () => false,
      commandName: 'decrypt',
      options: {
        data: [{
          name: 'arquivo',
          type: 11,
          attachment: {
            url: 'https://cdn.discordapp.com/attachments/1/2/TIM_EXPIRADO_2.ehi',
            name: 'TIM_EXPIRADO_2.ehi',
            contentType: 'application/octet-stream',
            size: 128,
          },
        }],
        getSubcommand: () => null,
      },
    });

    expect(emittedMsg).toBeInstanceOf(FileMessage);
    expect(emittedMsg.text).toBe('/decrypt');
    expect(emittedMsg.name).toBe('TIM_EXPIRADO_2.ehi');
    expect(emittedMsg.extra?.slashOptions?.arquivo).toBeInstanceOf(FileMessage);
  });
  test("suporta cores nomeadas (BLUE/azul), botões só com emoji e desativados, DM chat.id e ack de interação", async () => {
    expect(toDiscordEmbed({ color: "BLUE" }).data.color).toBe(0x3498db);
    expect(toDiscordEmbed({ color: "azul" }).data.color).toBe(0x3498db);

    const bMsg = new ButtonMessage("123", "");
    bMsg.addReply("", "shop_1", "success", "996191344513011754");
    bMsg.addReply("Inicio", "tab_0", "success", "1060836656816607283", true);
    const payload = buildDiscordPayload(bMsg);
    const rowJson = payload.components[0].toJSON();
    expect(rowJson.components[0].label).toBeUndefined();
    expect(rowJson.components[0].emoji?.id).toBe("996191344513011754");
    expect(rowJson.components[1].disabled).toBe(true);

    // DM send returns DM channelId on sentMessage.chat.id so collectors match
    const bot = new DiscordBot({ intents: ["Guilds", "DirectMessages"] });
    (bot as any).fetchSendableChannel = async () => ({
      id: "dm_channel_777",
      isDMBased: () => true,
      send: async () => ({ id: "sent_dm_1", channelId: "dm_channel_777", content: "Menu PV" }),
      messages: { fetch: async () => ({ id: "sent_dm_1", delete: async () => {} }) },
    });
    const dmSent = await bot.send(new TextMessage("807387433347710999", "Menu PV"));
    expect(dmSent.chat.id).toBe("dm_channel_777");
    expect(dmSent.chat.type).toBe("pv");

    // Component interaction deferUpdate before deleteMessage
    let deferred = false;
    (bot as any).interactions.set("inter_btn_1", {
      createdAt: Date.now(),
      interaction: { replied: false, deferred: false, deferUpdate: async () => { deferred = true; } },
    });
    (bot as any).messageInteractions.set("sent_dm_1", "inter_btn_1");
    await bot.deleteMessage(dmSent);
    expect(deferred).toBe(true);
  });

  test("suporta quebra de linha explícita ($button_row), Select + Botões combinados, updateInteraction e getChannelMessages", async () => {
    const sel = new ListMessage("123", "Escolha");
    sel.setButton("Abrir menu");
    sel.addCategory("Geral");
    sel.addItem(0, "Suporte", "Abrir atendimento", "opt_sup");

    const panel = new ButtonMessage("123", "Painel");
    panel.addReply("A", "btn_a");
    panel.nextRow();
    panel.addReply("B", "btn_b");
    panel.extra = { ...(panel.extra || {}), discordSelects: [sel] };

    const payload = buildDiscordPayload(panel);
    expect(payload.components).toHaveLength(3);
    expect(payload.components[0].toJSON().components).toHaveLength(1);
    expect(payload.components[1].toJSON().components).toHaveLength(1);
    expect(payload.components[2].toJSON().components[0].custom_id).toBeDefined();

    const bot = new DiscordBot({ intents: ["Guilds"] });
    let updatedPayload: any = null;
    (bot as any).interactions.set("inter_up", {
      createdAt: Date.now(),
      interaction: {
        replied: false,
        deferred: false,
        update: async (p: any) => { updatedPayload = p; return p; },
      },
    });
    await bot.updateInteraction("inter_up", "Atualizado!");
    expect(updatedPayload).toMatchObject({ content: "Atualizado!", embeds: [], components: [] });

    (bot as any).fetchSendableChannel = async () => ({
      messages: {
        fetch: async () => new Map([
          ["m2", { id: "m2", createdTimestamp: 2000, content: "segunda", author: { id: "u2", username: "B", bot: false }, attachments: new Map() }],
          ["m1", { id: "m1", createdTimestamp: 1000, content: "primeira", author: { id: "u1", username: "A", bot: true }, attachments: new Map() }],
        ]),
      },
    });
    const history = await bot.getChannelMessages("chan_1", 10);
    expect(history.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(history[0]?.is_bot).toBe(true);
  });

  test("serializa Components V2 completo (Container, Section, Gallery, File, Separator, Button/Select) com flags bitmask e limites", async () => {
    const rowBtns = new ButtonMessage("123", "");
    rowBtns.addReply("Confirmar", "ok_id", { style: "success" });
    rowBtns.buttons.push({
      type: ButtonType.Url,
      text: "Site",
      content: "https://bdfw.code69.solutions",
    });

    const selectMsg = new ListMessage("123", "");
    selectMsg.setButton("Escolha uma categoria");
    selectMsg.addCategory("Geral");
    selectMsg.addItem(0, "VIP", "Plano VIP", "vip_plan");

    const v2Message = new TextMessage("123", "texto legado ignorado no V2", {
      extra: {
        discordComponentsV2: {
          __bdfw_discord_v2: "container",
          color: "#5865f2",
          spoiler: true,
          children: [
            {
              type: "section",
              texts: [
                { content: "# Bem-vindo ao BDFW" },
                { content: "Sistema **Components V2** ativo." },
              ],
              accessory: {
                kind: "thumbnail",
                media: "https://cdn.discordapp.com/embed/avatars/0.png",
              },
            },
            { type: "separator", spacing: "large", divider: true },
            {
              type: "gallery",
              items: [
                { url: "https://cdn.discordapp.com/embed/avatars/1.png", description: "Banner", spoiler: false },
                { fileData: Buffer.from("png-bytes"), fileName: "foto.png", spoiler: true },
              ],
            },
            {
              type: "file",
              media: { fileData: Buffer.from("conteudo pdf"), fileName: "manual.pdf" },
              spoiler: false,
            },
            { type: "buttons", buttonMsg: rowBtns },
            { type: "select", selectMsg },
          ],
        },
      },
    });

    const payload = buildDiscordPayload(v2Message);
    expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
    expect(payload.content).toBeUndefined();
    expect(payload.embeds).toBeUndefined();
    expect(payload.poll).toBeUndefined();
    expect(payload.files).toHaveLength(2);
    expect(payload.components).toHaveLength(1);

    const containerJson = payload.components[0].toJSON();
    expect(containerJson.type).toBe(17);
    expect(containerJson.accent_color).toBe(0x5865f2);
    expect(containerJson.spoiler).toBe(true);
    expect(containerJson.components).toHaveLength(6);
    expect(containerJson.components[0].type).toBe(9);
    expect(containerJson.components[0].accessory.type).toBe(11);
    expect(containerJson.components[1].type).toBe(14);
    expect(containerJson.components[2].type).toBe(12);
    expect(containerJson.components[2].items[1].media.url).toBe("attachment://foto.png");
    expect(containerJson.components[3].type).toBe(13);
    expect(containerJson.components[3].file.url).toBe("attachment://manual.pdf");

    // Combina flags V2 + Ephemeral via bitmask sem sobrescrever IsComponentsV2
    const bot = new DiscordBot({ intents: ["Guilds"] });
    let capturedReply: any = null;
    let capturedUpdate: any = null;
    (bot as any).interactions.set("inter_v2", {
      createdAt: Date.now(),
      interaction: {
        replied: false,
        deferred: false,
        reply: async (p: any) => { capturedReply = p; return p; },
        update: async (p: any) => { capturedUpdate = p; return p; },
      },
    });

    await bot.replyInteraction("inter_v2", v2Message, true);
    expect(capturedReply.flags).toBe(MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral);
    expect(capturedReply.content).toBeUndefined();
    expect(capturedReply.embeds).toBeUndefined();

    (bot as any).answeredInteractions.delete("inter_v2");
    await bot.updateInteraction("inter_v2", v2Message);
    expect(capturedUpdate.flags).toBe(MessageFlags.IsComponentsV2);
    expect(capturedUpdate.content).toBeUndefined();
    expect(capturedUpdate.embeds).toBeUndefined();

    // Limites do Discord: proíbe container dentro de container e > 4000 chars
    expect(() =>
      buildDiscordPayload(new TextMessage("123", "", {
        extra: {
          discordComponentsV2: {
            __bdfw_discord_v2: "container",
            children: [{ type: "container", children: [{ type: "text_display", content: "oi" }] }],
          },
        },
      })),
    ).toThrow(/dentro de outro/i);

    expect(() =>
      buildDiscordPayload(new TextMessage("123", "", {
        extra: {
          discordComponentsV2: {
            __bdfw_discord_v2: "components",
            children: [{ type: "text_display", content: "a".repeat(4001) }],
          },
        },
      })),
    ).toThrow(/4000/);
  });

  test("lista canais (filhos antes de categorias, deletable) e cargos (excluindo @everyone, managed e não editáveis)", async () => {
    const bot = new DiscordBot({ intents: ["Guilds"] });
    const mockGuild: any = {
      id: "g_1",
      features: ["COMMUNITY"],
      rulesChannelId: "ch_rules",
      publicUpdatesChannelId: null,
      safetyAlertsChannelId: null,
      channels: {
        fetch: async () => new Map([
          ["cat_1", { id: "cat_1", type: ChannelType.GuildCategory, rawPosition: 0, deletable: true }],
          ["ch_text", { id: "ch_text", type: ChannelType.GuildText, rawPosition: 2, deletable: true }],
          ["ch_voice", { id: "ch_voice", type: ChannelType.GuildVoice, rawPosition: 1, deletable: true }],
          ["ch_rules", { id: "ch_rules", type: ChannelType.GuildText, rawPosition: 0, deletable: true }],
          ["ch_locked", { id: "ch_locked", type: ChannelType.GuildText, rawPosition: 3, deletable: false }],
        ]),
      },
      roles: {
        fetch: async () => new Map([
          ["g_1", { id: "g_1", name: "@everyone", position: 0, managed: false, editable: false }],
          ["r_managed", { id: "r_managed", name: "BDFW - Bot", position: 1, managed: true, editable: false }],
          ["r_high", { id: "r_high", name: "Admin Supremo", position: 5, managed: false, editable: false }],
          ["r_vip", { id: "r_vip", name: "VIP", position: 2, managed: false, editable: true }],
          ["r_mod", { id: "r_mod", name: "Mod", position: 3, managed: false, editable: true }],
        ]),
      },
    };
    (bot as any).resolveGuild = async () => mockGuild;

    expect(await bot.getServerChannels("g_1")).toEqual(["ch_rules", "ch_voice", "ch_text", "ch_locked", "cat_1"]);
    expect(await bot.getServerChannels("g_1", "deletable")).toEqual(["ch_voice", "ch_text", "cat_1"]);
    expect(await bot.getServerChannels("g_1", "category")).toEqual(["cat_1"]);
    expect(await bot.getServerChannels("g_1", "text")).toEqual(["ch_rules", "ch_text", "ch_locked"]);
    expect(await bot.getServerRoles("g_1")).toEqual(["r_managed", "r_vip", "r_mod", "r_high"]);
    expect(await bot.getServerRoles("g_1", "deletable")).toEqual(["r_vip", "r_mod"]);
  });

  test("soma o total de membros de todos os servidores do bot com getBotMemberCount", async () => {
    const bot = new DiscordBot({ intents: ["Guilds"] });
    const fakeGuilds = new Map([
      ["g1", { id: "g1", memberCount: 120 }],
      ["g2", { id: "g2", memberCount: 35 }],
      ["g3", { id: "g3", memberCount: undefined }],
    ]);
    Object.defineProperty(bot.discord.guilds, "cache", { value: fakeGuilds, configurable: true });

    expect(await bot.getBotServers()).toEqual(["g1", "g2", "g3"]);
    expect(await bot.getBotMemberCount()).toBe(155);
  });
});
