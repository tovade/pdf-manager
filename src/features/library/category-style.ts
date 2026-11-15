import {
  BookIcon,
  BriefcaseIcon,
  CodeIcon,
  FileTextIcon,
  FlaskConicalIcon,
  FolderIcon,
  GraduationCapIcon,
  HeartIcon,
  HomeIcon,
  LandmarkIcon,
  MusicIcon,
  PlaneIcon,
  ReceiptIcon,
  StarIcon,
  type LucideIcon,
} from "lucide-react";

/** Curated icon set for categories (stored by key in the DB). */
export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  folder: FolderIcon,
  briefcase: BriefcaseIcon,
  book: BookIcon,
  receipt: ReceiptIcon,
  "graduation-cap": GraduationCapIcon,
  landmark: LandmarkIcon,
  home: HomeIcon,
  heart: HeartIcon,
  star: StarIcon,
  "file-text": FileTextIcon,
  plane: PlaneIcon,
  music: MusicIcon,
  code: CodeIcon,
  flask: FlaskConicalIcon,
};

export const CATEGORY_COLORS = [
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#ef4444",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#14b8a6",
  "#64748b",
] as const;

export function categoryIcon(key: string | null | undefined): LucideIcon {
  return (key ? CATEGORY_ICONS[key] : undefined) ?? FolderIcon;
}
