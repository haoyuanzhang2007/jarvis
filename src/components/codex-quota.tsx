import type { CodexStatus, CodexWindow } from "@/lib/codex-model";

function periodText(minutes: number | null, zh: boolean) {
  if (minutes === 10080) return zh ? "每周" : "Weekly";
  if (!minutes) return zh ? "当前周期" : "Current window";
  if (minutes % 1440 === 0)
    return zh ? minutes / 1440 + " 天" : minutes / 1440 + " days";
  if (minutes % 60 === 0)
    return zh ? minutes / 60 + " 小时" : minutes / 60 + " hours";
  return zh ? minutes + " 分钟" : minutes + " minutes";
}

export function Quota({
  window: quota,
  zh,
}: {
  window: CodexWindow;
  zh: boolean;
}) {
  const label = periodText(quota.windowDurationMins, zh);
  const reset = quota.resetsAt && new Date(quota.resetsAt * 1000);
  return (
    <div className="codex-quota">
      <span>{label}</span>
      <progress aria-label={label} max={100} value={100 - quota.usedPercent} />
      <span>
        {100 - quota.usedPercent}% {zh ? "剩余" : "left"}
      </span>
      {reset && (
        <span>
          {zh ? "自动重置 " : "Resets "}
          {reset.toLocaleString(zh ? "zh-CN" : "en", {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </span>
      )}
    </div>
  );
}

export function ResetCredits({
  value,
  zh,
}: {
  value: CodexStatus["resetCredits"];
  zh: boolean;
}) {
  if (!value) return null;
  const { count, firstExpiry } = value;
  const date = firstExpiry ? new Date(firstExpiry * 1000) : null;
  const time = date?.toLocaleString(zh ? "zh-CN" : "en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <div className="codex-reset-credits">
      <span>
        {zh
          ? `可用重置次数 ${count}`
          : `${count} reset${count === 1 ? "" : "s"} available`}
      </span>
      {date && (
        <time dateTime={date.toISOString()}>
          {zh
            ? (count > 1 ? "最早到期 " : "到期 ") + time
            : (count > 1 ? "First expires " : "Expires ") + time}
        </time>
      )}
    </div>
  );
}
