import { externalImageSrc } from "@/lib/external-image";
import { pageIconToCss, type PageIcon } from "@/lib/page-icon";
import { PageSymbol } from "./page-symbol";

export function CalloutIcon({icon,reading=false}:{icon:PageIcon;reading?:boolean}){
  switch(icon.kind){
    case "none":return null;
    case "symbol":return <PageSymbol value={icon.value}/>;
    case "image":
      return <span className="callout-image" aria-hidden
        style={pageIconToCss(reading?{kind:"image",value:externalImageSrc(icon.value)}:icon)}/>;
    case "emoji":return <>{icon.value}</>;
  }
}
