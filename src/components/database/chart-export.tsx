"use client";

import Image from "next/image";
import { useState, type RefObject } from "react";
import { Clipboard, Download, FileImage, X } from "lucide-react";
import { Title } from "@radix-ui/react-dialog";
import { toast } from "sonner";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { t } from "@/lib/i18n";
import { chartXml, pngBlob, saveChart, svgBlob } from "@/lib/chart-image-client";

export function ChartExport({host,locale,title,viewId,databaseId}: {
  host: RefObject<HTMLElement|null>; locale:string; title:string; viewId:string; databaseId:string;
}) {
  const [xml, setXml] = useState("");
  const [background, setBackground] = useState(true);
  const [busy, setBusy] = useState(false);
  const zh=locale.startsWith("zh");
  const label=zh?"将图表另存为…":"Save chart as…";
  const prepare=(solid:boolean) => {
    try {
      if (host.current) setXml(chartXml(host.current,solid));
      setBackground(solid);
    } catch {
      toast.error(zh?"无法预览图表":"Could not preview the chart.");
    }
  };
  const save=async (kind:"png"|"svg"|"clipboard")=>{
    setBusy(true);
    try {
      if (kind==="clipboard") {
        await navigator.clipboard.write([new ClipboardItem({"image/png":pngBlob(xml)})]);
        toast.success(zh?"已复制 PNG":"PNG copied");
      } else {
        const blob=kind==="svg" ? svgBlob(xml) : await pngBlob(xml);
        await saveChart(blob,kind,title,databaseId,viewId);
      }
      setXml("");
    } catch {
      toast.error(kind==="clipboard" ? (zh?"无法复制，请下载 PNG":"Could not copy. Try downloading the PNG.") :
        (zh?"无法下载图表":"Could not download this chart."));
    } finally {setBusy(false);}
  };
  return (
    <>
      <button type="button" className="db-tool focus-ring" title={label} aria-label={label}
        onClick={()=>prepare(background)}><Download /></button>
      <Dialog open={!!xml} onOpenChange={open=>{if (!open) setXml("");}}>
        <DialogContent className="db-chart-export" aria-describedby={undefined}>
          <header><Title>{label}</Title><DialogClose asChild>
            <button type="button" className="db-tool focus-ring" aria-label={t(locale,"close")}><X/></button>
          </DialogClose></header>
          <div className="db-chart-preview" data-solid={background}>
            {xml && <Image unoptimized width={1000} height={500} alt={title} src={"data:image/svg+xml;charset=UTF-8," + encodeURIComponent(xml)} />}
          </div>
          <Switch size="sm" checked={background} onCheckedChange={prepare} label={zh?"包含背景":"Include background"} />
          <footer>
            <button type="button" className="focus-ring" disabled={busy} onClick={()=>save("clipboard")}><Clipboard />{zh?"复制为 PNG":"Copy as PNG"}</button>
            <button type="button" className="focus-ring" disabled={busy} onClick={()=>save("svg")}><FileImage />{zh?"下载 SVG":"Download SVG"}</button>
            <button type="button" className="focus-ring" disabled={busy} onClick={()=>save("png")}><Download />{zh?"下载 PNG":"Download PNG"}</button>
          </footer>
        </DialogContent>
      </Dialog>
    </>
  );
}
