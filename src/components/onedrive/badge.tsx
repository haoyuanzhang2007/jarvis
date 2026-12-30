"use client";
import { useSyncExternalStore } from "react";
import Link from "next/link";
import {
  Cloud,
  CloudAlert,
  CloudCheck,
  CloudUpload,
  RefreshCw,
  Pause,
} from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { subscribeDrive, currentDrive } from "./client";

export function OneDriveBadge({
  workspaceId,
  slug,
  locale,
}: {
  workspaceId: string;
  slug: string;
  locale?: string;
}) {
  const s = useSyncExternalStore(
    subscribeDrive,
    () => currentDrive(workspaceId),
    () => undefined,
  );
  if (!s?.linked) return null;
  const zh = locale?.startsWith("zh");
  const t = (a: string, b: string) => (zh ? a : b);
  const [Icon, label] = s.paused
    ? ([Pause, t("同步已暂停", "Paused")] as const)
    : s.problem
      ? ([
          CloudAlert,
          s.problem === "conflicts"
            ? t("有冲突需要处理", "Review conflicts")
            : t("同步未完成", "Sync incomplete"),
        ] as const)
      : s.busy
        ? ([RefreshCw, t("正在同步…", "Syncing…")] as const)
        : s.pending || !s.at
          ? ([CloudUpload, t("等待同步", "Changes pending")] as const)
          : s.drive === "folder"
            ? ([
                Cloud,
                t("已写入同步目录", "Saved to OneDrive folder"),
              ] as const)
            : ([CloudCheck, t("云端已确认", "Confirmed by OneDrive")] as const);
  const title = "OneDrive · " + label;
  const time = (d: number | string) =>
    new Date(d).toLocaleString(zh ? "zh-CN" : "en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={title}
          title={title}
          className="shell-icon focus-ring"
          data-onedrive-status=""
        >
          <Icon
            aria-hidden
            size={17}
            className={
              Icon === RefreshCw
                ? "motion-safe:animate-spin"
                : s.problem
                  ? "text-warning"
                  : "text-muted"
            }
          />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 text-sm">
        <div className="flex items-center gap-2 font-medium">
          <Cloud size={17} className="text-accent" aria-hidden />
          OneDrive
        </div>
        <div className="mt-2">{label}</div>
        {s.at && (
          <div className="mt-1 text-xs text-muted">
            {t("上次检查", "Last checked")} {time(s.at)}
          </div>
        )}
        {s.drive === "folder" && (
          <p className="mt-1 text-xs leading-5 text-muted">
            {t(
              "云端进度请查看 OneDrive 客户端。",
              "Check the OneDrive sync icon for cloud transfers.",
            )}
          </p>
        )}
        {!!s.activity?.length && (
          <div className="mt-3 max-h-44 overflow-auto border-t border-border pt-2 text-xs text-muted">
            <div className="mb-1">{t("最近写入", "Last published")}</div>
            {s.activity.map(({ here, at }, i) => (
              <div key={i} className="flex items-center justify-between py-1">
                <span>
                  {here
                    ? t("这台电脑", "This computer")
                    : t("设备 ", "Device ") + (i + 1)}
                </span>
                <time dateTime={at}>{time(at)}</time>
              </div>
            ))}
          </div>
        )}
        <Link
          className="focus-ring mt-3 block rounded-control text-sm text-link hover:underline"
          href={`/w/${slug}/settings?section=onedrive`}
          prefetch={false}
        >
          {s.problem === "conflicts"
            ? t("处理冲突", "Review conflicts")
            : t("管理同步", "Manage sync")}
        </Link>
      </PopoverContent>
    </Popover>
  );
}
