// One owner count for the project. Alerts may repeat a question. Team reviews,
// unverified runs and work from other projects have their own destinations.
// The service combines the operations queue with the selected project's
// own saved questions. Keep the other queue available for inspection in
// Decisions without making it part of this project's total.
export function projectQuestions(reading) {
  const rows = reading?.waiting;
  return reading?.workElsewhere ? rows?.filter(row => row.src === 'records') : rows;
}

export function personalReading(data, approvals, error) {
  const questions = data.decisions?.length;
  const gates = approvals?.rows.length ?? 0;
  const partial = !!error || !!data.asksUnread || questions == null || !!approvals?.unread.length ||
    !!approvals?.unplaced?.length;
  return {
    count: (questions ?? 0) + gates,
    partial,
    checking: approvals === null,
  };
}
