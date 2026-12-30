import { desktopLabel } from "@/lib/desktop-locale";
import { routeTasks, taskNames } from "@/lib/codex-routing";
import type { SettingsEntry, SettingsSection } from "./settings-nav";

type Choice = {
  title: [string, string];
  description: [string, string];
  terms?: string;
};
export const choices = {
  theme: {
    title: ["Theme", "主题"],
    description: [
      "Choose a theme for Jarvis on this device.",
      "选择这台设备上 Jarvis 的外观。",
    ],
    terms: "appearance dark light 外观 夜间 深色 浅色 跟随系统",
  },
  contrast: {
    title: ["High contrast", "高对比度"],
    description: [
      "Increase contrast for improved visibility.",
      "提高文字和背景的对比度。",
    ],
    terms: "appearance accessibility 外观 辅助功能",
  },
  newline: {
    title: ["Use Enter to add a new line", "使用 Enter 键换行"],
    description: [
      "In chat and comments, press ⌘/Ctrl + Enter to send.",
      "适用于聊天和批注。按 ⌘/Ctrl + Enter 发送。",
    ],
    terms: "input keyboard return reply 回车 快捷键 回复 评论 输入",
  },
  latex: {
    title:["Local LaTeX","本机 LaTeX"],
    description:["Manage offline packages for equations and documents on this computer.","管理这台电脑上排版公式和文档所需的离线宏包。"],
    terms:"数学 公式 编辑器 排版 离线包 中文 latex tex xelatex xetex tectonic tikz pgfplots ctex math equations",
  },
  language: {
    title: ["Language", "语言"],
    description: [
      "Choose the language you want to use in Jarvis.",
      "选择在 Jarvis 中使用的语言。",
    ],
    terms: "locale english 中文 简体 英文",
  },
  monday: {
    title: ["Start week on Monday", "每周从星期一开始"],
    description: [
      "Use Monday as the first day in calendars.",
      "将日历中每周的第一天设为星期一。",
    ],
    terms: "date time 日期 时间 周一",
  },
  startup: {
    title: ["On startup", "启动时打开"],
    description: [
      "Choose the page to open when Jarvis starts.",
      "选择启动 Jarvis 时显示的页面。",
    ],
    terms: "home last page 主页 上次访问",
  },
  searchtab: {
    title: ["New Tab Search", "新标签页搜索"],
    description: [
      "Open search when you open a new tab. When this is turned off, new tabs follow your startup setting.",
      "打开新标签页时显示搜索。关闭后，新标签页将使用启动时打开的页面。",
    ],
    terms: "open search when creating a new tab 新建标签页时打开搜索",
  },
  commandSearch: {
    title: ["Use Command Search", "使用全局搜索"],
    description: [
      "Search your workspace from any app while Jarvis is running.",
      "Jarvis 运行时，可在任何应用中搜索工作区。",
    ],
    terms: "global hotkey system spotlight 快捷键 系统搜索",
  },
  searchShortcut: {
    title: ["Command Search shortcut", "全局搜索快捷键"],
    description: [
      "Customize the shortcut to open Command Search.",
      "自定义打开全局搜索的快捷键。",
    ],
    terms: "global hotkey keyboard 搜索组合键",
  },
  assistantShortcut: {
    title: ["Jarvis shortcut", "Jarvis 快捷键"],
    description: [
      "Open a new AI draft from any app. You choose when to send it.",
      "从任意应用打开 AI 对话草稿，由你决定何时发送。",
    ],
    terms: "codex global keyboard command AI 全局快捷键",
  },
  menuBar: {
    title: ["Show Jarvis in menu bar", "在菜单栏显示 Jarvis"],
    description: [
      "Access Jarvis faster from the top right of your screen.",
      "从屏幕右上角快速访问 Jarvis。",
    ],
    terms: "tray 托盘 顶栏",
  },
  autoHide: {
    title: ["Auto-hide tab bar", "自动隐藏标签栏"],
    description: [
      "Hide the tab bar while editing. Move the pointer to the top to bring it back.",
      "编辑时自动收起标签栏。将指针移到窗口顶部即可重新显示。",
    ],
    terms:"hide tabs focus writing 沉浸式 写作 专注",
  },
  previewtab: {
    title: ["Page previews on tab hover", "悬停在标签页上时预览页面"],
    description: [
      "Preview a page without leaving your current tab.",
      "无需切换标签页即可预览内容。",
    ],
  },
  recording: {
    title:["Enable on-device transcription","启用本机语音识别"],
    description:["Use system speech recognition on this computer for live meetings and audio files.","在这台电脑上使用系统语音识别转写现场会议和音频文件。"],
    terms:"macOS Windows Apple microphone speech audio recording 转录 语音识别 麦克风 录音",
  },
  meetingDatabase:{
    title:["Set default meetings database for workspace","设置工作区默认会议数据库"],
    description:["Choose where new notes go in this workspace on this computer. A personal default or a matching filing rule takes priority.","在本机为此工作区选择新会议记录的保存位置。个人默认设置和匹配的归档规则优先。"],
    terms:"database store page archive 数据库 保存位置 归档"
  },
  filing:{
    title:["Set personal default meetings database","设置个人默认会议数据库"],
    description:["Select a database to store new meeting notes you create.","选择用于保存新会议记录的数据库。"],
    terms:"filing personal database 归档 会议 数据库"
  },
  rules:{
    title:["Your filing rules","你的归档规则"],
    description:["Send specific meetings to a database other than your default.","将特定会议保存到其他数据库。"],
    terms:"filing rules title import source calendar 归档规则 条件 来源 标题 日历 导入"
  },
  speech: {
    title: ["Transcription language", "转录语言"],
    description: [
      "Choose the language system speech recognition should listen for in new meetings.",
      "为新的会议选择系统语音识别使用的语言。",
    ],
    terms:
      "recordings dictation microphone transcribe 实时转写 语音转文字 录音 麦克风 粤语 广东话",
  },
  format: {
    title: ["Summary format", "摘要格式"],
    description: [
      "Choose a starting format for new meeting notes.",
      "为新的会议记录选择整理格式。",
    ],
    terms: "standup interview project template 访谈 项目 模板 会议纪要",
  },
  summarize: {
    title: ["Summarize when finished", "结束时自动总结"],
    description: [
      "Use Codex to summarize the transcript after a minute of live audio or an audio import.",
      "现场转写满一分钟或导入音频后，将文字交给 Codex 整理。",
    ],
    terms: "automatic AI summary 自动整理 总结",
  },
  displayname: {
    title: ["Display name", "显示名称"],
    description: [
      "The name shown on your pages and comments.",
      "你在页面和批注中显示的名字。",
    ],
    terms: "profile account preferred name 账户 昵称 个人资料",
  },
} satisfies Record<string, Choice>;
export type PreferenceKey = keyof typeof choices;
const details: Record<string, Record<string, Choice>> = {
  preferences: Object.fromEntries(
    [
      "theme",
      "contrast",
      "newline",
      "latex",
      "language",
      "monday",
      "startup",
      "searchtab",
      "commandSearch",
      "searchShortcut",
      "assistantShortcut",
      "menuBar",
      "autoHide",
      "previewtab",
    ].map((key) => [key, choices[key as PreferenceKey]]),
  ),
  profile: {
    displayname: choices.displayname,
    portrait:{title:["Profile photo","头像"],description:["Choose or remove a photo.","添加或移除个人头像。"],terms:"avatar portrait 个人照片 更改头像"},
  },
  notifications:{
    "notice-system":{title:["Desktop notifications","桌面通知"],description:["Choose when macOS shows banners.","选择 macOS 横幅显示方式。"],terms:"push system macOS 推送 横幅"},
    "notice-reply":{title:["Comments and mentions","批注与提及"],description:["Get alerts for agent replies.","接收智能体回复提醒。"],terms:"comments 批注 评论 回复"},
    "notice-reminder":{title:["Page reminders","页面提醒"],description:["Alerts for dates on a page.","接收页面中的日期提醒。"]},
    "notice-calendar":{title:["Calendar events","日历活动"],description:["Get an alert when a meeting starts.","会议开始时提醒。"]},
    "notice-agent":{title:["Agent tasks","智能体任务"],description:["Get an alert when an agent finishes.","接收智能体任务完成提醒。"]},
    "notice-audible":{title:["Notification sound","通知声音"],description:["Choose whether to play a sound.","选择是否播放通知提示音。"]},
    "notice-dock":{title:["Badge icon","程序坞角标"],description:["Show the unread count in your Dock.","在程序坞上显示未读数。"],terms:"dock 程序坞"},
    "notice-test":{title:["Send test notification","发送测试通知"],description:["Preview an alert.","预览提醒。"]},
    "notice-inApp":{title:["In-app notifications","应用内通知"],description:["Show alerts in the workspace.","在工作区显示提醒。"]},
    "notice-badge":{title:["Unread count","未读计数"],description:["Show a badge beside Inbox.","在收件箱旁显示未读数。"]},
    "notice-quiet":{title:["Quiet hours","免打扰时段"],description:["Pause alerts at specific times.","定时暂停提醒。"],terms:"do not disturb dnd 勿扰 夜间"},
  },
  sidebar: {
    presets: {
      title: ["Tab presets", "标签页预设"],
      description: ["Add, arrange and preview sidebar tabs.", "添加、排列和预览侧边栏标签页。"],
      terms: "default optional new tab 自定义 默认 可选 分区 快捷方式",
    },
  },
  general: {
    workspaceName: {
      title: ["Workspace name", "工作区名称"],
      description: ["Rename the workspace.", "更改工作区名称。"],
      terms: "rename 名字 重命名",
    },
    workspaceIcon: {
      title: ["Workspace icon", "工作区图标"],
      description: ["Upload an image or pick an icon.", "上传图片或选择图标。"],
      terms: "emoji logo 头像 标志 表情",
    },
    landing: {
      title: ["Custom landing page", "自定义启动页"],
      description: ["Choose a page to open instead of Home.", "选择启动时显示的页面。"],
      terms: "default start home 默认主页 首页 打开",
    },
  },
  meetings: {
    speech: choices.speech,
    recording: choices.recording,
    meetingDatabase: choices.meetingDatabase,
    filing: choices.filing,
    rules: choices.rules,
    format: choices.format,
    summarize: choices.summarize,
  },
  ai: {
    personalize: {
      title: ["Personalization", "个性化"],
      description: ["Change your assistant’s name and appearance.", "更改助手的名称和外观。"],
      terms: "accessories appearance 头像 配饰 个性 设置 名称",
    },
    instructions: {
      title: ["Instructions", "指令"],
      description: ["Set the page your assistant follows.", "设置助手遵循的指令页。"],
      terms: "role preferences 指令页 规则 提示词",
    },
    memories: {
      title: ["Saved memories", "已保存的记忆"],
      description: ["Review and manage what your agents remember.", "查看和管理助手记住的内容。"],
      terms: "memory about me forget custom agent 记忆 智能体 自定义 删除",
    },
    codex: {
      title: ["Codex", "Codex"],
      description: [
        "Check your connection and remaining limits.",
        "查看连接和可用额度。",
      ],
      terms: "quota usage credits reset 限额 余额 剩余 配额 登录 用量 重置",
    },
    primary: {
      title: ["Default model", "默认模型"],
      description: [
        "Choose a model for tasks without an override.",
        "适用于未单独分配模型的任务。",
      ],
      terms: "select model effort 选择 切换",
    },
    tasks: {
      title: ["Models by task", "按任务选择"],
      description: [
        "Assign a different model to each task.",
        "为不同任务分配模型。",
      ],
      terms: "model routing 模型分配",
    },
    ...Object.fromEntries(
      routeTasks.map((task) => [
        "task-" + task,
        {
          title: taskNames[task],
          description: [
            "Choose the model for this task.",
            "为此任务指定模型。",
          ],
          terms: task === "discussion" ? "评论 智能体 agent" : "",
        },
      ]),
    ),
    auto: {
      title: ["Auto", "Auto"],
      description: [
        "Configure automatic model selection.",
        "配置自动分配模型的规则。",
      ],
      terms: "classifier effort routing 自动路由 分类器 推理强度 轻量",
    },
    review: {
      title: ["Fast model review", "快速模型复核"],
      description: [
        "Review uncertain routing choices.",
        "不确定时由快速模型复核。",
      ],
    },
    trial: {
      title: ["Preview routing", "测试分配"],
      description: [
        "Try a prompt without using Codex limits.",
        "在本机测试提示词，不使用 Codex 额度。",
      ],
      terms: "simulate 预览 试用 测试模型",
    },
  },
};

const english: Record<string, string> = {
  general: "general",
  sidebar: "sidebar",
  onedrive: "OneDrive sync cloud offline restore recovery Microsoft 同步 云盘 恢复 离线 微软",
  ai: "AI model",
  profile: "my profile",
  meetings: "meeting notes",
  emoji: "emoji shortcode 自定义表情 表情符号 上传图片",
  import: "import ChatGPT CSV PDF HTML Markdown Word ZIP EPUB Excel PowerPoint files completed 导入 对话 课件 文件 已完成",
  notifications: "notifications",
  data: "data privacy",
  tokens: "API tokens",
  prompts: "prompt library",
  preferences: "preferences",
  activity: "analytics",
  audit: "audit log",
};
export type SettingHit = {
  entry: SettingsEntry;
  path: string;
  key?: string;
  title: string;
  description?: string;
};
function normalize(text: string) {
  return text
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\s·/._-]+/g, "");
}

/** Search only entries the caller may access. The list uses static labels,
 * never workspace text, profile information, model output or secrets. */
export function findSettings(
  groups: SettingsSection[],
  locale: string,
  q: string,
  codex: boolean,
  local = groups.some(group=>group.items.some(entry=>entry.id==="meetings")),
  desktop = false,
) {
  const terms = q
    .normalize("NFKC")
    .trim()
    .split(/\s+/)
    .map(normalize)
    .filter(Boolean);
  const blocks: { hits: SettingHit[]; score: number }[] = [];
  if (!terms.length) return [];
  const lang = locale.startsWith("zh") ? 1 : 0;
  const needle = terms.join("");
  const rank = (labels: string[]) =>
    Math.min(
      ...labels.map((label) => {
        const text = normalize(label);
        return text === needle
          ? 0
          : text.startsWith(needle)
            ? 1
            : text.includes(needle)
              ? 2
              : 3;
      }),
    );
  const match = (text: string) => {
    const haystack = normalize(text);
    return terms.every((term) => haystack.includes(term));
  };
  for (const group of groups) {
    for (const entry of group.items) {
      const title = desktopLabel(locale, entry.label);
      const path = desktopLabel(locale, group.label) + " / " + title;
      const entryTerms = [
        entry.label,
        title,
        desktopLabel("zh", entry.label),
        english[entry.id] ?? "",
      ].join(" ");
      const hits = Object.entries(details[entry.id] ?? {}).filter(
        ([key, item]) =>
          (desktop || !["commandSearch","searchShortcut","assistantShortcut","menuBar"].includes(key)) &&
          (key!=="latex"||local) && (entry.id!=="notifications"||local) && (entry.id!=="general"||local) &&
          (entry.id !== "ai" || codex) &&
          (match([...item.title, ...item.description, item.terms].join(" ")) ||
            (terms.length > 1 &&
              match([entryTerms, ...item.title, item.terms].join(" ")))),
      );
      if (!match(entryTerms) && !hits.length) continue;
      hits.sort((a, b) => rank(a[1].title) - rank(b[1].title));
      const score = Math.min(
        rank([entry.label, title]),
        hits.length ? rank(hits[0][1].title) : 3,
      );
      const section: SettingHit[] = [{ entry, path, title }];
      for (const [key, item] of hits)
        section.push({
          entry,
          path,
          key,
          title: item.title[lang],
          description: item.description[lang],
        });
      blocks.push({ score, hits: section });
    }
  }
  return blocks.sort((a, b) => a.score - b.score).flatMap((b) => b.hits);
}
