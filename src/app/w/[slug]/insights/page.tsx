import {notFound} from "next/navigation";
import {workspaceRequest} from "@/server/workspace-request";
import {ChatInsights} from "@/components/sidebar/chat-insights";
export const metadata={title:"Insights"};
export default async function InsightsPage({params}:{params:Promise<{slug:string}>}){
 const {slug}=await params;
 const {scope,workspace,user}=await workspaceRequest(slug);
 if(scope!==null)notFound();
 return <ChatInsights workspaceId={workspace.id} slug={slug} locale={user.locale}/>;
}
