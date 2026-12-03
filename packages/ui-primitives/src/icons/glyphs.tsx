import type { SVGProps } from "react";

import { ICON_MEDIUM_STROKE, ICON_REGULAR_STROKE, type IconProps } from "./props.ts";

interface WeightedIconProps extends IconProps {
  strokeWidth: number;
}

const Glyph = ({
  size = 16,
  className,
  strokeWidth,
  children,
  ...rest
}: WeightedIconProps & SVGProps<SVGSVGElement>) => (
  <svg
    width={size}
    height={size}
    className={className}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    aria-hidden="true"
    strokeWidth={strokeWidth}
    {...rest}
  >
    {children}
  </svg>
);

const IconLoadingArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M12.596 12.596C11.687 13.5049 10.5288 14.1239 9.26798 14.3747C8.00716 14.6255 6.70028 14.4968 5.51261 14.0048C4.32494 13.5129 3.30981 12.6798 2.59557 11.611C1.88134 10.5421 1.50008 9.2855 1.5 7.99998C1.50008 6.71446 1.88134 5.45783 2.59557 4.38898C3.30981 3.32013 4.32494 2.48707 5.51261 1.99513C6.70028 1.50319 8.00716 1.37447 9.26798 1.62524C10.5288 1.87602 11.687 2.49502 12.596 3.40398"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconLoadingRegular = (props: IconProps) => (
  <IconLoadingArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconLoadingMedium = (props: IconProps) => (
  <IconLoadingArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconCheckArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M2.25 8.5L5.49732 11.7473C5.90519 12.1552 6.57263 12.1344 6.95426 11.7018L13.75 4"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconCheckRegular = (props: IconProps) => (
  <IconCheckArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconChevronDownArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M4 6L7.29289 9.29289C7.68342 9.68342 8.31658 9.68342 8.70711 9.29289L12 6"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconChevronDownMedium = (props: IconProps) => (
  <IconChevronDownArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

export const IconChevronDownRegular = (props: IconProps) => (
  <IconChevronDownArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconChevronUpArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M12 10L8.70711 6.70711C8.31658 6.31658 7.68342 6.31658 7.29289 6.70711L4 10"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconChevronUpMedium = (props: IconProps) => (
  <IconChevronUpArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

export const IconChevronUpRegular = (props: IconProps) => (
  <IconChevronUpArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconSortArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 10.667 L11.333 13.333 L8.667 10.667" stroke="currentColor" />
    <path d="M11.333 13.333 L11.333 2.667" stroke="currentColor" />
    <path d="M2 5.333 L4.667 2.667 L7.333 5.333" stroke="currentColor" />
    <path d="M4.667 2.667 L4.667 13.333" stroke="currentColor" />
  </Glyph>
);

export const IconSortRegular = (props: IconProps) => (
  <IconSortArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconPanelLeftArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M13.5 1.5H2.5C1.94772 1.5 1.5 1.94772 1.5 2.5V13.5C1.5 14.0523 1.94772 14.5 2.5 14.5H13.5C14.0523 14.5 14.5 14.0523 14.5 13.5V2.5C14.5 1.94772 14.0523 1.5 13.5 1.5Z"
      stroke="currentColor"
    />
    <path d="M5.5 1.5V14.5" stroke="currentColor" />
  </Glyph>
);

export const IconPanelLeftRegular = (props: IconProps) => (
  <IconPanelLeftArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconPanelLeftMedium = (props: IconProps) => (
  <IconPanelLeftArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconSendArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M6.97211 1.94476C7.55785 1.35914 8.50767 1.35919 9.09343 1.94476L13.921 6.77228L13.2138 7.47939L8.38632 2.65187C8.19108 2.45682 7.87443 2.45677 7.67922 2.65187L2.74397 7.58711L2.03687 6.88L6.97211 1.94476Z"
      fill="currentColor"
    />
    <path d="M7.97571 14.5732L8.02421 2.34139" stroke="currentColor" />
  </Glyph>
);

export const IconSendRegular = (props: IconProps) => (
  <IconSendArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconSendMedium = (props: IconProps) => (
  <IconSendArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconStopArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M12.5 2.5H3.5C2.94772 2.5 2.5 2.94772 2.5 3.5V12.5C2.5 13.0523 2.94772 13.5 3.5 13.5H12.5C13.0523 13.5 13.5 13.0523 13.5 12.5V3.5C13.5 2.94772 13.0523 2.5 12.5 2.5Z"
      fill="currentColor"
    />
  </Glyph>
);

export const IconStopMedium = (props: IconProps) => (
  <IconStopArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconThinkArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M10.2854 5.71481C12.9673 8.39663 14.1182 11.5938 12.8562 12.8559C11.5942 14.1179 8.39706 12.9669 5.71518 10.2851C3.03333 7.60323 1.88236 4.40608 3.14441 3.14403C4.40644 1.882 7.6036 3.03297 10.2854 5.71481Z"
      stroke="currentColor"
    />
    <path
      d="M10.2854 10.2851C7.6036 12.9669 4.40644 14.1179 3.14441 12.8559C1.88236 11.5938 3.03333 8.39663 5.71518 5.71481C8.39706 3.03297 11.5942 1.882 12.8562 3.14403C14.1182 4.40608 12.9673 7.60323 10.2854 10.2851Z"
      stroke="currentColor"
    />
    <path
      d="M8.86291 8.0002C8.86291 8.47549 8.47762 8.86087 8.00224 8.86087C7.52694 8.86087 7.1416 8.47549 7.1416 8.0002C7.1416 7.52485 7.52694 7.13953 8.00224 7.13953C8.47762 7.13953 8.86291 7.52485 8.86291 8.0002Z"
      fill="currentColor"
    />
  </Glyph>
);

export const IconThinkRegular = (props: IconProps) => (
  <IconThinkArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconChevronRightArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M6 12L9.29289 8.70711C9.68342 8.31658 9.68342 7.68342 9.29289 7.29289L6 4"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconChevronRightMedium = (props: IconProps) => (
  <IconChevronRightArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconChevronsUpDownArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path d="m5.1 6 2.9-2.9L10.9 6" />
    <path d="m5.1 10 2.9 2.9 2.9-2.9" />
  </Glyph>
);

export const IconChevronsUpDownMedium = (props: IconProps) => (
  <IconChevronsUpDownArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconPlusArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path d="M8 2V14" stroke="currentColor" />
    <path d="M2 8H14" stroke="currentColor" />
  </Glyph>
);

export const IconPlusMedium = (props: IconProps) => (
  <IconPlusArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconSettingsArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M8 9.75012C8.9665 9.75012 9.75 8.96662 9.75 8.00012C9.75 7.03362 8.9665 6.25012 8 6.25012C7.0335 6.25012 6.25 7.03362 6.25 8.00012C6.25 8.96662 7.0335 9.75012 8 9.75012Z"
      stroke="currentColor"
    />
    <path
      d="M13.0107 7.79377C12.9505 7.89401 12.9205 7.94413 12.9205 7.99951C12.9205 8.0549 12.9505 8.10502 13.0106 8.20528L13.9849 9.83006C14.045 9.93029 14.0751 9.9804 14.0751 10.0358C14.0751 10.0911 14.045 10.1413 13.9849 10.2415L13.0037 11.8777C12.9468 11.9726 12.9184 12.0201 12.8725 12.0461C12.8267 12.072 12.7713 12.072 12.6607 12.072H10.6704C10.5598 12.072 10.5045 12.072 10.4586 12.098C10.4128 12.1239 10.3843 12.1714 10.3274 12.2662L9.33825 13.9142C9.28133 14.009 9.25287 14.0564 9.20703 14.0823C9.16118 14.1083 9.10588 14.1083 8.99529 14.1083H7.00486C6.89426 14.1083 6.83896 14.1083 6.79312 14.0823C6.74727 14.0564 6.71881 14.009 6.6619 13.9142L5.67273 12.2662C5.61581 12.1714 5.58735 12.1239 5.54151 12.098C5.49566 12.072 5.44036 12.072 5.32977 12.072H3.33945C3.2288 12.072 3.17347 12.072 3.12761 12.0461C3.08176 12.0201 3.0533 11.9726 2.9964 11.8777L2.0152 10.2415C1.9551 10.1413 1.92505 10.0911 1.92505 10.0358C1.92505 9.9804 1.9551 9.93029 2.0152 9.83006L2.98951 8.20528C3.04963 8.10502 3.07969 8.0549 3.07969 7.99951C3.07968 7.94413 3.04961 7.89401 2.98946 7.79377L2.01529 6.17011C1.95514 6.06987 1.92507 6.01975 1.92507 5.96437C1.92506 5.90899 1.95512 5.85886 2.01524 5.7586L2.9964 4.1224C3.0533 4.0275 3.08176 3.98005 3.12761 3.95408C3.17347 3.92811 3.2288 3.92811 3.33945 3.92811H5.32977C5.44036 3.92811 5.49566 3.92811 5.54151 3.90216C5.58735 3.87621 5.61581 3.82879 5.67273 3.73397L6.6619 2.08599C6.71881 1.99116 6.74727 1.94375 6.79312 1.9178C6.83896 1.89185 6.89426 1.89185 7.00486 1.89185H8.99529C9.10588 1.89185 9.16118 1.89185 9.20703 1.9178C9.25287 1.94375 9.28133 1.99116 9.33825 2.08599L10.3274 3.73397C10.3843 3.82879 10.4128 3.87621 10.4586 3.90216C10.5045 3.92811 10.5598 3.92811 10.6704 3.92811H12.6607C12.7713 3.92811 12.8267 3.92811 12.8725 3.95408C12.9184 3.98005 12.9468 4.0275 13.0037 4.1224L13.9849 5.7586C14.045 5.85886 14.0751 5.90899 14.0751 5.96437C14.0751 6.01975 14.045 6.06987 13.9849 6.17011L13.0107 7.79377Z"
      stroke="currentColor"
      strokeMiterlimit="10"
    />
  </Glyph>
);

export const IconSettingsRegular = (props: IconProps) => (
  <IconSettingsArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconDarkArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M14.1127 8.70663C14.2576 8.60602 14.4627 8.71355 14.4386 8.88834C14.2901 9.96567 13.8731 10.9912 13.2229 11.8692C12.479 12.8735 11.4613 13.6421 10.2917 14.0829C9.1222 14.5236 7.85038 14.6179 6.62865 14.3543C5.40692 14.0907 4.28709 13.4805 3.40332 12.5967C2.51955 11.7129 1.90931 10.5931 1.64572 9.37135C1.38212 8.14962 1.47635 6.87779 1.91711 5.70825C2.35787 4.5387 3.12647 3.52103 4.13083 2.77714C5.00878 2.12689 6.03433 1.70994 7.11166 1.5614C7.28645 1.5373 7.39397 1.74238 7.29337 1.88734C6.68703 2.76099 6.37885 3.81241 6.42313 4.88345C6.47392 6.11194 6.98471 7.27645 7.85413 8.14587C8.72355 9.01529 9.88805 9.52608 11.1166 9.57687C12.1876 9.62114 13.239 9.31296 14.1127 8.70663Z"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconDarkMedium = (props: IconProps) => (
  <IconDarkArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconLightArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M8.00007 11.8117C10.1052 11.8117 11.8117 10.1052 11.8117 8.00007C11.8117 5.89499 10.1052 4.18848 8.00007 4.18848C5.89499 4.18848 4.18848 5.89499 4.18848 8.00007C4.18848 10.1052 5.89499 11.8117 8.00007 11.8117Z"
      stroke="currentColor"
    />
    <path d="M13.3899 8H15.1499" stroke="currentColor" />
    <path d="M11.8115 11.8115L13.0556 13.0556" stroke="currentColor" />
    <path d="M8 13.3901V15.1501" stroke="currentColor" />
    <path d="M4.18868 11.8115L2.94458 13.0556" stroke="currentColor" />
    <path d="M2.6101 8H0.850098" stroke="currentColor" />
    <path d="M4.18868 4.18856L2.94458 2.94446" stroke="currentColor" />
    <path d="M8 2.6101V0.850098" stroke="currentColor" />
    <path d="M11.8115 4.18856L13.0556 2.94446" stroke="currentColor" />
  </Glyph>
);

export const IconLightMedium = (props: IconProps) => (
  <IconLightArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconMonitorArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <rect width={13.333} height={9.333} x={1.333} y={2} rx={1.333} stroke="currentColor" />
    <line x1={5.333} x2={10.667} y1={14} y2={14} stroke="currentColor" />
    <line x1={8} x2={8} y1={11.333} y2={14} stroke="currentColor" />
  </Glyph>
);

export const IconMonitorMedium = (props: IconProps) => (
  <IconMonitorArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconDeliverDocArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path d="M6.15479 4.91687H9.84543" stroke="currentColor" />
    <path
      d="M11.8798 9.55347V2.71525C11.8798 2.37416 11.564 2.09766 11.1744 2.09766H4.82577C4.43618 2.09766 4.12036 2.37416 4.12036 2.71525V9.55347"
      stroke="currentColor"
    />
    <path
      d="M2.28735 13.8022V8.84792C2.28735 8.77514 2.36262 8.72673 2.42884 8.75693L13.2936 13.7112C13.3914 13.7558 13.3596 13.9022 13.2521 13.9022H2.38735C2.33213 13.9022 2.28735 13.8575 2.28735 13.8022Z"
      stroke="currentColor"
    />
    <path
      d="M7.46929 10.979L13.5783 8.7416C13.6435 8.7177 13.7126 8.76601 13.7126 8.83551L13.7125 13.8022C13.7125 13.8574 13.6678 13.9022 13.6125 13.9022H7.99999"
      stroke="currentColor"
    />
    <path d="M6.15479 7.2395H9.05644" stroke="currentColor" />
  </Glyph>
);

export const IconDeliverDocRegular = (props: IconProps) => (
  <IconDeliverDocArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconEditArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M8.85596 2.69971H4.19971C3.37141 2.69971 2.69992 3.37146 2.69971 4.19971V11.8003C2.69992 12.6285 3.37141 13.3003 4.19971 13.3003H11.8003C12.6283 13.2999 13.3001 12.6283 13.3003 11.8003V7.89893H14.3003V11.8003C14.3001 13.1806 13.1806 14.2999 11.8003 14.3003H4.19971C2.81913 14.3003 1.69992 13.1808 1.69971 11.8003V4.19971C1.69992 2.81918 2.81913 1.69971 4.19971 1.69971H8.85596V2.69971Z"
      fill="currentColor"
    />
    <path d="M7.7849 8.23878L13.888 2.13574" stroke="currentColor" />
  </Glyph>
);

export const IconEditRegular = (props: IconProps) => (
  <IconEditArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconTerminalArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path d="M4.667 7.333 L6 6 L4.667 4.667" stroke="currentColor" />
    <path d="M7.333 8.667 L10 8.667" stroke="currentColor" />
    <rect width={12} height={12} x={2} y={2} rx={1.333} ry={1.333} stroke="currentColor" />
  </Glyph>
);

export const IconTerminalRegular = (props: IconProps) => (
  <IconTerminalArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconWrenchArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path
      d="M9.8 4.2 a0.667 0.667 0 0 0 0 0.933 l1.067 1.067 a0.667 0.667 0 0 0 0.933 0 l2.071 -2.07 c0.213 -0.215 0.575 -0.147 0.655 0.145 a4 4 0 0 1 -5.506 4.705 l-5.273 5.273 a0.667 0.667 0 0 1 -1.999 -2 l5.273 -5.273 a4 4 0 0 1 4.705 -5.506 c0.292 0.08 0.36 0.441 0.146 0.656 z"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconWrenchRegular = (props: IconProps) => (
  <IconWrenchArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconFolderCloseArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M1.50439 3.11059C1.50439 2.55831 1.95211 2.1106 2.50439 2.1106H5.43389C5.67773 2.1106 5.91318 2.19969 6.09593 2.36113L7.71649 3.79265C7.89924 3.95409 8.1347 4.04319 8.3785 4.04319H13.4958C14.0481 4.04319 14.4958 4.4909 14.4958 5.04319V12.8894C14.4958 13.4417 14.0481 13.8894 13.4958 13.8894H2.50439C1.95211 13.8894 1.50439 13.4417 1.50439 12.8894V4.04319V3.11059Z"
      stroke="currentColor"
    />
    <path d="M3.63501 7.66614H12.3647" stroke="currentColor" />
  </Glyph>
);

export const IconFolderCloseRegular = (props: IconProps) => (
  <IconFolderCloseArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconFolderOpenArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M12.3994 13.5986H2.04956C1.49728 13.5986 1.04956 13.1509 1.04956 12.5986V3.40137C1.04956 2.84908 1.49728 2.40137 2.04956 2.40137H4.76632C5.01016 2.40137 5.24561 2.49046 5.42836 2.6519L6.94088 3.98799C7.12364 4.14943 7.35908 4.23852 7.60293 4.23852H12.3994C12.9517 4.23852 13.3994 4.68624 13.3994 5.23852V7.16991"
      stroke="currentColor"
    />
    <path
      d="M2.55911 7.93683C2.67584 7.49906 3.07229 7.19446 3.52536 7.19446H13.6491C14.3061 7.19446 14.7846 7.81725 14.6153 8.45209L13.4411 12.856C13.3244 13.2938 12.9279 13.5984 12.4748 13.5984H2.35113C1.69411 13.5984 1.21562 12.9756 1.38489 12.3407L2.55911 7.93683Z"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconFolderOpenRegular = (props: IconProps) => (
  <IconFolderOpenArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconLayersArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path
      d="M8.553 1.453 a1.333 1.333 0 0 0 -1.107 0 L1.733 4.053 a0.667 0.667 0 0 0 0 1.22 l5.72 2.607 a1.333 1.333 0 0 0 1.107 0 l5.72 -2.6 a0.667 0.667 0 0 0 0 -1.22 z"
      stroke="currentColor"
    />
    <path
      d="M1.333 8 a0.667 0.667 0 0 0 0.387 0.607 l5.733 2.607 a1.333 1.333 0 0 0 1.1 0 l5.72 -2.6 A0.667 0.667 0 0 0 14.667 8"
      stroke="currentColor"
    />
    <path
      d="M1.333 11.333 a0.667 0.667 0 0 0 0.387 0.607 l5.733 2.607 a1.333 1.333 0 0 0 1.1 0 l5.72 -2.6 A0.667 0.667 0 0 0 14.667 11.333"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconLayersRegular = (props: IconProps) => (
  <IconLayersArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconTrashArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path d="M1.28149 3.88831H14.7187" stroke="currentColor" />
    <path
      d="M5.41602 3.88833V2.47962C5.41602 2.29282 5.52492 2.11366 5.71876 1.98157C5.9126 1.84948 6.17551 1.77527 6.44964 1.77527H9.55053C9.82466 1.77527 10.0876 1.84948 10.2814 1.98157C10.4753 2.11366 10.5842 2.29282 10.5842 2.47962V3.88833"
      stroke="currentColor"
    />
    <path
      d="M2.57349 3.88831L3.19366 13.2943C3.21937 13.5502 3.33952 13.7872 3.53065 13.9593C3.72178 14.1313 3.97016 14.2259 4.22729 14.2246H11.7728C12.0299 14.2259 12.2783 14.1313 12.4694 13.9593C12.6605 13.7872 12.7807 13.5502 12.8064 13.2943L13.4266 3.88831"
      stroke="currentColor"
    />
    <path d="M6.44946 6.98926V11.1238" stroke="currentColor" />
    <path d="M9.55054 6.98926V11.1238" stroke="currentColor" />
  </Glyph>
);

export const IconTrashMedium = (props: IconProps) => (
  <IconTrashArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconCloseArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path d="M2.5 2.5L13.5 13.5" stroke="currentColor" />
    <path d="M13.5 2.5L2.5 13.5" stroke="currentColor" />
  </Glyph>
);

export const IconCloseRegular = (props: IconProps) => (
  <IconCloseArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconCloseMedium = (props: IconProps) => (
  <IconCloseArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconChecklistArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M3.75 6.25C4.7165 6.25 5.5 5.4665 5.5 4.5C5.5 3.5335 4.7165 2.75 3.75 2.75C2.7835 2.75 2 3.5335 2 4.5C2 5.4665 2.7835 6.25 3.75 6.25Z"
      stroke="currentColor"
    />
    <path d="M7.5 4.5H13.5" stroke="currentColor" />
    <path
      d="M3.75 13.25C4.7165 13.25 5.5 12.4665 5.5 11.5C5.5 10.5335 4.7165 9.75 3.75 9.75C2.7835 9.75 2 10.5335 2 11.5C2 12.4665 2.7835 13.25 3.75 13.25Z"
      stroke="currentColor"
    />
    <path d="M7.5 11.5H13.5" stroke="currentColor" />
  </Glyph>
);

export const IconChecklistRegular = (props: IconProps) => (
  <IconChecklistArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconWarningTriangleArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path
      d="M6.87 2.6a1.33 1.33 0 0 1 2.26 0l5.34 9.33A1.33 1.33 0 0 1 13.33 14H2.67a1.33 1.33 0 0 1-1.14-2.07Z"
      stroke="currentColor"
    />
    <path d="M8 6v3m0 2.33h.01" stroke="currentColor" />
  </Glyph>
);

export const IconWarningTriangleRegular = (props: IconProps) => (
  <IconWarningTriangleArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconWarningTriangleMedium = (props: IconProps) => (
  <IconWarningTriangleArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconShieldCheckArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path
      d="M13.333 8.667 C13.333 12 11 13.667 8.227 14.633 A0.667 0.667 0 0 1 7.78 14.627 C5 13.667 2.667 12 2.667 8.667 L2.667 4 A0.667 0.667 0 0 1 3.333 3.333 C4.667 3.333 6.333 2.533 7.493 1.52 A0.78 0.78 0 0 1 8.507 1.52 C9.673 2.54 11.333 3.333 12.667 3.333 A0.667 0.667 0 0 1 13.333 4 Z"
      stroke="currentColor"
    />
    <path d="M6 8 L7.333 9.333 L10 6.667" stroke="currentColor" />
  </Glyph>
);

export const IconShieldCheckRegular = (props: IconProps) => (
  <IconShieldCheckArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconMailArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path
      d="M14.667 4.667 L8.673 8.485 A1.333 1.333 0 0 1 7.333 8.485 L1.333 4.667"
      stroke="currentColor"
    />
    <rect width={13.333} height={10.667} x={1.333} y={2.667} rx={1.333} stroke="currentColor" />
  </Glyph>
);

export const IconMailRegular = (props: IconProps) => (
  <IconMailArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconKeyArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path
      d="M1.724 11.609 A1.333 1.333 0 0 0 1.333 12.552 V14 a0.667 0.667 0 0 0 0.667 0.667 h2 a0.667 0.667 0 0 0 0.667 -0.667 v-0.667 a0.667 0.667 0 0 1 0.667 -0.667 h0.667 a0.667 0.667 0 0 0 0.667 -0.667 v-0.667 a0.667 0.667 0 0 1 0.667 -0.667 h0.115 a1.333 1.333 0 0 0 0.943 -0.391 l0.543 -0.543 a4.333 4.333 0 1 0 -2.667 -2.667 z"
      stroke="currentColor"
    />
    <circle cx={11} cy={5} r={0.333} fill="currentColor" stroke="currentColor" />
  </Glyph>
);

export const IconKeyRegular = (props: IconProps) => (
  <IconKeyArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconEllipsisArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M3 9C3.55228 9 4 8.55228 4 8C4 7.44772 3.55228 7 3 7C2.44772 7 2 7.44772 2 8C2 8.55228 2.44772 9 3 9Z"
      fill="currentColor"
    />
    <path
      d="M8 9C8.55228 9 9 8.55228 9 8C9 7.44772 8.55228 7 8 7C7.44772 7 7 7.44772 7 8C7 8.55228 7.44772 9 8 9Z"
      fill="currentColor"
    />
    <path
      d="M13 9C13.5523 9 14 8.55228 14 8C14 7.44772 13.5523 7 13 7C12.4477 7 12 7.44772 12 8C12 8.55228 12.4477 9 13 9Z"
      fill="currentColor"
    />
  </Glyph>
);

export const IconEllipsisMedium = (props: IconProps) => (
  <IconEllipsisArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconCopyArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <rect x="1.52075" y="4.07373" width="10.3932" height="10.3932" rx="2" stroke="currentColor" />
    <path
      d="M11.9792 1.53296C13.36 1.53296 14.4792 2.65225 14.4792 4.03296V9.42847C14.4792 10.3756 13.9521 11.1987 13.1755 11.6228V10.3298C13.3652 10.0787 13.4792 9.7674 13.4792 9.42847V4.03296C13.4792 3.20453 12.8077 2.53296 11.9792 2.53296H6.58374C6.27966 2.53301 5.99684 2.6235 5.7605 2.77905H4.42358C4.85652 2.03463 5.66056 1.53304 6.58374 1.53296H11.9792Z"
      fill="currentColor"
    />
  </Glyph>
);

export const IconCopyRegular = (props: IconProps) => (
  <IconCopyArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconCopyMedium = (props: IconProps) => (
  <IconCopyArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconClockArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M8 14C11.3137 14 14 11.3137 14 8C14 4.68629 11.3137 2 8 2C4.68629 2 2 4.68629 2 8C2 11.3137 4.68629 14 8 14Z"
      stroke="currentColor"
    />
    <path d="M8 4.31V8.46L11 10.08" stroke="currentColor" />
  </Glyph>
);

export const IconClockRegular = (props: IconProps) => (
  <IconClockArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconBranchArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M1.01503 8.0001L5.6964 8.0001C6.41913 8.0001 6.78049 8.0001 7.12115 7.91951C7.4232 7.84804 7.71233 7.73014 7.97821 7.57C8.27809 7.38939 8.5364 7.13669 9.05303 6.63129L11.3281 4.40564"
      stroke="currentColor"
    />
    <path
      d="M1.01221 7.9999L5.6964 7.9999C6.41913 7.9999 6.78049 7.9999 7.12115 8.08049C7.4232 8.15196 7.71233 8.26986 7.97821 8.43C8.27809 8.61061 8.5364 8.86331 9.05303 9.36871L11.3281 11.5944"
      stroke="currentColor"
    />
    <circle cx="12.4502" cy="3.3079" r="1.56962" stroke="currentColor" />
    <circle cx="12.4502" cy="12.6921" r="1.56962" stroke="currentColor" />
  </Glyph>
);

export const IconBranchRegular = (props: IconProps) => (
  <IconBranchArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconGitGraphArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <circle cx="4.5" cy="3.5" r="1.8" stroke="currentColor" />
    <circle cx="4.5" cy="12.5" r="1.8" stroke="currentColor" />
    <circle cx="12" cy="5.5" r="1.8" stroke="currentColor" />
    <path d="M4.5 5.3v5.4" stroke="currentColor" />
    <path d="M12 7.3c0 3-3.5 4.8-7.5 3.4" stroke="currentColor" />
  </Glyph>
);

export const IconGitGraphMedium = (props: IconProps) => (
  <IconGitGraphArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconCompactArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      opacity="0.35"
      d="M8 14.5C11.5899 14.5 14.5 11.5899 14.5 8C14.5 4.41015 11.5899 1.5 8 1.5C4.41015 1.5 1.5 4.41015 1.5 8C1.5 11.5899 4.41015 14.5 8 14.5Z"
      stroke="currentColor"
    />
    <path
      d="M8 1.5C8.85359 1.5 9.69883 1.66813 10.4874 1.99478C11.2761 2.32144 11.9926 2.80022 12.5962 3.40381C13.1998 4.00739 13.6786 4.72394 14.0052 5.51256C14.3319 6.30117 14.5 7.14641 14.5 8"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconCompactRegular = (props: IconProps) => (
  <IconCompactArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconCloseCircleArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M15 8A7 7 0 1 1 1 8A7 7 0 1 1 15 8ZM6.409 10.652L5.348 9.591L6.939 8L5.348 6.409L6.409 5.348L8 6.939L9.591 5.348L10.652 6.409L9.061 8L10.652 9.591L9.591 10.652L8 9.061Z"
      fill="currentColor"
    />
  </Glyph>
);

export const IconCloseCircleMedium = (props: IconProps) => (
  <IconCloseCircleArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconCheckCircleArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M12.5303 6.53027L8.80273 10.2578C8.54967 10.5109 8.31796 10.7439 8.10645 10.9141C7.88375 11.0932 7.616 11.2602 7.27344 11.3145C7.09229 11.3431 6.90771 11.3431 6.72656 11.3145C6.384 11.2602 6.11625 11.0932 5.89355 10.9141C5.68204 10.7439 5.45033 10.5109 5.19727 10.2578L3.46973 8.53027L4.53027 7.46973L6.25781 9.19727C6.53457 9.47402 6.70036 9.63859 6.83398 9.74609C6.95637 9.84453 6.98241 9.83644 6.96094 9.83301C6.98679 9.83709 7.01321 9.83709 7.03906 9.83301C7.01759 9.83644 7.04363 9.84453 7.16602 9.74609C7.29964 9.63859 7.46543 9.47402 7.74219 9.19727L11.4697 5.46973L12.5303 6.53027Z"
      fill="currentColor"
    />
    <path
      d="M14.5996 8C14.5996 4.35492 11.6451 1.40039 8 1.40039C4.35492 1.40039 1.40039 4.35492 1.40039 8C1.40039 11.6451 4.35492 14.5996 8 14.5996C11.6451 14.5996 14.5996 11.6451 14.5996 8ZM15.9004 8C15.9004 12.363 12.363 15.9004 8 15.9004C3.63695 15.9004 0.0996094 12.363 0.0996094 8C0.0996094 3.63695 3.63695 0.0996094 8 0.0996094C12.363 0.0996094 15.9004 3.63695 15.9004 8Z"
      fill="currentColor"
    />
  </Glyph>
);

export const IconCheckCircleRegular = (props: IconProps) => (
  <IconCheckCircleArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconCheckCircleMedium = (props: IconProps) => (
  <IconCheckCircleArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconMinusArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path d="M3.333 8 h9.333" stroke="currentColor" />
  </Glyph>
);

export const IconMinusRegular = (props: IconProps) => (
  <IconMinusArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconMessageArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path
      d="M14.667 11.333 a1.333 1.333 0 0 1 -1.333 1.333 H4.552 a1.333 1.333 0 0 0 -0.943 0.391 l-1.468 1.468 A0.473 0.473 0 0 1 1.333 14.191 V3.333 a1.333 1.333 0 0 1 1.333 -1.333 h10.667 a1.333 1.333 0 0 1 1.333 1.333 z"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconMessageRegular = (props: IconProps) => (
  <IconMessageArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconHomeArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path
      d="M10 14 v-5.333 a0.667 0.667 0 0 0 -0.667 -0.667 h-2.667 a0.667 0.667 0 0 0 -0.667 0.667 v5.333"
      stroke="currentColor"
    />
    <path
      d="M2 6.667 a1.333 1.333 0 0 1 0.473 -1.019 l4.667 -4 a1.333 1.333 0 0 1 1.721 0 l4.667 4 A1.333 1.333 0 0 1 14 6.667 v6 a1.333 1.333 0 0 1 -1.333 1.333 H3.333 a1.333 1.333 0 0 1 -1.333 -1.333 z"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconHomeRegular = (props: IconProps) => (
  <IconHomeArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconGaugeArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M3.4041 13.096C2.49514 12.187 1.87614 11.0288 1.62537 9.76798C1.37459 8.50716 1.50331 7.20028 1.99525 6.01261C2.48719 4.82494 3.32025 3.80981 4.3891 3.09557C5.45795 2.38134 6.71458 2.00008 8.0001 2C9.28563 2.00008 10.5423 2.38134 11.6111 3.09557C12.68 3.80981 13.513 4.82494 14.005 6.01261C14.4969 7.20028 14.6256 8.50716 14.3748 9.76798C14.1241 11.0288 13.5051 12.187 12.5961 13.096"
      stroke="currentColor"
    />
    <path d="M8 8.49994L11.6114 4.88855" stroke="currentColor" />
    <path
      d="M8 9.75C8.69036 9.75 9.25 9.19036 9.25 8.5C9.25 7.80964 8.69036 7.25 8 7.25C7.30964 7.25 6.75 7.80964 6.75 8.5C6.75 9.19036 7.30964 9.75 8 9.75Z"
      fill="currentColor"
    />
  </Glyph>
);

export const IconGaugeRegular = (props: IconProps) => (
  <IconGaugeArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconFileSearchArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path
      d="M4 14.667 A1.333 1.333 0 0 1 2.667 13.333 L2.667 2.667 A1.333 1.333 0 0 1 4 1.333 L9.333 1.333 A1.6 1.6 0 0 1 10.469 1.804 L12.861 4.196 A1.6 1.6 0 0 1 13.333 5.333 L13.333 13.333 A1.333 1.333 0 0 1 12 14.667 Z"
      stroke="currentColor"
    />
    <path
      d="M9.333 1.333 L9.333 4.667 A0.667 0.667 0 0 0 10 5.333 L13.333 5.333"
      stroke="currentColor"
    />
    <circle cx={7.667} cy={9.667} r={1.667} stroke="currentColor" />
    <path d="M8.867 10.867 L10 12" stroke="currentColor" />
  </Glyph>
);

export const IconFileSearchRegular = (props: IconProps) => (
  <IconFileSearchArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconEditMedium = (props: IconProps) => (
  <IconEditArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconDatabaseArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M13.1967 5.1869C13.7232 4.77378 14.0003 4.30517 14.0001 3.82819C14.0003 3.3512 13.7232 2.88259 13.1967 2.46947C12.6702 2.05635 11.9128 1.71328 11.0006 1.47475C10.0885 1.23621 9.05371 1.11062 8.00039 1.1106C6.94707 1.11057 5.9123 1.23612 5.00009 1.47461C4.08742 1.71301 3.32948 2.05604 2.80249 2.46919C2.2755 2.88235 1.99805 3.35106 1.99805 3.82819C1.99805 4.30531 2.2755 4.77402 2.80249 5.18718C3.32948 5.60033 4.08742 5.94336 5.00009 6.18176C5.9123 6.42025 6.94707 6.5458 8.00039 6.54578C9.05371 6.54575 10.0885 6.42016 11.0006 6.18163C11.9128 5.94309 12.6702 5.60002 13.1967 5.1869Z"
      stroke="currentColor"
    />
    <path d="M2 3.80371V11.7848" stroke="currentColor" />
    <path d="M14 3.80371V11.7848" stroke="currentColor" />
    <path
      d="M2 7.81396C2 8.60524 2.63214 9.36411 3.75736 9.92363C4.88258 10.4832 6.4087 10.7975 8 10.7975C9.5913 10.7975 11.1174 10.4832 12.2426 9.92363C13.3679 9.36411 14 8.60524 14 7.81396"
      stroke="currentColor"
    />
    <path
      d="M2 11.7847C2 12.6081 2.63214 13.3977 3.75736 13.98C4.88258 14.5622 6.4087 14.8893 8 14.8893C9.5913 14.8893 11.1174 14.5622 12.2426 13.98C13.3679 13.3977 14 12.6081 14 11.7847"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconDatabaseRegular = (props: IconProps) => (
  <IconDatabaseArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconCodeArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path d="M6.27612 1.5L4.52612 14.5" stroke="currentColor" />
    <path d="M11.4739 1.5L9.72388 14.5" stroke="currentColor" />
    <path d="M2.39868 5.5H14.0681" stroke="currentColor" />
    <path d="M1.93188 10.5H13.6013" stroke="currentColor" />
  </Glyph>
);

export const IconCodeRegular = (props: IconProps) => (
  <IconCodeArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconArchiveArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M13.5 2.5H2.5C1.94772 2.5 1.5 2.94772 1.5 3.5V4.5C1.5 5.05228 1.94772 5.5 2.5 5.5H13.5C14.0523 5.5 14.5 5.05228 14.5 4.5V3.5C14.5 2.94772 14.0523 2.5 13.5 2.5Z"
      stroke="currentColor"
    />
    <path
      d="M2.5 5.5V13.5C2.5 13.7652 2.60536 14.0196 2.79289 14.2071C2.98043 14.3946 3.23478 14.5 3.5 14.5H12.5C12.7652 14.5 13.0196 14.3946 13.2071 14.2071C13.3946 14.0196 13.5 13.7652 13.5 13.5V5.5"
      stroke="currentColor"
    />
    <path d="M6.5 9.5H9.5" stroke="currentColor" />
  </Glyph>
);

export const IconArchiveRegular = (props: IconProps) => (
  <IconArchiveArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconStackArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path
      d="M1.98 8.613 A1.333 1.333 0 0 0 1.333 9.753 L1.333 11.913 A1.333 1.333 0 0 0 1.98 13.053 L3.98 14.253 A1.333 1.333 0 0 0 5.353 14.253 L8 12.667 L8 9 L4.667 7 L1.98 8.613 Z"
      stroke="currentColor"
    />
    <path d="M4.667 11 L1.507 9.1" stroke="currentColor" />
    <path d="M4.667 11 L8 9" stroke="currentColor" />
    <path d="M4.667 11 L4.667 14.447" stroke="currentColor" />
    <path
      d="M8 9 L8 12.667 L10.647 14.253 A1.333 1.333 0 0 0 12.02 14.253 L14.02 13.053 A1.333 1.333 0 0 0 14.667 11.913 L14.667 9.753 A1.333 1.333 0 0 0 14.02 8.613 L11.333 7 L8 9 Z"
      stroke="currentColor"
    />
    <path d="M11.333 11 L8 9" stroke="currentColor" />
    <path d="M11.333 11 L14.493 9.1" stroke="currentColor" />
    <path d="M11.333 11 L11.333 14.447" stroke="currentColor" />
    <path
      d="M5.313 2.947 A1.333 1.333 0 0 0 4.667 4.087 L4.667 7 L8 9 L11.333 7 L11.333 4.087 A1.333 1.333 0 0 0 10.687 2.947 L8.687 1.747 A1.333 1.333 0 0 0 7.313 1.747 L5.313 2.947 Z"
      stroke="currentColor"
    />
    <path d="M8 5.333 L4.84 3.433" stroke="currentColor" />
    <path d="M8 5.333 L11.16 3.433" stroke="currentColor" />
    <path d="M8 9 L8 5.333" stroke="currentColor" />
  </Glyph>
);

export const IconStackRegular = (props: IconProps) => (
  <IconStackArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconSlidersTwoArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round">
    <path d="M2.3 5h5.85M12.05 5h1.65" />
    <circle cx="9.95" cy="5" r="1.45" />
    <path d="M2.3 11h1.65M7.85 11h5.85" />
    <circle cx="5.75" cy="11" r="1.45" />
  </Glyph>
);

export const IconSlidersTwoRegular = (props: IconProps) => (
  <IconSlidersTwoArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconChevronRightRegular = (props: IconProps) => (
  <IconChevronRightArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconTerminalMedium = (props: IconProps) => (
  <IconTerminalArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconArrowUpArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path d="M3.333 8 L8 3.333 L12.667 8" stroke="currentColor" />
    <path d="M8 12.667 L8 3.333" stroke="currentColor" />
  </Glyph>
);

export const IconArrowUpRegular = (props: IconProps) => (
  <IconArrowUpArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconSearchArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M6.58727 11.8586C9.55061 11.8586 11.9529 9.45637 11.9529 6.49304C11.9529 3.5297 9.55061 1.12744 6.58727 1.12744C3.62394 1.12744 1.22168 3.5297 1.22168 6.49304C1.22168 9.45637 3.62394 11.8586 6.58727 11.8586Z"
      stroke="currentColor"
    />
    <path d="M10.2991 10.3933L14.7783 14.8725" stroke="currentColor" />
  </Glyph>
);

export const IconSearchRegular = (props: IconProps) => (
  <IconSearchArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconFolderSearchArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path
      d="M7.133 13.333 L2.667 13.333 A1.333 1.333 0 0 1 1.333 12 L1.333 3.333 A1.333 1.333 0 0 1 2.667 2 L5.267 2 A1.333 1.333 0 0 1 6.393 2.6 L6.933 3.4 A1.333 1.333 0 0 0 8.047 4 L13.333 4 A1.333 1.333 0 0 1 14.667 5.333 L14.667 8.067"
      stroke="currentColor"
    />
    <path d="M14 14 L12.733 12.733" stroke="currentColor" />
    <circle cx={11.333} cy={11.333} r={2} stroke="currentColor" />
  </Glyph>
);

export const IconFolderSearchRegular = (props: IconProps) => (
  <IconFolderSearchArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconCompareSplitArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M6 1.5H2.5C1.94772 1.5 1.5 1.94772 1.5 2.5V13.5C1.5 14.0523 1.94772 14.5 2.5 14.5H6C6.55228 14.5 7 14.0523 7 13.5V2.5C7 1.94772 6.55228 1.5 6 1.5Z"
      stroke="currentColor"
    />
    <path
      d="M13.5 1.5H10C9.44772 1.5 9 1.94772 9 2.5V13.5C9 14.0523 9.44772 14.5 10 14.5H13.5C14.0523 14.5 14.5 14.0523 14.5 13.5V2.5C14.5 1.94772 14.0523 1.5 13.5 1.5Z"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconCompareSplitRegular = (props: IconProps) => (
  <IconCompareSplitArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconLockArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <rect width={12} height={7.333} x={2} y={7.333} rx={1.333} ry={1.333} stroke="currentColor" />
    <path d="M4.667 7.333 V4.667 a3.333 3.333 0 0 1 6.667 0 v2.667" stroke="currentColor" />
  </Glyph>
);

export const IconLockRegular = (props: IconProps) => (
  <IconLockArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconShieldArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M6.80132 2.14853C7.70663 1.80917 8.70422 1.80919 9.60952 2.14859L14.1296 3.84317V7.11961C14.1296 11.6089 10.7615 13.5975 8.20543 14.5779C5.64931 13.5975 2.28052 11.6089 2.28052 7.11961V3.84317L6.80132 2.14853Z"
      stroke="currentColor"
      strokeLinejoin="round"
    />
  </Glyph>
);

export const IconShieldRegular = (props: IconProps) => (
  <IconShieldArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconProjectAddArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M5.54492 2.06738C5.91034 2.06754 6.26318 2.20149 6.53711 2.44336L7.94043 3.68164V4.7998C7.71462 4.74105 7.50367 4.63139 7.32617 4.47461L5.87598 3.19238C5.78477 3.11185 5.66658 3.06754 5.54492 3.06738H2.94922C2.67322 3.06738 2.44946 3.29145 2.44922 3.56738V12.4326C2.44927 12.7087 2.67311 12.9326 2.94922 12.9326H12.9326C13.2086 12.9325 13.4326 12.7086 13.4326 12.4326V8.53613H14.4326V12.4326C14.4326 13.2609 13.7609 13.9325 12.9326 13.9326H2.94922C2.12083 13.9326 1.44927 13.261 1.44922 12.4326V3.56738C1.44946 2.73916 2.12094 2.06738 2.94922 2.06738H5.54492Z"
      fill="currentColor"
    />
    <path d="M9.75977 4.50208H14.5509" stroke="currentColor" />
    <path d="M12.1492 6.89758L12.1492 2.10642" stroke="currentColor" />
  </Glyph>
);

export const IconProjectAddRegular = (props: IconProps) => (
  <IconProjectAddArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconProjectAddMedium = (props: IconProps) => (
  <IconProjectAddArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconWarningArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M8 14.5C11.5899 14.5 14.5 11.5899 14.5 8C14.5 4.41015 11.5899 1.5 8 1.5C4.41015 1.5 1.5 4.41015 1.5 8C1.5 11.5899 4.41015 14.5 8 14.5Z"
      stroke="currentColor"
    />
    <path d="M8 4.29199V9.79199" stroke="currentColor" />
    <path d="M8 10.708V11.708" stroke="currentColor" />
  </Glyph>
);

export const IconWarningRegular = (props: IconProps) => (
  <IconWarningArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconWarningMedium = (props: IconProps) => (
  <IconWarningArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconChevronLeftArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path
      d="M10 4L6.70711 7.29289C6.31658 7.68342 6.31658 8.31658 6.70711 8.70711L10 12"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconChevronLeftRegular = (props: IconProps) => (
  <IconChevronLeftArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

export const IconChevronLeftMedium = (props: IconProps) => (
  <IconChevronLeftArtwork {...props} strokeWidth={ICON_MEDIUM_STROKE} />
);

const IconDownloadArtwork = (props: WeightedIconProps) => (
  <Glyph {...props}>
    <path d="M8 1.95317V10.0469" stroke="currentColor" />
    <path d="M4.25 6.29688L8 10.0469L11.75 6.29688" stroke="currentColor" />
    <path
      d="M1.5 10.0469V13.158C1.5 13.3937 1.60536 13.6198 1.79289 13.7865C1.98043 13.9532 2.23478 14.0469 2.5 14.0469H13.5C13.7652 14.0469 14.0196 13.9532 14.2071 13.7865C14.3946 13.6198 14.5 13.3937 14.5 13.158V10.0469"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconDownloadRegular = (props: IconProps) => (
  <IconDownloadArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconImageArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <rect width={12} height={12} x={2} y={2} rx={1.333} ry={1.333} stroke="currentColor" />
    <circle cx={6} cy={6} r={1.333} stroke="currentColor" />
    <path d="M14 10 L11.943 7.943 A1.333 1.333 0 0 0 10.057 7.943 L4 14" stroke="currentColor" />
  </Glyph>
);

export const IconImageRegular = (props: IconProps) => (
  <IconImageArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);

const IconUploadArtwork = (props: WeightedIconProps) => (
  <Glyph {...props} strokeLinecap="round" strokeLinejoin="round">
    <path d="M8 2 L8 10" stroke="currentColor" />
    <path d="M11.333 5.333 L8 2 L4.667 5.333" stroke="currentColor" />
    <path
      d="M14 10 L14 12.667 A1.333 1.333 0 0 1 12.667 14 L3.333 14 A1.333 1.333 0 0 1 2 12.667 L2 10"
      stroke="currentColor"
    />
  </Glyph>
);

export const IconUploadRegular = (props: IconProps) => (
  <IconUploadArtwork {...props} strokeWidth={ICON_REGULAR_STROKE} />
);
