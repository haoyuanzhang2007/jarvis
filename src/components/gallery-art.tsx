import type { GalleryItem } from "@/lib/personal-gallery";

/** The featured covers use local line art, with no external resources. */
export function GalleryArt({ item }: { item: GalleryItem }) {
  const motif =
    item.kind === "agents"
      ? "agents"
      : item.kind === "skills"
        ? "skills"
        : item.key === "semester"
          ? "books"
          : item.key === "lecture"
            ? "notes"
            : "list";
  return (
    <svg
      aria-hidden="true"
      className="gallery-art"
      viewBox="0 0 208 200"
      fill="none"
      stroke="#1e1d1b"
      strokeWidth="3.2"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {motif === "books" ? (
        <>
          {[0, 1, 2].map((n) => (
            <g
              key={n}
              transform={`translate(${n === 1 ? 5 : 18} ${133 - 46 * n}) rotate(${n === 2 ? -6 : 0})`}
            >
              <path
                d="M24 0H183V44H24C1 44 1 0 24 0Z"
                fill={n === 1 ? "white" : "currentColor"}
              />
              <path d="M30 1H183M32 43H183M153 2V43" />
              <path
                d="M32 9H93M32 17H70"
                stroke={n === 1 ? "currentColor" : "white"}
              />
              <path d="M118 3V43M125 3V43" />
            </g>
          ))}
          <g transform="translate(81 24) rotate(13)">
            <path d="M1 0H35V161L18 146L1 161Z" fill="white" />
            <path d="M10 11V133M26 11V133" stroke="currentColor" />
          </g>
        </>
      ) : motif === "notes" ? (
        <g transform="translate(20 26) rotate(-7 93 80)">
          <path
            fill="currentColor"
            d="M4 15Q41 5 84 30Q128 7 169 17V144Q123 131 84 154Q46 131 4 140Z"
          />
          <path
            fill="white"
            d="M10 5Q50 -4 84 20Q126 -3 163 6V133Q122 120 84 145Q48 121 10 130Z"
          />
          <path d="M84 21V143" />
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <path
              key={n}
              d="M23 25Q45 21 71 35M98 36Q123 21 146 25"
              transform={`translate(0 ${n * 15})`}
              stroke={n === 0 || n === 4 ? "currentColor" : "#1e1d1b"}
              strokeWidth={n === 0 ? 4 : 2}
            />
          ))}
          <path
            d="M112 6V67L123 54L134 67V2Q124 2 112 6Z"
            fill="currentColor"
          />
          <g transform="translate(127 141) rotate(-23)">
            <path d="M0 0L97 0V15H0L-20 7Z" fill="white" />
            <path d="M1 1V14H83V1Z" fill="currentColor" />
            <path d="M-11 4V11" />
          </g>
        </g>
      ) : (
        <>
          <circle cx="103" cy="102" r="88" fill="currentColor" stroke="none" />
          <g transform="translate(50 39) rotate(6 55 60)">
            <path d="M0 0H105L119 16V128H0Z" fill="white" />
            <path d="M105 1V17H118" />
            {motif === "agents" ? (
              <>
                <circle fill="#1e1d1b" cx="38" cy="44" r="6" />
                <circle fill="#1e1d1b" cx="76" cy="44" r="6" />
                <path d="M34 67Q56 103 86 68" strokeWidth="6" />
                <path
                  d="M89 112L111 132L151 77"
                  stroke="white"
                  strokeWidth="20"
                />
                <path d="M89 112L111 132L151 77" strokeWidth="7" />
              </>
            ) : motif === "skills" ? (
              <>
                <path
                  d="M22 73Q53 74 62 29Q64 73 102 71Q63 72 62 110Q54 72 22 73Z"
                  fill="currentColor"
                />
                <path d="M30 10V36M18 23H42" />
              </>
            ) : (
              [0, 1, 2].map((n) => (
                <g key={n} transform={`translate(16 ${19 + n * 33})`}>
                  <rect
                    width="17"
                    height="17"
                    rx="3"
                    fill={n === 0 ? "currentColor" : "white"}
                  />
                  <path d="M30 9H82" />
                </g>
              ))
            )}
          </g>
        </>
      )}
    </svg>
  );
}
