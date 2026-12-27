import * as React from "react";

export type JarvisMotion = "idle" | "thinking" | "tool" | "replying" | "done";

type Props = {
  className?: string;
  /** Reserve space in the bootstrap HTML before the stylesheet is loaded. */
  size?: number;
  motion?: JarvisMotion;
  /** The menu bar needs ink on transparency, the launcher needs a paper tile. */
  variant?: "ink" | "tile" | "tray" | "app";
  small?: boolean;
};

/** The D drawing. The icon build renders this same artwork without JS or CSS.
 * Keep the eyes separate so that a blink pivots around each tilted eye. */
export const JarvisMark = React.memo(function JarvisMark({
  className,
  size,
  motion = "idle",
  variant = "ink",
  small = false,
}: Props) {
  const tile = variant === "tile" || variant === "app";
  const ink = tile ? "#171512" : variant === "tray" ? "#000" : "currentColor";
  const stroke = small || variant === "tray" ? 16 : 0;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={variant === "app" ? "-144 -144 1542 1542" : "0 0 1254 1254"}
      className={className}
      width={size}
      height={size}
      data-jarvis={motion}
      fill={ink}
      aria-hidden="true"
      focusable="false"
    >
      {tile && <rect width="1254" height="1254" rx="280" fill="#fdfaf4" />}
      <g data-part="head" stroke={ink} strokeWidth={stroke} strokeLinejoin="round">
        <path
          d="M293 597 C267 563 278 555 268 551 C211 522 194 381 260 324
             C307 283 319 232 413 158 C530 75 695 57 774 103
             C823 129 841 190 824 210 C809 142 724 149 665 180
             C571 236 481 380 305 366 C371 397 491 357 549 305
             C606 259 675 164 749 164 C817 162 829 228 807 252
             Q804 256 789 257 C681 271 677 383 536 429
             C478 453 402 462 357 451 C349 497 369 558 376 684
             C377 711 333 639 317 616 C310 608 286 624 290 666
             C294 726 343 780 378 760 L381 787 C339 813 262 742 262 663
             C262 628 277 605 293 597 Z"
        />
        <path
          d="M825 263 C826 213 831 205 840 201
             C878 185 934 232 960 280 C998 327 1010 414 960 452
             Q955 483 944 507 C1019 514 1008 692 915 710
             L912 684 C966 681 991 527 937 529
             C927 529 906 630 901 586 C895 462 882 460 870 374
             Q862 308 825 263 Z"
        />
        <path
          d="M378 771 C376 716 383 721 391 748
             C443 926 552 1016 660 1010 C778 1003 878 877 894 731
             C900 678 896 585 913 674 C930 824 805 1035 654 1039
             C534 1043 401 927 378 771 Z"
        />
        <g data-part="brow">
          <path d="M398 542 C415 481 510 457 540 486 Q550 496 532 495 C488 490 435 519 408 547 Q393 559 398 542 Z" />
          <path d="M694 411 C732 401 767 339 813 365 C834 378 848 433 830 408 C786 340 744 442 694 422 Q681 415 694 411 Z" />
        </g>
        <path data-part="eye" d="M489 581 C499 548 541 561 527 594 C515 624 480 608 489 581 Z" />
        <path data-part="eye" d="M765 537 C779 503 815 523 803 552 C791 579 754 566 765 537 Z" />
        <path
          d="M645 506 C649 480 675 480 672 497
             C654 657 660 756 606 798 C567 828 495 815 502 762
             C506 731 548 718 545 734 C506 761 537 797 575 781
             C621 761 616 706 645 506 Z"
        />
        <path
          data-part="smile"
          d="M618 850 Q677 852 727 800 C736 790 746 797 739 808 C719 852 648 885 609 858 Q599 847 618 850 Z"
        />
        <path
          data-part="monocle"
          fillRule="evenodd"
          d="M861 525 C872 519 885 524 885 538 Q886 551 870 555
             C873 655 868 735 895 743 L893 760
             C852 746 862 654 860 555 C848 617 777 655 720 619
             C645 572 685 447 772 443 C819 441 856 477 861 525 Z
             M846 532 C845 486 811 458 772 460 C699 463 668 568 728 605
             C777 634 846 600 846 532 Z"
        />
      </g>
      <path
        data-part="bow"
        fill={tile ? "#f02e10" : variant === "tray" ? "#000" : "var(--jarvis-bow)"}
        d="M598 1078 C558 1049 495 1015 472 1016
           C438 1017 447 1142 459 1166 Q468 1186 487 1178
           C521 1166 562 1140 596 1117 Q597 1137 620 1134
           Q665 1134 667 1116 C710 1148 775 1199 791 1180
           C810 1158 830 1022 806 1020 C781 1010 702 1053 670 1078
           Q669 1061 639 1064 Q604 1063 598 1078 Z"
      />
    </svg>
  );
});
