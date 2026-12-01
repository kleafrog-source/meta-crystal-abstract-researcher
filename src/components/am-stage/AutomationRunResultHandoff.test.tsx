// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AutomationRunResultHandoff } from "./AutomationRunResultHandoff";

const run = {
  id: "run-12345678",
  title: "Brief synthesis run",
  status: "finished",
  scenarioId: "audio-to-brief",
  plan: { scenarioRef: { id: "audio-to-brief", version: 2 } },
  stages: [{
    stageId: "brief-assemble",
    actionId: "brief.combine_segment_texts",
    status: "succeeded",
    successfulAttemptId: "attempt-1234",
    artifacts: [{
      id: "artifact-1234", attemptId: "attempt-1234", kind: "brief", bankId: null, pass: null,
      payload: { data: { text: "A dark, spacious sound." } },
    }],
  }],
};

describe("AutomationRunResultHandoff", () => {
  it("requires an explicit artifact choice and opens exactly that result read-only in Stage", () => {
    const onView = vi.fn();
    render(<AutomationRunResultHandoff run={run} onView={onView} />);

    expect((screen.getByRole("button", { name: /Посмотреть выбранный artifact/i }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Результат для просмотра"), { target: { value: "brief-assemble:artifact-1234:attempt-1234" } });
    expect(Boolean(screen.queryByText(/Поле Brief · Work Axis/i))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Посмотреть выбранный artifact/i }));
    expect(onView).toHaveBeenCalledWith(run.stages[0], run.stages[0].artifacts[0]);
    expect(Boolean(screen.queryByText(/Просмотр не меняет содержимое Stage/i))).toBe(true);
  });

  it("counts parameters across segment bank artifacts", () => {
    const segmentedRun = {
      ...run,
      stages: [{
        ...run.stages[0],
        stageId: "gemma-audio",
        actionId: "audio.gemma.awtd",
        artifacts: [{
          id: "segment-bank", attemptId: "attempt-1234", kind: "parameter-bank", bankId: "gemma-audio", pass: "awtd",
          payload: { data: { segments: [{ parameters: [{ technical_name: "a" }, { technical_name: "b" }] }, { parameters: [{ technical_name: "c" }] }] } },
        }],
      }],
    };
    const { container } = render(<AutomationRunResultHandoff run={segmentedRun} onView={vi.fn()} />);
    fireEvent.change(container.querySelector("select")!, { target: { value: "gemma-audio:segment-bank:attempt-1234" } });
    expect(container.textContent).toContain("Параметров: 3");
  });
});
