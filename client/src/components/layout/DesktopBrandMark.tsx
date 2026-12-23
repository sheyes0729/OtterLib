import { cn } from "@/lib/utils";

interface DesktopBrandMarkProps {
  className?: string;
}

export default function DesktopBrandMark({ className }: DesktopBrandMarkProps) {
  return (
    <img src={`${import.meta.env.BASE_URL}apple-touch-icon.png`} className={cn("h-16 w-16", className)} alt="" />
  );
}
