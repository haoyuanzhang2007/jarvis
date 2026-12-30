#!/bin/zsh
set -eu
host=$(cat "$HOME/.config/jarvis-cloud/host")
[[ "$host" =~ '^[a-zA-Z][a-zA-Z0-9_-]{0,62}$' ]] || exit 1
print "正在连接已配置的 Jarvis 云节点。请按下方提示在浏览器登录，勿转发登录码。"
if "${0:A:h}"/ssh-direct   "$host" '/opt/jarvis-agent/launch login'; then
  print "登录完成。回到 Jarvis，在对话框中选择云 Agent。"
else
  print "登录未完成。节点繁忙时请稍后再试。"
fi
read -r '?按回车键退出。'
