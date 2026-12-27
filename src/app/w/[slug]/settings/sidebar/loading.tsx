import { Skeleton } from "@/components/ui/skeleton";

export default function SidebarLoading() {
  return (
    <div className="preset-settings" aria-busy="true">
      <Skeleton variant="block" width={94} height={32} />
      <Skeleton variant="block" width="51%" height={22} className="mt-3" />
      <div className="preset-toolbar">
        <Skeleton variant="block" width={110} height={21} />
        <Skeleton variant="block" width={70} height={28} />
      </div>
      <div className="preset-columns">
        <div className="grid content-start gap-2">
          <Skeleton variant="block" width={80} height={18} />
          {[0, 1, 2].map((row) => (
            <Skeleton variant="block" key={row} width="100%" height={46} />
          ))}
        </div>
        <Skeleton variant="block" width="100%" height="var(--sample-height)" />
      </div>
    </div>
  );
}
