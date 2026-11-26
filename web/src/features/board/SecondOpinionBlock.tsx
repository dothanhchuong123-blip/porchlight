import { Fragment, useId } from "react";
import { formatReviewListLine, NO_STREET_LABEL, streetOf } from "../../lib/display";
import { CATEGORY_LABELS } from "../../lib/format";
import {
  REVIEW_FIELDS,
  type CardDoc,
  type Category,
  type ReviewChange,
  type ReviewDoc,
  type ReviewField,
} from "../../lib/types";

const FIELD_LABELS: Record<ReviewField, string> = {
  kind: "Type",
  category: "Category",
  urgency: "Urgency",
  peopleCount: "People",
  street: "Street",
};

const KIND_DISPLAY_LABELS: Record<string, string> = {
  need: "Need",
  offer: "Offer",
  info: "Update",
};

const URGENCY_DISPLAY_LABELS: Record<string, string> = {
  critical: "Critical",
  high: "Today",
  normal: "Normal",
};

function formatValue(field: ReviewField, value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") {
    return "none";
  }
  if (field === "peopleCount") {
    const n = Number(value);
    return Number.isFinite(n) ? `${n} ${n === 1 ? "person" : "people"}` : String(value);
  }
  if (field === "street") {
    return String(value);
  }
  const key = String(value).toLowerCase();
  if (field === "kind") {
    return KIND_DISPLAY_LABELS[key] ?? key;
  }
  if (field === "category") {
    return CATEGORY_LABELS[key as Category] ?? key;
  }
  if (field === "urgency") {
    return URGENCY_DISPLAY_LABELS[key] ?? key;
  }
  return key;
}

function getCardFieldValue(card: CardDoc, field: ReviewField): string | number | null {
  switch (field) {
    case "kind":
      return card.kind;
    case "category":
      return card.category;
    case "urgency":
      return card.urgency;
    case "peopleCount":
      return card.peopleCount;
    case "street":
      return (
        card.street ??
        (streetOf(card.locationHint) !== NO_STREET_LABEL
          ? streetOf(card.locationHint)
          : null)
      );
  }
}

export interface SecondOpinionBlockProps {
  card: CardDoc;
  review: ReviewDoc | null | undefined;
  isAuthor: boolean;
  onAcceptReview?: (card: CardDoc, review: ReviewDoc) => Promise<void>;
  onDismissReview?: (card: CardDoc, review: ReviewDoc) => Promise<void>;
}

export function SecondOpinionBlock({
  card,
  review,
  isAuthor,
  onAcceptReview,
  onDismissReview,
}: SecondOpinionBlockProps) {
  const captionId = useId();

  if (card.aiSource !== "on_device" || !review || review.state !== "done") {
    return null;
  }

  const changeByField = new Map<ReviewField, ReviewChange>(
    review.changes.map((c) => [c.field, c]),
  );
  const agreedSet = new Set<ReviewField>(review.agreed);
  const rows = REVIEW_FIELDS.filter(
    (field) => changeByField.has(field) || agreedSet.has(field),
  );

  if (rows.length === 0) {
    return null;
  }

  const canAct =
    isAuthor &&
    review.changes.length > 0 &&
    review.outcome === null &&
    Boolean(onAcceptReview) &&
    Boolean(onDismissReview);

  let outcomeLine: string | null = null;
  if (review.outcome === "accepted") {
    outcomeLine = "Applied the cloud's answer.";
  } else if (review.outcome === "dismissed") {
    outcomeLine = "Kept your answer.";
  } else if (review.changes.length === 0) {
    outcomeLine = "The cloud agrees with the phone’s sorting.";
  }

  const suggestion = review.changes.length ? formatReviewListLine(review) : null;

  return (
    <div className="second-opinion" data-has-changes={review.changes.length > 0 ? "true" : "false"}>
      <div className="second-opinion__head">
        <span id={captionId} className="second-opinion__title">
          {review.changes.length > 0
            ? "Second look — cloud suggested a change"
            : "Second look — cloud agreed"}
        </span>
      </div>

      {suggestion && (
        <p className="second-opinion__lead">
          {suggestion.text}{suggestion.quote && <> <q>{suggestion.quote}</q></>}
        </p>
      )}
      <div
        tabIndex={0}
        role="region"
        aria-labelledby={captionId}
        className="second-opinion__table-wrap"
      >
        <table className="second-opinion__table">
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">On the phone</th>
              <th scope="col">In the cloud</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((field) => {
              const change = changeByField.get(field);
              const isChanged = Boolean(change);
              const agreedValue = getCardFieldValue(card, field);
              const phoneText = change
                ? formatValue(field, change.phone)
                : formatValue(field, agreedValue);
              const cloudText = change
                ? formatValue(field, change.cloud)
                : formatValue(field, agreedValue);
              const isCriticalSuggestion =
                change?.field === "urgency" && change.cloud === "critical";

              return (
                <Fragment key={field}>
                  <tr
                    className={
                      isChanged
                        ? "second-opinion__row second-opinion__row--changed"
                        : "second-opinion__row second-opinion__row--agreed"
                    }
                  >
                    <th scope="row">{FIELD_LABELS[field]}</th>
                    <td>{phoneText}</td>
                    <td
                      className={
                        isCriticalSuggestion ? "second-opinion__cell--critical" : undefined
                      }
                    >
                      {cloudText}
                    </td>
                  </tr>
                  {change && (
                    <tr className="second-opinion__quote-row">
                      <td colSpan={3} className="second-opinion__quote">
                        "{change.quote}"
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {outcomeLine && <p className="second-opinion__outcome">{outcomeLine}</p>}

      {canAct && onAcceptReview && onDismissReview && (
        <div className="second-opinion__actions">
          <button
            type="button"
            className="second-opinion__btn second-opinion__btn--primary"
            onClick={() => void onAcceptReview(card, review)}
          >
            Accept change
          </button>
          <button
            type="button"
            className="second-opinion__btn"
            onClick={() => void onDismissReview(card, review)}
          >
            Keep phone's version
          </button>
        </div>
      )}
    </div>
  );
}
