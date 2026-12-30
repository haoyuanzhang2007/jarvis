/** Submenus can be filtered in place. A trailing slash command must not
 * reinterpret a date, URL, filesystem path or a slash in an identifier. */
export function slashMode(query: string) {
  const turn = /^(?:turn(?:\s*into)?(?=\s|$)|转换为?|转为|变成)\s*(.*)$/iu.exec(
    query,
  );
  if (turn) return { group: "turn" as const, term: turn[1].trim() };
  const color = /^(?:colou?rs?(?=\s|$)|颜色|顏色)\s*(.*)$/iu.exec(query);
  if (color) return { group: "colors" as const, term: color[1].trim() };
  return { group: null, term: query.trim() };
}

/** A slash begins a command at a word boundary. A hard break, atom, second
 * slash or URL ends it. Offsets are UTF-16 like a ProseMirror text position. */
export function slashTrigger(
  before: string,
  composingSlash?: number,
): { query: string; length: number } | null {
  const match = /(?:^|\s)[/／]([^/\n\r\t／\uFFFC]{0,64})$/u.exec(before);
  if (match) {
    // Some Mac input methods commit a separator with the first Han
    // candidate. Only relax the boundary at the slash that was already
    // open when composition started. Keep the raw length for replacement.
    const length = match[1].length + 1;
    if (composingSlash === before.length - length && /^[ \u00a0\u3000]\p{Script=Han}/u.test(match[1])) {
      return { query: match[1].slice(1), length };
    }
    if (/^\s/.test(match[1])) return null;
    return { query: match[1], length };
  }
  // Explicit block formatting commands at the end of a word work without
  // an extra space. Never trigger shortcuts inside URLs or nested paths.
  const tail =
    /(?:^|\s)([^\s/／.:\\\uFFFC]+)[/／]([^/\n\r\t／\uFFFC]{1,64})$/u.exec(
      before,
    );
  if (!tail) return null;
  const query = tail[2];
  if (
    !slashMode(query).group &&
    !/^(?:(?:default|gr[ae]y|brown|orange|yellow|green|blue|purple|pink|red)(?: background)?|(?:默认|灰|棕|橙|黄|绿|蓝|紫|粉|红)色?(?:背景)?)$/iu.test(
      query,
    )
  )
    return null;
  return { query, length: query.length + 1 };
}

/** No implicit clicks while IME owns the candidate window. */
export function nextSlashItem(
  key: string,
  index: number,
  count: number,
): number | null {
  if (!count) return null;
  switch (key) {
    case "ArrowDown":
      return (index + 1) % count;
    case "ArrowUp":
      return (index + count - 1) % count;
    case "PageUp":
      return Math.max(0, index - 8);
    case "PageDown":
      return Math.min(count - 1, index + 8);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

// These aliases are deliberately independent of the UI locale. Bilingual
// workspaces should accept /图片 just as readily as /image.
export const SLASH_ALIASES: Record<string, string> = {
  Text: "文本 文字 正文 段落 普通 plain wenben zhengwen",
  Emoji: "表情 符号 表情符号",
  Duplicate: "复制 拷贝 复制块",
  Delete: "删除 移除 删除块",
  Page: "页面 子页 新建页面 文档",
  "Link to page": "链接 提及 链接到页面 引用页面",
  "Heading 1": "一级标题 标题1 大标题 h1 标题一 # biaoti1 yijibiaoti",
  "Heading 2": "二级标题 标题2 中标题 h2 标题二 ## biaoti2 erjibiaoti",
  "Heading 3": "三级标题 标题3 小标题 h3 标题三 ### biaoti3 sanjibiaoti",
  "Heading 4": "四级标题 标题4 h4 标题四 #### biaoti4 sijibiaoti",
  "To-do list": "任务 待办 复选框 清单 勾选 checkbox checklist todo daiban renwu",
  "Bulleted list": "项目符号 无序列表 列表 圆点 liebiao wuxuliebiao",
  "Numbered list": "有序列表 数字 编号列表 youxuliebiao",
  Toggle: "折叠 切换列表 展开 开关 zhedie",
  Quote: "引用 引文 yinyong",
  Divider: "分隔线 分割线 横线 fengexian",
  Callout: "标注 提示 提示框 重点 高亮 biaozhu tishi tishikuang",
  Code: "代码 代码块 编程 daima daimakuai",
  Table: "简单表格 表格 biaoge",
  "Table of contents": "目录 大纲 mulu dagang",
  "Ask AI": "助手 写作 人工智能 问答",
  "AI chat": "聊天 对话",
  "Summarize page": "总结 摘要 总结页面",
  Translate: "翻译",
  Brainstorm: "头脑风暴 灵感",
  Image: "图片 图像 照片 上传 tupian",
  Video: "视频 影片",
  Audio: "录音 音频",
  File: "文件 附件 上传",
  Bookmark: "书签 网页 shuqian",
  Embed: "嵌入 网页",
  "PDF preview": "文件预览 文档预览",
  Map: "地图 位置",
  Database: "数据库 新建数据库 数据表",
  "Linked database": "关联数据库 链接数据库 视图",
  Calendar: "日历 月历 日程",
  "Template button": "模板按钮 模版",
  "Synced view": "同步视图 引用页",
  "Synced block": "同步块 镜像",
  Equation: "公式 数学公式 数学 方程 gongshi",
  "Inline equation": "行内公式 内联公式 行内数学",
  Date: "日期 今天 今日 reminder 提醒",
  Time: "时间 现在",
  Button: "按钮",
  "Columns · 2": "分栏 两列 双栏 2列 两栏 2栏 2col",
  "Columns · 3": "分栏 三列 3列 三栏 3栏 3col",
  "Columns · 4": "分栏 四列 4列 四栏 4栏 4col",
  "Columns · 5": "分栏 五列 5列 五栏 5栏 5col",
  "Toggle heading 1": "toggleheading1 th1 折叠标题1 折叠一级标题 一级折叠标题",
  "Toggle heading 2": "toggleheading2 th2 折叠标题2 折叠二级标题 二级折叠标题",
  "Toggle heading 3": "toggleheading3 th3 折叠标题3 折叠三级标题 三级折叠标题",
};
