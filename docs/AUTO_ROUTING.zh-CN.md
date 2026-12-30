# 按任务选择本机 Codex 模型

[English](AUTO_ROUTING.md) · [文档目录](README.zh-CN.md)

打开「设置」中的 AI 设置，先连接本机 Codex。可以固定一个模型和强度，也可以选 Auto。每次请求遵循以下顺序。

1. 当次手选的模型或 Auto。
2. 对话、讨论、搜索分析、页面与文件编辑、写作、翻译、总结、数据库自动填充、会议整理、技能各自的选择。
3. 尚未单独配置的任务沿用默认设置。

选择固定模型时会原样执行。Auto 将请求分成轻量、常规、复杂三档，各档都可以指定不同的模型和推理强度。强度上限只影响 Auto。要限制测试用量，可以把三个档位都设为同一个 Light 模型，同时检查单项任务是否另有设置。「填入推荐组合」根据当前可用的模型族和支持的强度提供一组可编辑的建议。它没有测量网络延迟，刷新列表也不会改掉已保存的选择。

设置中的预览只做本地推断。实际任务经本机登录的 ChatGPT 账号提交，使用该账号的 Codex 额度。提交时会重新核对账号、配额、模型与强度。若当前 Codex 不支持已选组合，会报告错误，不会悄悄换模型。答复上显示所用的模型与强度。任务记录里可以看分配原因、服务返回的公开进度摘要、工具调用、来源和写入回执。不会保存模型的私有推理过程。

## 怎样作出决定

- 训练时用两组 TF-IDF 特征和多分类逻辑回归分别学习任务意图和难度。英文按词与词对，中文按单字、双字与三字，另加入句首特征。运行时由 TypeScript 加载量化系数和偏置，文件共 389,149 字节，无需启动 Python。
- 自由提问只对指令首段提取特征，最多 3,500 个字符。任务入口和明确的操作要求优先。选区长度、来源数、批量操作及是否涉及多步分析等信号会影响分档。手动选择不受分类器影响。分类结果本身不授予读写权限。
- 默认完全在本机分档。只有在启用了「不确定时让快速模型复核」、本机信心不足且档位会改变实际选择时，才可能多发一次 Codex 请求。复核只给出用户指令首段的前 1,500 个字符，不附带历史、文件、选区正文或工具。该请求同样消耗额度。超过 4.8 秒或答复无效，会保留本机结果。复核只接受三个档名，不能任意指定模型、执行命令或抬高上限。
- 分档和工作区上下文相互独立。选字、批注、提及助手和从数据库属性发起的任务都能按需检索工作区。以批注发起的通篇修订仍可读取整篇和其他有关页面。

## 数据来源和复现

[公开训练数据 Tamarillo](https://huggingface.co/datasets/Tamarillo/prompt-routing-complexity-2026/tree/b19e6f4491ba9ecb04ff37bf66b74fe11a162332)采用 Apache 2.0 许可。许可副本见 [LICENSE-APACHE.txt](../scripts/auto/LICENSE-APACHE.txt)。本项目从固定版本的 Qwen3 训练分区选取中英文共 2,294 条，加入 247 条自编工作区样例。训练难度时将工作区样例计四次，训练意图只使用工作区样例。分类器从这些数据独立训练，无用户页面、聊天记录或在线学习。脚本会验证训练分区的 SHA-256，并检查开发集和留出集是否存在重复提示。

在仓库根目录运行。以下版本已在本机 Python 3.13.7 下逐字节复现模型。下载只用于重新训练与评估。

```sh
work=$(mktemp -d)
python3 -m venv "$work/venv"
"$work/venv/bin/pip" install numpy==2.5.5 scikit-learn==1.10.0
base=https://huggingface.co/datasets/Tamarillo/prompt-routing-complexity-2026/resolve/b19e6f4491ba9ecb04ff37bf66b74fe11a162332/data
for part in qwen3_train phi4_ood_test
do
  curl -fL "$base/$part.jsonl" -o "$work/$part.jsonl"
done
OPENBLAS_NUM_THREADS=1 "$work/venv/bin/python" scripts/auto/train.py "$work/qwen3_train.jsonl" --output "$work/trained.json"
cmp "$work/trained.json" src/lib/codex-classifier-data.json
node_modules/.bin/tsx scripts/auto/evaluate.ts "$work/phi4_ood_test.jsonl"
```

### 本机评估，2026-12-24

| 样本 | 仅难度分类器 | 加入工作区规则 | 本机分类加规则耗时中位数 |
| --- | ---: | ---: | ---: |
| 自编开发集 | 48/60 | 51/60 | 0.024 毫秒 |
| 自编留出集 | 35/45 | 35/45 | 0.015 毫秒 |
| 公开 Phi4 中文 | 26/28 | 26/28 | 0.055 毫秒 |
| 公开 Phi4 英文 | 319/334 | 302/334 | 0.027 毫秒 |

留出集中，15 条复杂任务里有 6 条被判为常规，未直接判为轻量。规则改善了工作区开发集，在公开英文样例上降低了命中数。上表只反映难度标签吻合程度和热运行时间，无法代表任务成功率或 Codex 的响应速度。评估脚本中混淆矩阵的行是真实档位，列是预测档位，两者均按复杂、常规、轻量排列。

同机也试过 [Tamarillo Small 的量化 ONNX 版本](https://huggingface.co/Tamarillo/prompt-complexity-router-small/tree/4efdff44982d3ea6629796362c6ddd2ab33701a3)。其模型约 256 MiB，分词文件约 33 MiB。相同开发集命中 31/60，推断中位数约 14.6 毫秒。此对照只用于方案选型，应用没有打包这套运行时或权重。
