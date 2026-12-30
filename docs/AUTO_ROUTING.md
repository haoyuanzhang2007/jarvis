# Choosing a local Codex model by task

[简体中文](AUTO_ROUTING.zh-CN.md) · [Documentation](README.md)

Connect local Codex in **Settings → AI**. Choose a fixed model and reasoning effort or use **Auto**. Jarvis applies the first setting available in this order.

1. The model or Auto selection for this request.
2. The setting for chat, discussions, search analysis, page and file edits, writing, translation, summaries, database autofill, meeting notes or skills.
3. The default for tasks without an override.

A fixed choice runs as selected. Auto distinguishes light, standard and complex tasks. Each tier can use a different model and effort. The effort cap applies only to Auto. To limit test usage, set all three tiers to the same model at Light effort and check individual overrides. The recommended combination uses available model families and supported efforts. You can edit it. Recommendations do not measure network latency, and refreshing the list preserves saved choices.

The settings preview runs locally. Actual requests use the Codex quota of the ChatGPT account signed in on this Mac. Jarvis rechecks the account, quota, model and effort at submission. Unsupported combinations produce an error without switching models. Replies show the model and effort. The work log records the routing reason, public progress summaries, tool calls, sources and write receipts. Private model reasoning is never stored.

## How routing works

- Separate multiclass logistic regression models learn intent and difficulty using two sets of TF-IDF features. English uses words and word pairs, Chinese uses one to three characters, and both include prefix features. TypeScript loads 389,149 bytes of quantized weights and biases without starting Python.
- For free-form requests, only the first instruction paragraph contributes text features, up to 3,500 characters. The task entry point and explicit operations take precedence. Selection length, source count, batch operations and multistep analysis can affect the tier. The classifier cannot change manual choices or grant access.
- Classification runs locally by default. An extra Codex review is possible only when fast-model review is enabled, confidence is low and the tier would affect the choice. Review uses up to 1,500 characters from the first instruction paragraph, without history, files, selected text or tools. It consumes quota. Invalid replies or a timeout after 4.8 seconds leave the local result in place. The reviewer can return only a tier. It cannot name a model, run commands or raise the cap.
- Routing is separate from context retrieval. Selections, comments, assistant mentions and tasks started from database properties can use relevant workspace context. A document-wide revision requested from a comment can read the full page and other relevant pages.

## Training data and reproduction

The [Tamarillo dataset](https://huggingface.co/datasets/Tamarillo/prompt-routing-complexity-2026/tree/b19e6f4491ba9ecb04ff37bf66b74fe11a162332) uses Apache 2.0. See the [license copy](../scripts/auto/LICENSE-APACHE.txt). Training used 2,294 Chinese and English examples from a pinned Qwen3 training split and 247 original workspace examples. Workspace samples counted four times for difficulty and were the sole source for intent. The classifiers train independently of user pages, conversations and online learning. The scripts verify the training split’s SHA-256 and check the development and holdout sets for duplicate prompts.

Run from the repository root. These versions reproduced the model byte for byte on Python 3.13.7. Downloads are needed only for retraining and evaluation.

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

### Local evaluation, December 24, 2026

| Sample | Difficulty only | With workspace rules | Median local time including rules |
| --- | ---: | ---: | ---: |
| Workspace development | 48/60 | 51/60 | 0.024 ms |
| Workspace holdout | 35/45 | 35/45 | 0.015 ms |
| Public Phi4 Chinese | 26/28 | 26/28 | 0.055 ms |
| Public Phi4 English | 319/334 | 302/334 | 0.027 ms |

Of 15 complex holdout tasks, six were classified as standard and none as light. Rules improved the workspace development score and reduced accuracy on public English examples. The table measures agreement with difficulty labels and warm inference time. Task success rates and Codex response times were outside the evaluation. In the confusion matrix, rows are actual tiers and columns are predictions, both ordered complex, standard, light.

On the same Mac, the [quantized Tamarillo Small ONNX model](https://huggingface.co/Tamarillo/prompt-complexity-router-small/tree/4efdff44982d3ea6629796362c6ddd2ab33701a3) used about 256 MiB of weights and 33 MiB of tokenizer files. It scored 31/60 on the same development set with a median of about 14.6 ms. Jarvis ships neither the comparison runtime nor its weights.
