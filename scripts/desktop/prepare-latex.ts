import { prepareLatex } from "../../src/server/latex-setup";

const controller = new AbortController();
process.on("SIGINT", () => controller.abort());
let last = "";
prepareLatex(
  process.argv.includes("--full") ? "full" : "common",
  (stage, percent) => {
    const text = "LaTeX " + percent + "% " + stage;
    if (text !== last) console.log(text);
    last = text;
  },
  controller.signal,
  process.argv.includes("--repair"),
).catch((error) => {
  // Only the fixed package preparation fixtures run here.
  console.error(
    controller.signal.aborted
      ? "Cancelled"
      : (error?.stderr?.toString().slice(-700) ?? error?.message),
  );
  process.exitCode = 1;
});
