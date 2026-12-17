import { describe, expect, it } from "vitest";
import { applicationTiming, applicationRefresh } from "./applicationWindow";
import { isWindowOpen } from "./competitions";

const config = {
  opensAt: "2026-12-21T16:00:00Z",
  closesAt: "2026-12-22T05:00:00Z",
  timeZone: "America/Los_Angeles",
};
const start = Date.parse(config.opensAt);
const end = Date.parse(config.closesAt);
const program = (checkedAt: number) => ({
  config,
  checkedAt,
  accepting: isWindowOpen(config.opensAt, config.closesAt, checkedAt),
});
describe("Founder application windows", () => {
  it("explains a future opening instead of saying it closed", () => {
    const future = applicationTiming(program(start - 1));
    expect(future.phase).toBe("upcoming");
    expect(future.label).toMatch(/open Dec 21, 2026.*8:00 AM PST/);
  });
  it("uses the competition's time zone and precise inclusive start and exclusive end", () => {
    expect(applicationTiming(program(start)).label).toMatch(
      /Apply by Dec 21, 2026.*9:00 PM PST/,
    );
    expect(applicationTiming(program(end - 1)).phase).toBe("open");
    expect(applicationTiming(program(end)).label).toMatch(
      /closed Dec 21, 2026.*9:00 PM PST/,
    );
  });
  it("never grants early access or assumes an unset deadline is past", () => {
    expect(
      applicationTiming({ ...program(start), accepting: false }).phase,
    ).toBe("unavailable");
    expect(
      applicationTiming({ ...program(end), config: { ...config, opensAt: "" } })
        .phase,
    ).toBe("unscheduled");
  });
  it("rechecks transitions using server time even on a device with the wrong clock", () => {
    expect(applicationRefresh(program(start - 600), Date.now())).toBe(1000);
    expect(applicationRefresh(program(end - 600), Date.now())).toBe(1000);
    expect(applicationRefresh(program(start - 9000), Date.now() - 8500)).toBe(
      1000,
    );
    expect(applicationRefresh(program(end), Date.now())).toBe(60000);
    expect(applicationRefresh(undefined, 0)).toBe(false);
  });
});
