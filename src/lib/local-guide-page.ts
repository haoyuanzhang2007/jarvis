import { supportsDesktopServices, windowsHost } from "@/lib/desktop-host";
import type { BlockDoc, RichNode } from "./blocks";
import { pageSearchText } from "./search";

/** A real, editable page. Only created at first boot, never refreshed over user edits. */
export function localGuidePage(locale: string, legacy: boolean | "beforeSync" = false) {
  const zh = locale === "zh";
  const localize = (text: string) => !windowsHost() ? text : text
    .replaceAll("⌘ ⇧ M", "Ctrl Shift M").replaceAll("⌘ K", "Ctrl K")
    .replaceAll("两台 Mac", "两台设备").replaceAll("two Macs", "two devices")
    .replaceAll("这台 Mac", "这台电脑").replaceAll("另一台 Mac", "另一台设备")
    .replaceAll("this Mac", "this PC").replaceAll("other Mac", "other device")
    .replaceAll("菜单栏", "任务栏").replaceAll("menu bar", "taskbar");
  const paragraph = (text: string): RichNode => ({
    type: "paragraph",
    content: localize(text)
      .split("`")
      .filter(Boolean)
      .map((value, i) => ({
        type: "text",
        text: value,
        ...(i % 2 ? { marks: [{ type: "code" }] } : {}),
      })),
  });
  const heading = (text: string): RichNode => ({
    type: "heading",
    attrs: { level: 2 },
    content: [{ type: "text", text: localize(text) }],
  });
  const title = zh ? "开始使用 Jarvis" : "Getting started";
  const content: BlockDoc = {
    type: "doc",
    content: [
      paragraph(
        zh
          ? "这是你的第一篇笔记。可以直接修改，在下面继续写，或把整页移到废纸篓。"
          : "This is your first note. Edit it, keep writing below or move the page to Trash.",
      ),
      heading(zh ? "写下第一个想法" : "Start with a thought"),
      paragraph(
        zh
          ? "在空行输入 `/`，挑一个待办事项、标题或公式。把指针移到段落左侧，拖动六点手柄就能调整顺序。"
          : "Type `/` on an empty line to add a to-do, heading or equation. Drag the six dots beside a paragraph to move it.",
      ),
      { type: "paragraph" },
      heading(zh ? "把资料放在一起" : "Organize your material"),
      paragraph(
        zh
          ? "在侧边栏新建页面，把子页面放在同一门课或同一个项目下面。输入 `/database` 可以建一个作业跟踪表。按 `⌘ K` 搜索整个工作区。"
          : "Create a page in the sidebar and nest notes under a course or project. Try `/database` for an assignment tracker. Press `⌘ K` to search the workspace.",
      ),
      heading(zh ? "让 Jarvis 读懂这一段" : "Ask Jarvis about a passage"),
      paragraph(
        zh
          ? "在设置里连接 Codex 后，选中文字，按 `⌘ ⇧ M` 添加批注。输入 `@jarvis`，再写下你的要求。比如“结合整篇文章，给这一段补个例子”。在工作记录里可以查看和撤销修改。"
          : "Once you connect Codex, select text and press `⌘ ⇧ M` to comment. Mention `@jarvis` and ask for an example that fits the whole page. You can review and undo changes in the work log.",
      ),
      heading(zh ? "记录会议" : "Take meeting notes"),
      paragraph(
        zh
          ? "输入 `/meeting` 可添加会议记录。开始录音前先征得参会者同意。转写完成后，可以让 Jarvis 整理决定和待办事项。"
          : "Use `/meeting` for meeting notes. Get everyone’s permission before recording. When the transcript is ready, ask Jarvis to list decisions and follow-ups.",
      ),
      heading(zh ? "保存一份副本" : "Keep a copy"),
      paragraph(
        zh
          ? "笔记和附件保存在这台 Mac 上。打开「设置」里的「数据与隐私」可以导出工作区内容。"
          : "Notes and attachments are stored on this Mac. To export your workspace, open Data & privacy in Settings.",
      ),
      { type: "horizontalRule" },
      paragraph(
        zh
          ? "在左下角的「？」里可以重新打开新手引导、查找快捷键。用工作区菜单里的「设置」更改外观、导入资料或配置 AI。"
          : "Open the question mark in the sidebar to replay the setup tour or find shortcuts. Open Settings from the workspace menu for appearance, imports and AI.",
      ),
    ],
  };
  // Block ids are scoped to the page. Stable ids let an untouched guide
  // switch language and accept exact-range comments before the first edit.
  if (legacy !== true) {
    content.content.forEach((block, index) => {
      block.attrs = { ...block.attrs, id: "blk_guide_" + index };
    });
  }
  // Keep the original ids stable for comments on the rest of the starter note.
  if (!legacy && supportsDesktopServices()) {
    const sync = [
      heading(zh ? "用 OneDrive 同步两台 Mac" : "Sync two Macs with OneDrive"),
      paragraph(
        zh
          ? "打开「设置」→「OneDrive 同步」，选择这台 Mac 已登录的 OneDrive 目录，点「开始同步」。把恢复码单独存入密码管理器，再点「启用同步」。"
          : "In Settings, open OneDrive sync. Choose your OneDrive folder and select Set up sync. Save the recovery code in a password manager before you select Enable sync.",
      ),
      paragraph(
        zh
          ? "在另一台 Mac 上使用相同的账号和连接方式，点「连接已有工作区」。输入恢复码，核对工作区和页面数，再点「合并并同步」。"
          : "On your other Mac, use the same account and connection method. Choose Join existing workspace, enter your recovery code and check the workspace and page count before selecting Merge and sync.",
      ),
      paragraph(
        zh
          ? "离线也可以写。联网后打开 Jarvis，点页面右上角的云朵查看状态。「已写入同步目录」表示已保存到这台 Mac。切换设备前，再到菜单栏确认 OneDrive 已上传完成。遇到冲突可在同步设置中选择保留的版本。"
          : "You can write offline. Reopen Jarvis when online and check the cloud icon on the page. Saved to OneDrive folder means saved on this Mac. Check the OneDrive menu bar icon for upload completion before switching devices. Resolve conflicts in sync settings.",
      ),
      paragraph(
        zh
          ? "同步也会传递删除操作。请另外备份重要资料，妥善保管恢复码。"
          : "Deletions sync too. Keep a separate backup of important notes and protect your recovery code.",
      ),
    ];
    sync.forEach((block, index) => {
      block.attrs = { ...block.attrs, id: "blk_guide_sync_" + index };
    });
    content.content.splice(content.content.findIndex(block => block.type === "horizontalRule"), 0, ...sync);
  }
  return { title, content, searchText: pageSearchText(title, content) };
}
