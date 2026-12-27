"use client";

import { ArrowUpRight, ChevronDown, Globe } from "lucide-react";
import { memo, useState } from "react";
import { toast } from "sonner";
import { webSources, type WebSource } from "@/lib/web-sources";
import { useDevicePreference, writePreference } from "./device-preferences";

/** A separate switch from the three local scopes. Changing chat, narrowing
 * the selected pages, or resetting local sources must never toggle it. */
export function useChatWeb(workspaceId: string, zh: boolean) {
  const key = "jarvis:web-search:" + workspaceId;
  const preference = useDevicePreference(key);
  const [temporary, setTemporary] = useState<{ key: string; value: boolean }>();
  const enabled = temporary?.key === key ? temporary.value : preference !== "0";
  function change(value: boolean) {
    if (writePreference(key, value ? "1" : "0")) setTemporary(undefined);
    else {
      setTemporary({ key, value });
      toast.message(zh ? "无法保存联网偏好，此次设置仅在当前窗口有效。" : "Could not save web search preferences. This change applies to this window only.");
    }
  }
  return { enabled, change };
}

export function WebSearchButton({ enabled, change, zh }: {
  enabled: boolean;
  change: (value: boolean) => void;
  zh: boolean;
}) {
  const name = zh ? "联网搜索" : "Web search";
  const hint = enabled
    ? zh ? "已开启，按需向 Bing 或 DuckDuckGo 发送搜索词。点击关闭" : "On. Searches Bing or DuckDuckGo when needed. Click to turn off"
    : zh ? "已关闭，点击开启" : "Off. Click to turn on";
  return (
    <button type="button" className="shell-icon focus-ring chat-web-toggle"
      title={name + " · " + hint} aria-label={name} aria-pressed={enabled}
      onMouseDown={(e) => e.preventDefault()} onClick={() => change(!enabled)}>
      <Globe aria-hidden />
      <span>{name}</span>
    </button>
  );
}

/** Search candidates are not necessarily citations. Only label a link as
 * cited if the answer actually contains that result's URL. */
export const WebSourceList = memo(function WebSourceList({ value, answer, zh }: {
  value: WebSource[]; answer?: string; zh: boolean;
}) {
  const results = webSources(value);
  if (!results.length) return null;
  const cited = answer ? results.filter(source => answer.includes("](" + source.url + ")")) : [];
  const sources = cited.length ? cited : results;
  const label = cited.length ? zh ? "网页来源" : "Web sources" : zh ? "搜索结果" : "Search results";
  return (
    <details className="chat-web-results">
      <summary className="focus-ring">
        <Globe aria-hidden />
        {label} <span>{sources.length}</span>
        <ChevronDown aria-hidden />
      </summary>
      <ul>
        {sources.map(({ url, title }) => (
          <li key={url}>
            <a href={url} title={url} target="_blank" rel="noopener noreferrer nofollow">
              <span><bdi>{title}</bdi><small>{new URL(url).hostname.replace(/^www\./, "")}</small></span>
              <ArrowUpRight aria-hidden />
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
});
