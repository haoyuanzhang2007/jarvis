import type { SVGProps } from "react";

export function XPostMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="none"
      aria-hidden
      {...props}
    >
      <path
        fillRule="evenodd"
        d="M2 2h6.43l5.1 6.95L19.5 2h2.28l-7.2 8.37L22.99 22h-6.42l-5.54-7.53L4.55 22H2.28l7.7-8.96L2 2Zm3.28 1.7L17.43 20.3h2.27L7.56 3.7H5.28Z"
      />
    </svg>
  );
}
