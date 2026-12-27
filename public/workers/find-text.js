// Same-origin desktop worker. It receives a structured clone of a RegExp, never
// executable source. Only offsets cross back to the parent editor.
self.onmessage = ({ data: { texts, pattern, limit } }) => {
  const matches = [];
  pages: for (let index = 0; index < texts.length; index++) {
    for (const match of texts[index].matchAll(pattern)) {
      if (match[0].length)
        matches.push([index, match.index, match.index + match[0].length]);
      if (limit && matches.length >= limit) break pages;
    }
  }
  self.postMessage(matches);
};
