"use client";
import dynamic from "next/dynamic";

export const ChatImportDialog=dynamic(()=>import("./chat-import-dialog"),{ssr:false});
