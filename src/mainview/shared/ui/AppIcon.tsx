import {
  HugeiconsIcon,
  type IconSvgElement,
} from "@hugeicons/react";

interface AppIconProps {
  className?: string;
  icon: IconSvgElement;
  size?: number;
  strokeWidth?: number;
}

export function AppIcon({
  className,
  icon,
  size = 16,
  strokeWidth = 1.8,
}: AppIconProps) {
  return (
    <HugeiconsIcon
      aria-hidden="true"
      className={className}
      color="currentColor"
      focusable="false"
      icon={icon}
      size={size}
      strokeWidth={strokeWidth}
    />
  );
}
