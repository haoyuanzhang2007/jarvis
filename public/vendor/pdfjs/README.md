# PDF.js offline CMaps

The binary character maps in this directory are copied unchanged from
[pdfjs-dist 6.5.438](https://www.npmjs.com/package/pdfjs-dist/v/6.5.438), as
used by the pinned unpdf renderer. See [Adobe notices](cmaps/LICENSE) and
[PDF.js license](LICENSE). The distribution archive has the npm integrity
digest sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==.

Keep all 168 .bcmap files together. The reader resolves named base maps
locally, including Adobe-GB1, CNS1, Japan1 and Korea1. On an unpdf update,
compare its embedded PDF.js version and verify both the desktop preview and
the isolated reader on an Identity-H document without a ToUnicode table.
