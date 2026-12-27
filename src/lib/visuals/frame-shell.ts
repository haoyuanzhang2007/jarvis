// Fixed markup only. See the CSP and sandbox on /api/visual-frame.
export const FRAME=`<!doctype html>
<html><head><meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<style>
:root{font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color-scheme:light dark}
*{box-sizing:border-box}body{margin:0;display:flow-root;overflow-wrap:anywhere}body>svg:only-of-type{width:100%;display:block;height:auto}
canvas,svg,img{max-width:100%}img{height:auto}button,input,select,textarea{font:inherit}button,input[type=range],summary{cursor:pointer}
button,input,select,textarea{max-width:100%}button{color:inherit}a{color:inherit}
input[type=range]{vertical-align:middle;accent-color:#2383e2}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head><body>`;

