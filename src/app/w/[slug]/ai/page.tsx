import {notFound} from "next/navigation";
import {workspaceRequest} from "@/server/workspace-request";
export const metadata={title:"Chat"};

/** The persistent workspace shell owns one composer and one stream for
 * the full-page, floating and sidebar layouts. */
export default async function AssistantPage({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params;
 const {scope}=await workspaceRequest(slug);
 if(scope!==null)notFound();
 return null;
}
