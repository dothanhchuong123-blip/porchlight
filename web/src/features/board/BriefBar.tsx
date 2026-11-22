export interface BriefBarProps {
  lead?: string;
  text: string;
}

export function BriefBar({ lead, text }: BriefBarProps) {
  return (
    <div className="brief-bar" role="region" aria-label="Board summary">
      {lead && (
        <>
          <strong className="brief-bar__lead">{lead}</strong>{" "}
        </>
      )}
      <span>{text}</span>
    </div>
  );
}
