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
//   - the record: a later call of the turn carries history.compacted, with no
//     newer summary between the two. It need not be the next call: Claude Code
//     can prepare the summary ahead and work on until its context is full.
//     Services before 0.6.16 also stored that event on calls nothing had
//     compacted.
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

// Whether the turn's history was compacted after the answer completed at
// `time`, and that answer is the last summary before it. Undefined while the
// record cannot say yet: the run goes on and may still compact. events are one
// turn's, in the record's order.
export function compactedAfter(events: CockpitEvent[], time: string): boolean | undefined {
  const exchange = events.find((e) => e.kind === 'turn.completed' && e.exchange && compareApiTime(e.time, time) === 0)?.exchange;
  if (!exchange) return undefined;
  // A side call runs beside the agent's own line: it carries no history of it.
  const calls = events.filter((e) => e.kind === 'model.requested' && !e.side && !e.probe).map((e) => e.exchange);
  const at = calls.indexOf(exchange);
  if (at < 0) return undefined;
  const compacted = new Set(events.filter((e) => e.kind === 'history.compacted').map((e) => e.exchange));
  const summaries = new Set(events.filter((e) => e.kind === 'model.responded' && summaryText(e.text ?? '') !== undefined).map((e) => e.exchange));
  for (const call of calls.slice(at + 1)) {
    if (compacted.has(call)) return true;
    if (summaries.has(call)) return false;
  }
  return events.some((e) => e.kind === 'run.ended') ? false : undefined;
}

// The answers, each history summary among them marked with its text.
export function markSummaries(answers: Answer[], events: CockpitEvent[]): Answer[] {
  return answers.map((a) => {
    const summary = summaryText(a.text);
    return summary !== undefined && compactedAfter(events, a.time) ? { ...a, summary } : a;
  });
}
