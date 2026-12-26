/** The lease row's name: the years picked, then the lease today and when the flat is sold. */
export function LeaseChange({ leaseYears, years }: { leaseYears: number; years: number }) {
  const today = Math.round(leaseYears);
  return (
    <>
      Lease after {years} {years === 1 ? "year" : "years"}
      <span className="nh-vc-lease">
        <b>{today}</b>
        <svg viewBox="0 0 22 10" aria-hidden="true"><path d="M1 5h18M15 1l4.5 4-4.5 4" /></svg>
        <span className="sr-only">to</span>
        <b>{today - years}</b> years left
      </span>
    </>
  );
}
