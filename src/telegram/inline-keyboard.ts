import type TelegramBotAPI from 'node-telegram-bot-api';
import type ButtonMessage from '../messages/ButtonMessage';
import type { Button } from '../messages/ButtonMessage';

function toTelegramButton(button: Button): TelegramBotAPI.InlineKeyboardButton {
  if (button.type === 'reply') return { text: button.text, callback_data: button.content };
  if (button.type === 'url') return { text: button.text, url: button.content };
  if (button.type === 'copy') return { text: button.text, copy_text: { text: button.content } } as any;
  if (button.type === 'web_app') return { text: button.text, web_app: { url: button.content } } as any;
  throw new Error(`O botão do tipo "${button.type}" não é suportado pelo Telegram. Use botões de resposta, URL, cópia ou Web App.`);
}

export function createInlineKeyboard(message: ButtonMessage): TelegramBotAPI.InlineKeyboardMarkup {
  const hasExplicitRows = message.buttons.some((b) => typeof b.row === 'number');
  if (!hasExplicitRows) {
    return { inline_keyboard: message.buttons.map((b) => [toTelegramButton(b)]) };
  }
  const rowsMap = new Map<number, TelegramBotAPI.InlineKeyboardButton[]>();
  for (const button of message.buttons) {
    const r = button.row ?? 0;
    const arr = rowsMap.get(r) || [];
    arr.push(toTelegramButton(button));
    rowsMap.set(r, arr);
  }
  return { inline_keyboard: Array.from(rowsMap.values()).filter((r) => r.length > 0) };
}

export function createButtonSendOptions(message: ButtonMessage): TelegramBotAPI.SendMessageOptions {
  return { reply_markup: JSON.stringify(createInlineKeyboard(message)) as any };
}
