import { cleanup, render } from "@testing-library/react";
import { LineChart } from "recharts";
import { afterEach, describe, expect, it } from "vitest";

import { ChartTooltip } from "@haku/ui/components/chart";

afterEach(cleanup);

describe("ChartTooltip", () => {
  it("paints on the overlay layer so a later legend cannot cover it", () => {
    const { container } = render(
      <LineChart width={200} height={100} data={[{ x: 1 }]}>
        <ChartTooltip defaultIndex={0} active content={() => <span>tip</span>} />
      </LineChart>,
    );
    const wrapper = container.querySelector<HTMLElement>(".recharts-tooltip-wrapper");
    expect(wrapper).not.toBeNull();
    expect(wrapper?.style.zIndex).toBe("50");
  });
});
