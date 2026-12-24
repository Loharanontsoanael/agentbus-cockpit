import { Answer, CockpitEvent } from '../types';
import { compareApiTime } from './apiTime';

// When Claude Code compacts its history in the middle of a turn, it asks the
// model for a summary. That reply ends like an answer, so the record holds a
// turn.completed for it and the API lists it among the turn's replies. It is
// not something the agent said to the person.
//
// Two signs together say a reply is that summary, and neither alone does:
//   - its shape: it opens with <summary>, after an optional <analysis>. A
//     reply to the person can open with that tag too.
//   - the record: the call right after it carries history.compacted. Services
//     before 0.6.16 also stored that event on calls nothing had compacted.
// Codex's compaction ends no turn, so it never is an answer.

const OPENING = /^\s*(?:<analysis>[\s\S]*?<\/analysis>\s*)?<summary>/;

// The summary inside a reply of that shape, without its tags and its
// analysis; undefined for any other reply.
export function summaryText(text: string): string | undefined {
  const open = OPENING.exec(text);
  if (!open) return undefined;
  const inner = text.slice(open[0].length).replace('</summary>', '').trim();
  return inner === '' ? undefined : inner;
}

// Whether the turn's history was compacted right after the answer completed
// at `time`. Undefined while the record cannot say yet: the call after it has
// not been made, or has no reply. events are one turn's, in the record's order.
export function compactedAfter(events: CockpitEvent[], time: string): boolean | undefined {
  const exchange = events.find((e) => e.kind === 'turn.completed' && e.exchange && compareApiTime(e.time, time) === 0)?.exchange;
  if (!exchange) return undefined;
  // A side call runs beside the agent's own line: it is never the next call.
  const calls = events.filter((e) => e.kind === 'model.requested' && !e.side && !e.probe);
  const at = calls.findIndex((e) => e.exchange === exchange);
  const next = at < 0 ? undefined : calls[at + 1]?.exchange;
  if (!next) return undefined;
  if (events.some((e) => e.kind === 'history.compacted' && e.exchange === next)) return true;
  return events.some((e) => e.kind === 'model.responded' && e.exchange === next) ? false : undefined;
}

// The answers, each history summary among them marked with its text.
export function markSummaries(answers: Answer[], events: CockpitEvent[]): Answer[] {
  return answers.map((a) => {
    const summary = summaryText(a.text);
    return summary !== undefined && compactedAfter(events, a.time) ? { ...a, summary } : a;
  });
}
