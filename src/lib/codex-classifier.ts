/** Small TF-IDF classifiers. See scripts/auto/train.py. Load on the server
 * when a chat is sent, and on demand in the client's Auto preview. */
import data from "./codex-classifier-data.json";
import type { CodexTask, RouteLevel } from "./codex-routing";

export type Prediction = {
  task: CodexTask;
  level: RouteLevel;
  intentClear: boolean;
  difficultyClear: boolean;
};

export function promptFeatures(prompt: string) {
  const terms = (
    prompt
      .trim().split(/\n\s*\n/,1)[0].normalize("NFKC")
      .toLowerCase()
      .slice(0, 3500)
      .match(/[a-z]+|[一-鿿]|[0-9]+/g) ?? []
  ).map((t) => (/^[0-9]/.test(t) ? "#" : t));
  const counts = new Map<string, number>();
  const increment = (key: string) =>
    counts.set(key, (counts.get(key) ?? 0) + 1);
  for (let i = 0; i < terms.length; i++) {
    const a = terms[i],
      b = terms[i + 1],
      c = terms[i + 2];
    increment(a);
    if (i < 4) increment("<" + a);
    if (b) increment(a + (a[0] > "z" && b[0] > "z" ? "" : " ") + b);
    if (c && a[0] > "z" && b[0] > "z" && c[0] > "z") increment(a + b + c);
  }
  return counts;
}

type Head = {
  terms: string[];
  idf: number[];
  weights: number[][];
  bias: number[];
};
function classifier(head: Head) {
  const index = new Map(head.terms.map((term, i) => [term, i]));
  return (counts: Map<string, number>) => {
    let norm = 0;
    const scores = Array<number>(head.bias.length + 1).fill(0);
    for (const [term, count] of counts) {
      const i = index.get(term);
      if (i === undefined) continue;
      const value = (1 + Math.log(count)) * head.idf[i];
      norm += value * value;
      for (let j = 0; j < head.bias.length; j++)
        scores[j] += head.weights[j][i] * value;
    }
    if (!norm) return { best: 0, gap: 0 };
    const scale = 128 * Math.sqrt(norm);
    for (let j = 0; j < head.bias.length; j++)
      scores[j] = scores[j] / scale + head.bias[j];
    const best = scores.indexOf(Math.max(...scores));
    const exps = scores.map((v) => Math.exp(v - scores[best]));
    const runner = Math.max(...exps.filter((_, i) => i !== best));
    const gap = (1 - runner) / exps.reduce((s, v) => s + v, 0);
    return { best, gap };
  };
}
const intent = classifier(data.intent);
const difficulty = classifier(data.difficulty);
const classes: RouteLevel[] = ["deep", "standard", "quick"];
export function predictPrompt(prompt: string): Prediction {
  const counts = promptFeatures(prompt);
  const task = intent(counts),
    level = difficulty(counts);
  return {
    task: data.intent.classes[task.best] as CodexTask,
    level: classes[data.difficulty.classes[level.best]],
    intentClear: task.gap >= 0.14,
    difficultyClear: level.gap >= 0.18,
  };
}
