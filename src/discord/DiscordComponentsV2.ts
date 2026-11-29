import path from 'node:path';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ContainerBuilder,
  FileBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MentionableSelectMenuBuilder,
  MessageFlags,
  RoleSelectMenuBuilder,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
  UserSelectMenuBuilder,
} from 'discord.js';
import { ButtonType } from '../messages/ButtonMessage';
import type ListMessage from '../messages/ListMessage';

export const DISCORD_BUTTON_STYLES: Record<string, ButtonStyle> = {
  primary: ButtonStyle.Primary,
  blurple: ButtonStyle.Primary,
  azul: ButtonStyle.Primary,
  secondary: ButtonStyle.Secondary,
  gray: ButtonStyle.Secondary,
  cinza: ButtonStyle.Secondary,
  success: ButtonStyle.Success,
  green: ButtonStyle.Success,
  verde: ButtonStyle.Success,
  danger: ButtonStyle.Danger,
  red: ButtonStyle.Danger,
  vermelho: ButtonStyle.Danger,
  link: ButtonStyle.Link,
};

const NAMED_COLORS: Record<string, number> = {
  default: 0x000000, white: 0xffffff, branco: 0xffffff, aqua: 0x1abc9c, ciano: 0x1abc9c,
  green: 0x57f287, verde: 0x57f287, blue: 0x3498db, azul: 0x3498db, yellow: 0xfee75c, amarelo: 0xfee75c,
  purple: 0x9b59b6, roxo: 0x9b59b6, luminous_vivid_pink: 0xe91e63, fuchsia: 0xeb459e, rosa: 0xeb459e, pink: 0xeb459e,
  gold: 0xf1c40f, dourado: 0xf1c40f, orange: 0xe67e22, laranja: 0xe67e22, red: 0xed4245, vermelho: 0xed4245,
  grey: 0x95a5a6, gray: 0x95a5a6, cinza: 0x95a5a6, navy: 0x34495e, dark_aqua: 0x11806a, dark_green: 0x1f8b4c,
  dark_blue: 0x206694, dark_purple: 0x71368a, dark_vivid_pink: 0xad1457, dark_gold: 0xc27c0e, dark_orange: 0xa84300,
  dark_red: 0x992d22, dark_grey: 0x979c9f, darker_grey: 0x7f8c8d, light_grey: 0xbcc0c0,
  blurple: 0x5865f2, greyple: 0x99aab5, dark_but_not_black: 0x2c2f33, black: 0x2c2f33, preto: 0x2c2f33, not_quite_black: 0x23272a,
};

export const DISCORD_V2_MAX_COMPONENTS = 40;
export const DISCORD_V2_MAX_TEXT_CHARS = 4000;

export function parseDiscordColor(rawInput: unknown): number | null {
  if (rawInput === undefined || rawInput === null || rawInput === '') return null;
  const raw = String(rawInput).trim();
  if (!raw) return null;
  const namedKey = raw.toLowerCase();
  if (namedKey === 'random') return Math.floor(Math.random() * 0x1000000);
  if (NAMED_COLORS[namedKey] !== undefined) return NAMED_COLORS[namedKey];
  if (/^#?[0-9a-f]{6}$/i.test(raw)) return Number.parseInt(raw.replace(/^#/, ''), 16);
  const parsed = Number(raw);
  if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 0xffffff) return Math.floor(parsed);
  return null;
}

export function isComponentsV2Payload(payload: Record<string, any> | undefined | null): boolean {
  if (!payload || typeof payload !== 'object') return false;
  return (Number(payload.flags || 0) & MessageFlags.IsComponentsV2) === MessageFlags.IsComponentsV2;
}

export function mergeMessageFlags(existingFlags: unknown, addFlag: number): number | undefined {
  const merged = Number(existingFlags || 0) | Number(addFlag || 0);
  return merged > 0 ? merged : undefined;
}

export function buildDiscordButton(btn: any, idx: number): ButtonBuilder {
  const builder = new ButtonBuilder();
  let hasEmoji = false;
  if (btn?.emoji) {
    try { builder.setEmoji(btn.emoji); hasEmoji = true; } catch {}
  }
  const rawLabel = String(btn?.text ?? btn?.label ?? '');
  if (rawLabel.trim() !== '') builder.setLabel(rawLabel.slice(0, 80));
  else if (!hasEmoji) builder.setLabel('Botão');
  if (btn?.disabled) builder.setDisabled(true);

  if (btn?.type === ButtonType.Url || btn?.type === 'url') {
    builder.setStyle(ButtonStyle.Link).setURL(String(btn?.content || btn?.url || 'https://discord.com'));
  } else {
    const styleKey = String(btn?.style || 'primary').toLowerCase();
    builder
      .setStyle(DISCORD_BUTTON_STYLES[styleKey] ?? ButtonStyle.Primary)
      .setCustomId(String(btn?.content || btn?.customId || btn?.text || btn?.label || `btn_${idx}`).slice(0, 100));
  }
  return builder;
}

export function buildDiscordButtonRows(btnMsg: any, maxRows = 5): ActionRowBuilder<ButtonBuilder>[] {
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  const buttons = (btnMsg?.buttons || []).slice(0, 25);
  const hasExplicitRows = buttons.some((b: any) => typeof b.row === 'number');

  if (!hasExplicitRows) {
    for (let i = 0; i < buttons.length && rows.length < maxRows; i += 5) {
      const row = new ActionRowBuilder<ButtonBuilder>();
      buttons.slice(i, i + 5).forEach((btn: any, idx: number) => row.addComponents(buildDiscordButton(btn, i + idx)));
      if (row.components.length > 0) rows.push(row);
    }
    return rows;
  }

  const grouped = new Map<number, Array<{ btn: any; idx: number }>>();
  buttons.forEach((btn: any, idx: number) => {
    const r = btn.row ?? 0;
    const list = grouped.get(r) || [];
    list.push({ btn, idx });
    grouped.set(r, list);
  });
  for (const list of grouped.values()) {
    for (let i = 0; i < list.length && rows.length < maxRows; i += 5) {
      const row = new ActionRowBuilder<ButtonBuilder>();
      for (const item of list.slice(i, i + 5)) row.addComponents(buildDiscordButton(item.btn, item.idx));
      if (row.components.length > 0) rows.push(row);
    }
  }
  return rows;
}

export function buildDiscordSelectRow(listMsg: ListMessage, customIdOverride?: string): ActionRowBuilder<any> | null {
  const selectType = String(listMsg.selectType || 'string').toLowerCase();
  const customId = String(customIdOverride || listMsg.extra?.customId || listMsg.id || `select_${Date.now()}`).slice(0, 100);
  const placeholder = String(listMsg.button || listMsg.title || 'Escolha uma opção').slice(0, 150);
  const minValues = Math.max(0, Math.min(25, Number(listMsg.minValues ?? 1)));
  const maxValues = Math.max(minValues || 1, Math.min(25, Number(listMsg.maxValues ?? 1)));

  const row = new ActionRowBuilder<any>();
  if (selectType === 'user') {
    row.addComponents(new UserSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).setMinValues(minValues).setMaxValues(maxValues));
  } else if (selectType === 'role') {
    row.addComponents(new RoleSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).setMinValues(minValues).setMaxValues(maxValues));
  } else if (selectType === 'channel') {
    row.addComponents(new ChannelSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).setMinValues(minValues).setMaxValues(maxValues));
  } else if (selectType === 'mentionable') {
    row.addComponents(new MentionableSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).setMinValues(minValues).setMaxValues(maxValues));
  } else {
    const options = (listMsg.list || []).flatMap((sec) =>
      (sec.items || []).map((item) => ({
        label: String(item.title || item.id).slice(0, 100),
        value: String(item.id || item.title).slice(0, 100),
        ...(item.description ? { description: String(item.description).slice(0, 100) } : {}),
        ...(item.emoji ? { emoji: String(item.emoji) } : {}),
      })),
    ).slice(0, 25);
    if (options.length > 0) {
      row.addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(customId)
          .setPlaceholder(placeholder)
          .setMinValues(minValues)
          .setMaxValues(Math.min(maxValues, options.length))
          .addOptions(options),
      );
    }
  }
  return row.components.length > 0 ? row : null;
}

function allocateAttachmentName(rawName: string | undefined, usedNames: Set<string>, defaultName = 'arquivo.bin'): string {
  const base = path.basename(String(rawName || defaultName).trim() || defaultName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const parsed = path.parse(base);
  const stem = parsed.name || 'arquivo';
  const ext = parsed.ext || path.extname(defaultName);
  let candidate = `${stem}${ext}`;
  let idx = 1;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${stem}_${idx}${ext}`;
    idx++;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function resolveV2MediaUrl(
  media: any,
  usedNames: Set<string>,
  files: AttachmentBuilder[],
  defaultName: string,
  requireAttachment: boolean,
): string {
  if (!media) {
    throw new Error('Components V2: informe uma URL ou arquivo válido para a mídia.');
  }
  if (typeof media === 'string') {
    const clean = media.trim();
    if (!clean) throw new Error('Components V2: caminho ou URL de mídia vazio.');
    if (clean.startsWith('attachment://')) return clean;
    if (/^https?:\/\//i.test(clean)) {
      if (requireAttachment) {
        throw new Error('Components V2: componentes $file exigem um arquivo anexado ($file_builder ou download automático).');
      }
      return clean;
    }
    const name = allocateAttachmentName(clean, usedNames, defaultName);
    files.push(new AttachmentBuilder(clean, { name }));
    return `attachment://${name}`;
  }

  const rawData = Buffer.isBuffer(media) ? media : (media.fileData ?? media.file);
  const preferredName = media.fileName || media.name || defaultName;
  if (Buffer.isBuffer(rawData)) {
    const name = allocateAttachmentName(preferredName, usedNames, defaultName);
    files.push(new AttachmentBuilder(rawData, { name }));
    return `attachment://${name}`;
  }
  if (typeof rawData === 'string' && rawData.trim()) {
    return resolveV2MediaUrl(rawData, usedNames, files, preferredName, requireAttachment);
  }
  const url = String(media.url || '').trim();
  if (url) {
    return resolveV2MediaUrl(url, usedNames, files, preferredName, requireAttachment);
  }
  throw new Error('Components V2: não foi possível resolver a mídia informada.');
}

interface BuildState {
  componentCount: number;
  textChars: number;
  files: AttachmentBuilder[];
  usedNames: Set<string>;
}

function countComponent(state: BuildState, count = 1): void {
  state.componentCount += count;
  if (state.componentCount > DISCORD_V2_MAX_COMPONENTS) {
    throw new Error(`Components V2: a mensagem ultrapassou o limite de ${DISCORD_V2_MAX_COMPONENTS} componentes totais no Discord.`);
  }
}

function addTextBudget(state: BuildState, content: string): string {
  state.textChars += content.length;
  if (state.textChars > DISCORD_V2_MAX_TEXT_CHARS) {
    throw new Error(`Components V2: o total de texto nos $text_display ultrapassou ${DISCORD_V2_MAX_TEXT_CHARS} caracteres.`);
  }
  return content;
}

function buildTextDisplay(node: any, state: BuildState): TextDisplayBuilder {
  countComponent(state);
  const content = addTextBudget(state, String(node?.content ?? ''));
  if (!content.trim()) {
    throw new Error('Components V2: $text_display não pode ficar vazio.');
  }
  const builder = new TextDisplayBuilder().setContent(content);
  if (typeof node?.id === 'number') builder.setId(node.id);
  return builder;
}

function buildSeparator(node: any, state: BuildState): SeparatorBuilder {
  countComponent(state);
  const spacingRaw = String(node?.spacing ?? 'small').trim().toLowerCase();
  const spacing = spacingRaw === 'large' || spacingRaw === 'grande' || spacingRaw === '2'
    ? SeparatorSpacingSize.Large
    : SeparatorSpacingSize.Small;
  const builder = new SeparatorBuilder().setSpacing(spacing).setDivider(node?.divider !== false);
  if (typeof node?.id === 'number') builder.setId(node.id);
  return builder;
}

function buildSection(rawSpec: any, state: BuildState): SectionBuilder {
  const spec = rawSpec?.spec ?? rawSpec;
  countComponent(state);
  const texts = Array.isArray(spec?.texts) ? spec.texts : [];
  if (texts.length < 1 || texts.length > 3) {
    throw new Error('Components V2: cada $section_builder precisa ter entre 1 e 3 blocos de texto ($text_display).');
  }
  const section = new SectionBuilder();
  for (const t of texts) {
    section.addTextDisplayComponents(buildTextDisplay(t, state));
  }

  const acc = spec?.accessory;
  if (!acc) {
    throw new Error('Components V2: cada $section_builder precisa de 1 acessório ($thumbnail ou $button / $button_url).');
  }
  if (acc.kind === 'thumbnail') {
    countComponent(state);
    const url = resolveV2MediaUrl(acc.media, state.usedNames, state.files, 'thumbnail.png', false);
    const thumb = new ThumbnailBuilder({ media: { url } });
    const desc = acc.media?.description ? String(acc.media.description).slice(0, 1024) : '';
    if (desc) thumb.setDescription(desc);
    if (acc.media?.spoiler) thumb.setSpoiler(true);
    if (typeof acc.id === 'number') thumb.setId(acc.id);
    section.setThumbnailAccessory(thumb);
  } else if (acc.kind === 'button') {
    countComponent(state);
    section.setButtonAccessory(buildDiscordButton(acc.button, state.componentCount));
  }
  if (typeof spec?.id === 'number') section.setId(spec.id);
  return section;
}

function buildMediaGallery(rawSpec: any, state: BuildState): MediaGalleryBuilder {
  const spec = rawSpec?.spec ?? rawSpec;
  countComponent(state);
  const items = Array.isArray(spec?.items) ? spec.items : [];
  if (items.length === 0) {
    throw new Error('Components V2: $gallery_builder precisa de pelo menos 1 mídia.');
  }
  if (items.length > 10) {
    throw new Error('Components V2: cada $gallery_builder aceita no máximo 10 mídias.');
  }
  const gallery = new MediaGalleryBuilder();
  for (const item of items) {
    const url = resolveV2MediaUrl(item, state.usedNames, state.files, 'media.png', false);
    const entry = new MediaGalleryItemBuilder({ media: { url } });
    if (item?.description) entry.setDescription(String(item.description).slice(0, 1024));
    if (item?.spoiler) entry.setSpoiler(true);
    gallery.addItems(entry);
  }
  if (typeof spec?.id === 'number') gallery.setId(spec.id);
  return gallery;
}

function buildFileComponent(node: any, state: BuildState): FileBuilder {
  countComponent(state);
  const url = resolveV2MediaUrl(node?.media, state.usedNames, state.files, 'arquivo.bin', true);
  const builder = new FileBuilder({ file: { url } });
  if (node?.spoiler || node?.media?.spoiler) builder.setSpoiler(true);
  if (typeof node?.id === 'number') builder.setId(node.id);
  return builder;
}

function buildActionRowsForButtons(btnMsg: any, state: BuildState): ActionRowBuilder<ButtonBuilder>[] {
  const rows = buildDiscordButtonRows(btnMsg, 5);
  for (const row of rows) {
    countComponent(state, 1 + row.components.length);
  }
  return rows;
}

function buildActionRowForSelect(selectMsg: any, state: BuildState): ActionRowBuilder<any> | null {
  const row = buildDiscordSelectRow(selectMsg);
  if (!row) return null;
  countComponent(state, 1 + row.components.length);
  return row;
}

function buildContainer(rawSpec: any, state: BuildState): ContainerBuilder {
  const spec = rawSpec?.spec ?? rawSpec;
  countComponent(state);
  const container = new ContainerBuilder();
  const accent = parseDiscordColor(spec?.color);
  if (accent !== null) container.setAccentColor(accent);
  if (spec?.spoiler) container.setSpoiler(true);
  if (typeof spec?.id === 'number') container.setId(spec.id);

  const children = Array.isArray(spec?.children) ? spec.children : [];
  if (children.length === 0) {
    throw new Error('Components V2: adicione pelo menos um componente dentro de $container_builder.');
  }

  for (const child of children) {
    if (!child || typeof child !== 'object') continue;
    switch (child.type) {
      case 'text_display':
        container.addTextDisplayComponents(buildTextDisplay(child, state));
        break;
      case 'separator':
        container.addSeparatorComponents(buildSeparator(child, state));
        break;
      case 'section':
        container.addSectionComponents(buildSection(child, state));
        break;
      case 'gallery':
        container.addMediaGalleryComponents(buildMediaGallery(child, state));
        break;
      case 'file':
        container.addFileComponents(buildFileComponent(child, state));
        break;
      case 'buttons':
        for (const row of buildActionRowsForButtons(child.buttonMsg, state)) {
          container.addActionRowComponents(row);
        }
        break;
      case 'select': {
        const row = buildActionRowForSelect(child.selectMsg, state);
        if (row) container.addActionRowComponents(row);
        break;
      }
      case 'container':
        throw new Error('Components V2: o Discord não permite colocar um $container_builder dentro de outro.');
      default:
        throw new Error(`Components V2: tipo de componente desconhecido no container: ${String(child.type)}`);
    }
  }
  return container;
}

export function normalizeV2RootNodes(v2Input: any): any[] {
  if (!v2Input) return [];
  if (Array.isArray(v2Input)) return v2Input;
  if (typeof v2Input === 'object') {
    if (v2Input.__bdfw_discord_v2 === 'components') return Array.isArray(v2Input.children) ? v2Input.children : [];
    if (v2Input.__bdfw_discord_v2 === 'container') return [{ type: 'container', spec: v2Input }];
    if (v2Input.__bdfw_discord_v2 === 'section') return [{ type: 'section', spec: v2Input }];
    if (v2Input.__bdfw_discord_v2 === 'gallery') return [{ type: 'gallery', spec: v2Input }];
  }
  return [];
}

export function buildDiscordComponentsV2(
  v2Input: any,
  existingFiles: AttachmentBuilder[] = [],
): { components: any[]; files: AttachmentBuilder[] } {
  const rootNodes = normalizeV2RootNodes(v2Input);
  if (rootNodes.length === 0) {
    throw new Error('Components V2: nenhum componente adicionado na mensagem.');
  }

  const usedNames = new Set<string>(existingFiles.map((f) => String(f.name || '').toLowerCase()).filter(Boolean));
  const state: BuildState = {
    componentCount: 0,
    textChars: 0,
    files: [...existingFiles],
    usedNames,
  };
  const components: any[] = [];

  for (const node of rootNodes) {
    if (!node || typeof node !== 'object') continue;
    switch (node.type) {
      case 'container':
        components.push(buildContainer(node, state));
        break;
      case 'section':
        components.push(buildSection(node, state));
        break;
      case 'gallery':
        components.push(buildMediaGallery(node, state));
        break;
      case 'text_display':
        components.push(buildTextDisplay(node, state));
        break;
      case 'separator':
        components.push(buildSeparator(node, state));
        break;
      case 'file':
        components.push(buildFileComponent(node, state));
        break;
      case 'buttons':
        components.push(...buildActionRowsForButtons(node.buttonMsg, state));
        break;
      case 'select': {
        const row = buildActionRowForSelect(node.selectMsg, state);
        if (row) components.push(row);
        break;
      }
      default:
        throw new Error(`Components V2: componente desconhecido: ${String(node.type)}`);
    }
  }

  return { components, files: state.files };
}
