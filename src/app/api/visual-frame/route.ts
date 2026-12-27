import { FRAME } from "@/lib/visuals/frame-shell";
import { policy, script } from "../../../../build/visual-frame.cjs";

// A fixed, pre-rendered asset. The opaque-origin viewer receives content
// from its embedding page in memory, never via this HTTP response.
export const runtime = "nodejs";
export const dynamic = "force-static";

export function GET() {
  const html=FRAME+"<script>"+script+"</script></body></html>";
  return new Response(html,{headers:{
    "Content-Type":"text/html; charset=utf-8",
    "Content-Security-Policy":policy,
    "X-Frame-Options":"SAMEORIGIN",
    "Referrer-Policy":"no-referrer",
    "Cache-Control":"private, max-age=0, must-revalidate",
  }});
}
