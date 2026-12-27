// A visual debounces many pointer moves into one editor transaction. Let
// navigation and a local agent read the last value without waiting for that
// debounce. A side peek and the page behind it have different editor owners.
type Commit = () => void;
const queue = new WeakMap<object, Set<Commit>>();

export function stageVisual(owner: object, commit: Commit) {
  const work = queue.get(owner) ?? new Set<Commit>();
  work.add(commit);
  queue.set(owner, work);
}
export function forgetVisual(owner: object, commit: Commit) {
  queue.get(owner)?.delete(commit);
}
export function hasPendingVisual(owner: object) {
  return !!queue.get(owner)?.size;
}
export function flushVisuals(owner: object | null) {
  if (!owner) return;
  const work = queue.get(owner);
  if (!work?.size) return;
  queue.delete(owner);
  for (const commit of work) commit();
}
