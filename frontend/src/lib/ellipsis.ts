/** A value cut to a fixed character budget — the tight UI slots where a
    long name must not resize its row. At or under the budget it returns
    whole; past it, the first `max` characters plus an ellipsis. */
export function ellipsis(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max)}...`
}
