"""Train the local intent and difficulty heads, independent of any Codex model.

Offline trainer only. See docs/AUTO_ROUTING.md for the pinned public dataset
and reproduction commands. No runtime Python, telemetry or workspace input.
"""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import re
import unicodedata

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression

HERE = Path(__file__).resolve().parent
OUT = HERE.parent.parent / "src/lib/codex-classifier-data.json"
EXPECTED = "540ee725cdd45ae0b3acacdb95f69c88bf3e918c314cbb60a875836e111fc160"


def features(text):
    # Paired with src/lib/codex-classifier.ts. Spaces distinguish English
    # bigrams, while Chinese character pairs/triples form unsegmented words.
    terms = re.findall("[a-z]+|[一-鿿]|[0-9]+", unicodedata.normalize("NFKC", text).lower()[:3500])
    terms = ["#" if t[0].isdigit() else t for t in terms]
    pairs = [s + ("" if s[0] > "z" and t[0] > "z" else " ") + t for s, t in zip(terms, terms[1:])]
    triples = ["".join(terms[i:i+3]) for i in range(len(terms)-2)
               if all(t[0] > "z" for t in terms[i:i+3])]
    return terms + pairs + triples + ["<" + s for s in terms[:4]]


def head(texts, labels, limit, min_count):
    vector = TfidfVectorizer(analyzer=features, sublinear_tf=True, min_df=min_count, max_features=limit)
    x = vector.fit_transform(texts)
    estimator = LogisticRegression(max_iter=350, class_weight="balanced", alpha=1/9, random_state=3).fit(x, labels)
    # Quantize coefficient rows. The last class is the implicit baseline.
    coefficients = estimator.coef_[:-1] - estimator.coef_[-1]
    bias = estimator.intercept_[:-1] - estimator.intercept_[-1]
    return {
        "classes": estimator.classes_.tolist(),
        "bias": bias.round(6).tolist(),
        "terms": vector.get_feature_names_out().tolist(),
        "idf": np.rint(vector.idf_ * 100).astype(int).tolist(),
        "weights": np.rint(coefficients * 128).astype(int).tolist()
    }


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("public_training_split", type=Path)
    args.add_argument("--limit", type=int, default=14000)
    args.add_argument("--output", type=Path, default=OUT)
    opts = args.parse_args()
    raw = opts.public_training_split.read_bytes()
    if hashlib.sha256(raw).hexdigest() != EXPECTED:
        raise ValueError("Expected the pinned Qwen3 training split. No other data is used.")
    rows = [x for x in map(json.loads, raw.splitlines()) if x["language"] in ("english","chinese")]
    with (HERE/"workspace-training.tsv").open(encoding="utf-8") as f:
        examples = list(csv.reader(f, delimiter="\t"))
    prompts = [p for _, _, p in examples]
    # No held-out or development examples, including case/spacing variants.
    def key(text):
        return " ".join(unicodedata.normalize("NFKC", text).casefold().split())

    seen = {key(p) for p in prompts} | {key(x["text"]) for x in rows}
    for name in ("eval-office.tsv", "holdout-office.tsv"):
        with (HERE / name).open(encoding="utf-8") as f:
            for number, (_, prompt) in enumerate(csv.reader(f, delimiter="\t"), start=1):
                normalized = key(prompt)
                if not normalized or normalized in seen:
                    raise ValueError(f"Empty or overlapping prompt in {name} at line {number}")
                seen.add(normalized)
    data = {
        "version": 1,
        "difficulty": head([x["text"] for x in rows] + prompts * 4,
                           [x["label"] for x in rows] + [int(n) for n, _, _ in examples] * 4, opts.limit, 2),
        "intent": head(prompts, [task for _, task, _ in examples], 2100, 1)
    }
    opts.output.write_text(json.dumps(data, ensure_ascii=False, separators=(",",":"))+"\n", encoding="utf-8")
    print(len(rows), "public examples,", len(examples), "workspace examples,", opts.output.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
