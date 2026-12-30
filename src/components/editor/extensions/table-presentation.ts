import { TableView } from "@tiptap/extension-table";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { blockColorHue } from "./block-colors";
import { hueInk,hueSurface } from "@/lib/palette";
import { tableDividerPlugin } from "../table-divider";
import { FittedTable } from "../fitted-table";
import { currentCell, editTable, fillTableSelection, verticalCell } from "../simple-table";
import { cellSelectionText } from "../table-clipboard";

/** TipTap sets min-width when a fixed column is reset but leaves the old
 * inline width in place. Clear that stale width on Fit and on history undo. */
export class DocumentTableView extends TableView {
  private fit?: FittedTable;

  constructor(...args: ConstructorParameters<typeof TableView>) {
    super(...args);
    this.updateFit();
  }

  private updateFit() {
    if (this.node.attrs.fitToWidth === true) {
      this.fit ??= new FittedTable(this.dom, this.table, this.colgroup, this.cellMinWidth);
      this.fit.update(this.node);
    } else if (this.fit) {
      this.fit.destroy();
      this.fit = undefined;
    }
  }

  destroy() { this.fit?.destroy(); }

  override update(node: PMNode) {
    const first = this.node.firstChild;
    if (!super.update(node)) return false;
    if (node.firstChild !== first) {
      let i = 0;
      node.firstChild?.forEach(cell => {
        for(let j=0;j<cell.attrs.colspan;j++,i++) {
          const col=this.colgroup.children[i] as HTMLElement | undefined;
          if(!col)continue;
          if(!cell.attrs.colwidth?.[j]&&col.style.width)col.style.removeProperty("width");
          if(cell.attrs.colwidth?.[j]&&col.style.minWidth)col.style.removeProperty("min-width");
        }
      });
    }
    this.updateFit();
    return true;
  }
}

/** Keep table presentation in schema attributes. The active-cell border
 * and the menu handles are separate view state. */
export const TablePresentation=Extension.create({
  name:"tablePresentation",
  priority:115,
  addGlobalAttributes(){
    return [{
      types:["table"],
      attributes:{
        fitToWidth:{
          default:null,
          parseHTML:element=>element.hasAttribute("data-fit-width") || null,
          renderHTML:attrs=>attrs.fitToWidth === true ? {"data-fit-width":""} : {},
        },
      },
    },{
      types:["tableCell","tableHeader"],
      attributes:{
        backgroundColor:{
          default:null,
          parseHTML:element=>blockColorHue(element.getAttribute("data-cell-tone")),
          renderHTML:attrs=>{
            const hue=blockColorHue(attrs.backgroundColor);
            return hue?{"data-cell-tone":hue,style:"background-color:"+hueSurface(hue)}:{};
          },
        },
        cellInk:{
          default:null,
          parseHTML:element=>blockColorHue(element.getAttribute("data-cell-ink")),
          renderHTML:attrs=>{
            const hue=blockColorHue(attrs.cellInk);
            return hue?{"data-cell-ink":hue,style:"color:"+hueInk(hue)}:{};
          },
        },
      },
    }];
  },
  addProseMirrorPlugins(){
    return [tableDividerPlugin(),new Plugin({
      props:{
        clipboardTextSerializer: (_slice, view) => cellSelectionText(view.state),
        handleKeyDown:(view,event)=>{
        if(!view.editable||view.composing||event.isComposing||event.keyCode===229||
          event.defaultPrevented||event.altKey||event.shiftKey)return false;
        const {state}=view;
        if(!event.ctrlKey&&!event.metaKey&&event.key==="Enter"){
          const tr=verticalCell(state);
          if(!tr)return false;
          if(tr.selectionSet)view.dispatch(tr.scrollIntoView());
          return true;
        }
        if(!(state.selection instanceof CellSelection))return false;
        const key = event.key.toLowerCase();
        if (!(event.metaKey || event.ctrlKey) || (key !== "d" && key !== "r")) return false;
        // Neither Reload nor Duplicate block should win for a cell selection,
        // even if a merged cell prevents a safe fill.
        event.preventDefault();
        const here=currentCell(state);
        if(!here)return true;
        const {box}=here;
        const target=state.selection.isRowSelection()&&box.bottom===box.top+1?
          {axis:"row" as const,index:box.top}:state.selection.isColSelection()&&box.right===box.left+1?
          {axis:"column" as const,index:box.left}:null;
        const tr = key === "d" && target
          ? editTable(state, { ...here, ...target }, { action: "duplicate" })
          : fillTableSelection(state, key === "d" ? "down" : "right");
        if (tr) view.dispatch(tr.scrollIntoView());
        return true;
      }},
    })];
  },
});
