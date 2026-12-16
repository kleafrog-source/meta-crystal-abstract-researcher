import { describe, expect, it } from "vitest";
import { projectPhantomTimelineStageView } from "./phantom-timeline-stage-view";

const timeline = {
  schema: "FLOWMUSIC_PRIORITY_TIMELINE_V3_PHANTOM",
  source: { type: "phantom_audio" },
  duration_seconds: 4,
  brief: "Entered Brief",
  windows: [
    { id: "phantom-window-01", index: 1, startSeconds: 0, endSeconds: 2, start_normalized: 0, end_normalized: 0.5, brief: "Entered Brief", retrieval_query: "Entered Brief\n\nwindow 1", parameter_banks: { qwen: [{ technical_name: "tempo", current_value: 120 }], gemma_text: [{ technical_name: "room_size", current_value: "large" }] } },
    { id: "phantom-window-02", index: 2, startSeconds: 2, endSeconds: 4, start_normalized: 0.5, end_normalized: 1, parameter_banks: { qwen: [], gemma_text: [] } },
  ],
};

describe("Phantom Timeline Stage view projection", () => {
  it("projects direct V3 data into window-scoped Brief and separate text-bank results", () => {
    expect(projectPhantomTimelineStageView(timeline)).toMatchObject({
      durationSeconds: 4,
      brief: "Entered Brief",
      windows: [
        { id: "phantom-window-01", brief: "Entered Brief", retrievalQuery: "Entered Brief\n\nwindow 1", qwen: [{ technical_name: "tempo", current_value: 120 }], gemmaText: [{ technical_name: "room_size", current_value: "large" }] },
        { id: "phantom-window-02", brief: "Entered Brief", qwen: [], gemmaText: [] },
      ],
    });
  });

  it("also opens the same timeline from the JSON automation-export artifact", () => {
    expect(projectPhantomTimelineStageView({ schema: "automation_export_file_v1", format: "json", content: JSON.stringify(timeline) })?.windows).toHaveLength(2);
  });

  it("expands V2-style registry pairs from a size-limited Phantom V3 timeline", () => {
    const compact = {
      ...timeline,
      registries: { qwen: ["tempo"], gemma_text: ["room_size"] },
      windows: [
        { id: "phantom-window-01", index: 1, startSeconds: 0, endSeconds: 2, start_normalized: 0, end_normalized: 0.5, brief: "Window one", parameter_banks: { qwen: [[0, 120]], gemma_text: [[0, "large"]] } },
        { id: "phantom-window-02", index: 2, startSeconds: 2, endSeconds: 4, start_normalized: 0.5, end_normalized: 1, parameter_banks: { qwen: [], gemma_text: [] } },
      ],
    };
    expect(projectPhantomTimelineStageView(compact)?.windows[0]).toMatchObject({ qwen: [{ technical_name: "tempo", current_value: 120 }], gemmaText: [{ technical_name: "room_size", current_value: "large" }] });
  });

  it("rejects regular audio timelines and malformed fragment ranges", () => {
    expect(projectPhantomTimelineStageView({ ...timeline, schema: "FLOWMUSIC_PRIORITY_TIMELINE_V3", source: { type: "audio" } })).toBeNull();
    expect(projectPhantomTimelineStageView({ ...timeline, windows: [{ ...timeline.windows[0], endSeconds: 9 }] })).toBeNull();
  });
});
