/** An answer without a stable mark cannot identify a worker. */
export function validMark(label, mark) {
  return typeof mark === 'string' && mark.startsWith(label + ':') && mark.length > label.length + 1 &&
    /^[\w.:-]{1,200}$/.test(mark)
}
