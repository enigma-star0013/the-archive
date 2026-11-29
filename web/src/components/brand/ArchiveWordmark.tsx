import { ArchiveMark } from "./ArchiveMark";

export function ArchiveWordmark({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`archive-wordmark${compact ? " is-compact" : ""}`} aria-label="THE ARCHIVE">
      <ArchiveMark size={compact ? 26 : 34} decorative className="archive-mark" />
      <span className="archive-wordmark-text">
        <span className="archive-wordmark-title">THE ARCHIVE</span>
        {!compact ? <span className="archive-wordmark-sub">knowledge universe</span> : null}
      </span>
    </div>
  );
}
