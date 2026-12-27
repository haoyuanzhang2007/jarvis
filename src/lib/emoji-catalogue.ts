import emojiGroups from "unicode-emoji-json/data-by-group.json";
import { EMOJI_ALIASES, EMOJI_SHORTCODES } from "@/lib/emoji";
import { isEmoji } from "./page-icon";
const commonNames: Record<string, string> = {
  "🚀": "火箭 启动", "📚": "书本 读书 学习", "📖": "书本 读书", "📓": "笔记本", "📝": "记录 笔记",
  "🔥": "火焰 热门", "❤️": "爱心 红心", "⭐": "星星 收藏", "💡": "灯泡 灵感 想法", "✅": "完成 待办",
  "📆": "日历 日期", "📅": "日历 日期", "💻": "电脑 编程", "🔍": "搜索 放大镜", "🎯": "目标",
  "📁": "文件夹", "🗂️": "文档 文件夹", "🎉": "庆祝", "🧠": "大脑 头脑风暴", "🌟": "星星",
  "🐱": "猫", "🐶": "狗", "🌱": "植物 生长", "🍎": "苹果", "☀️": "太阳", "🌙": "月亮",
  "🌸": "樱花", "🌊": "海浪", "🌍": "地球 世界", "🏠": "首页 房子", "😀": "笑脸 微笑", "😊": "笑脸 微笑",
};
const aliases = new Map<string, string>();
for (const [code, symbol] of Object.entries(EMOJI_SHORTCODES)) {
  aliases.set(symbol, [aliases.get(symbol), code, ...EMOJI_ALIASES[code] ?? []].join(" "));
}

export type Entry = { supportsTone?:boolean; label: string; value: string; terms: string };
export const choices = emojiGroups.map(group => ({
  title: group.name,
  items: group.emojis.filter(entry => isEmoji(entry.emoji)).map(({ emoji, name, slug, skin_tone_support }) => ({
    supportsTone:skin_tone_support,
    label: name, value: emoji,
    terms: [name, slug, aliases.get(emoji), commonNames[emoji], emoji].join(" ").toLowerCase(),
  })),
}));
const emojiIndex = new Map(choices.flatMap(group => group.items.map(item => [item.value, item])));
export const recentEmoji = (value: string) => emojiIndex.get(value) ??
  (isEmoji(value) ? {label:value, value, terms:value, supportsTone:false} : undefined);

