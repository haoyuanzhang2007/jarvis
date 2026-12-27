// Config-time only. Generate the executable and its exact CSP together.
// Nothing from the workspace is read into this isolated viewer.
const {createHash}=require("node:crypto");
const {mkdirSync,readFileSync,writeFileSync,renameSync}=require("node:fs");
const {join}=require("node:path");

function prepareFrame(root){
  const {buildSync}=require("esbuild");
  const {outputFiles}=buildSync({
    absWorkingDir:root,entryPoints:["src/lib/visuals/frame-client.ts"],
    bundle:true,write:false,minify:true,target:"es2022",platform:"browser",format:"iife",
    legalComments:"inline",supported:{"inline-script":false},
  });
  const script=outputFiles[0].text;
  if(/<\/script\b/i.test(script))throw new Error("Invalid preview viewer.");
  const hash=createHash("sha256").update(script).digest("base64");
  const policy=[
    "default-src 'none'","sandbox allow-scripts","base-uri 'none'","object-src 'none'",
    "frame-src 'none'","form-action 'none'","connect-src 'none'","frame-ancestors 'self'",
    "script-src 'sha256-"+hash+"' 'wasm-unsafe-eval'","script-src-attr 'none'",
    "style-src 'unsafe-inline'","img-src data:","font-src data:",
  ].join("; ");
  const target=join(root,"build","visual-frame.cjs");
  const source="module.exports="+JSON.stringify({script,policy})+";\n";
  let previous="";
  try{previous=readFileSync(target,"utf8")}catch(e){if(e.code!=="ENOENT")throw e}
  if(source!==previous){
    mkdirSync(join(root,"build"),{recursive:true});
    const tmp=target+"."+process.pid;
    writeFileSync(tmp,source);
    renameSync(tmp,target);
  }
  return [
    {key:"Content-Security-Policy",value:policy},
    {key:"X-Frame-Options",value:"SAMEORIGIN"},
    {key:"Referrer-Policy",value:"no-referrer"},
    {key:"Permissions-Policy",value:"accelerometer=(), gyroscope=(), magnetometer=(), usb=(), camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), payment=(), display-capture=()"},
  ];
}

module.exports={prepareFrame};
if(require.main===module)prepareFrame(join(__dirname,"../.."));
