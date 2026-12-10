import { Given, Then } from "../suite";

function isoDay(year: number, monthIndex: number, day: number): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
}

Given("the tests run in the {string} time zone", (zone, { ensure }) => {
  // Pinned in vitest.integration.config.ts and jest.integration.config.cjs, so the UTC-vs-local scenarios below are
  // meaningful on any machine or CI agent.
  ensure(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
});

// {date}: an ISO date-time (with Z or an offset) or a YYYY-MM-DD date becomes a Date.
Given("the release is scheduled for {date}", (date, { state, ensure }) => {
  ensure(date).toBeInstanceOf(Date);
  state.releaseDate = date;
});

Then(
  "the release date is the instant {string}",
  (instant, { state, ensure }) => {
    ensure(state.releaseDate).toBeInstanceOf(Date);
    ensure(state.releaseDate.toISOString()).toBe(instant);
  }
);

Then("in UTC the release falls on {string}", (day, { state, ensure }) => {
  const date = state.releaseDate;
  ensure(
    isoDay(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  ).toBe(day);
});

Then(
  "in local time the release falls on {string}",
  (day, { state, ensure }) => {
    const date = state.releaseDate;
    ensure(isoDay(date.getFullYear(), date.getMonth(), date.getDate())).toBe(
      day
    );
  }
);
