// Run with tsx after training. Only aggregated scores are printed.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { predictPrompt } from "../../src/lib/codex-classifier";
import { classifyTask } from "../../src/lib/codex-routing";

type Sample = { text: string; label: number; language?: string };
function evaluate(name: string, items: Sample[]) {
  const raw = Array.from({ length: 3 }, () => [0, 0, 0]);
  const choices = Array.from({ length: 3 }, () => [0, 0, 0]);
  const labels = ["deep", "standard", "quick"];
  const elapsed: number[] = [];
  let uncertain = 0;
  for (const { text: prompt, label } of items) {
    const start = performance.now();
    const prediction = predictPrompt(prompt);
    const actual = classifyTask({ prompt, prediction });
    elapsed.push(performance.now() - start);
    raw[label][labels.indexOf(prediction.level)]++;
    choices[label][labels.indexOf(actual.level)]++;
    if (!prediction.difficultyClear) uncertain++;
  }
  elapsed.sort((a, b) => a - b);
  const hits = (table: number[][]) =>
    table.reduce((sum, row, i) => sum + row[i], 0);
  console.log(
    name,
    items.length,
    "predicted",
    hits(raw),
    "routed",
    hits(choices),
    "uncertain",
    uncertain,
    "median and p95 ms",
    ...[0.5, 0.95].map((q) =>
      elapsed[Math.floor(elapsed.length * q)].toFixed(3),
    ),
    "matrix",
    JSON.stringify(choices),
  );
}
for (const file of ["eval-office", "holdout-office"]) {
  const examples = readFileSync(join(__dirname, file + ".tsv"), "utf8")
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const [n, text] = line.split("\t");
      return { text, label: Number(n) };
    });
  for (const e of examples) predictPrompt(e.text);
  evaluate(file, examples);
}
if (process.argv[2]) {
  const data: Sample[] = readFileSync(process.argv[2], "utf8")
    .trim()
    .split(/\r?\n/)
    .map((row) => JSON.parse(row));
  for (const language of ["chinese", "english"])
    evaluate(
      language,
      data.filter((item) => item.language === language),
    );
}
