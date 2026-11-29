import { ArchiveMark } from "./ArchiveMark";
export function ArchiveEmblem({ size = 22 }: { size?: number }) {
  return <ArchiveMark size={size} decorative className="archive-emblem" />;
}
