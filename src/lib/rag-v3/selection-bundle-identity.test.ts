import { describe, expect, it } from "vitest";
import { selectionBundleCandidateIdentityMatches, selectionBundleDatasetIdentityMatches } from "./composite-index";

describe("value-selection bundle dataset identity", () => {
  it("keeps the frozen dataset version distinct from the retrieval source revision", () => {
    expect(selectionBundleDatasetIdentityMatches({
      bundleDatasetVersion: "cg-v1-6c36cee81a61",
      activeDatasetVersion: "cg-v1-6c36cee81a61",
      retrievalDatasetVersion: "source-revision-sha256",
      retrievalSourceRevision: "source-revision-sha256",
    })).toBe(true);
  });

  it("rejects a bundle that does not match the active dataset pointer", () => {
    expect(selectionBundleDatasetIdentityMatches({
      bundleDatasetVersion: "cg-v1-old",
      activeDatasetVersion: "cg-v1-current",
      retrievalDatasetVersion: "source-revision-sha256",
      retrievalSourceRevision: "source-revision-sha256",
    })).toBe(false);
  });

  it("rejects a retrieval index whose dataset marker does not match its source revision", () => {
    expect(selectionBundleDatasetIdentityMatches({
      bundleDatasetVersion: "cg-v1-current",
      activeDatasetVersion: "cg-v1-current",
      retrievalDatasetVersion: "cg-v1-current",
      retrievalSourceRevision: "source-revision-sha256",
    })).toBe(false);
  });
});

describe("value-selection bundle candidate identity", () => {
  it("accepts a stable active-corpus path when all manifests agree on the candidate ID", () => {
    expect(selectionBundleCandidateIdentityMatches({
      bundleId: "candidate-123",
      bundleCandidateId: "candidate-123",
      pointerCandidateId: "candidate-123",
      pointerBundleId: "candidate-123",
      retrievalBundleId: "candidate-123",
      rangeBundleId: "candidate-123",
      typedBundleId: "candidate-123",
    })).toBe(true);
  });

  it("allows Qwen bundles without a candidate ID in bundle-manifest or latest pointer", () => {
    expect(selectionBundleCandidateIdentityMatches({
      bundleId: "candidate-123",
      retrievalBundleId: "candidate-123",
      rangeBundleId: "candidate-123",
      typedBundleId: "candidate-123",
    })).toBe(true);
  });

  it("rejects candidate IDs that disagree across active metadata and artifacts", () => {
    expect(selectionBundleCandidateIdentityMatches({
      bundleId: "candidate-123",
      bundleCandidateId: "candidate-123",
      pointerCandidateId: "candidate-456",
      retrievalBundleId: "candidate-123",
      rangeBundleId: "candidate-123",
      typedBundleId: "candidate-123",
    })).toBe(false);
  });

  it("rejects missing primary artifact identities", () => {
    expect(selectionBundleCandidateIdentityMatches({
      bundleId: "candidate-123",
      retrievalBundleId: "candidate-123",
      rangeBundleId: "candidate-123",
      typedBundleId: null,
    })).toBe(false);
  });
});
