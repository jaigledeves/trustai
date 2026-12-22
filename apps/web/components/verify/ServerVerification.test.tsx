import { render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { server } from "../../test/msw/server";
import { ServerVerification } from "./ServerVerification";

vi.mock("./UploadVerdictPanel", () => ({
  UploadVerdictPanel: () => <div>UPLOAD_VERDICT_PANEL</div>,
}));

function stubMode(mode: "full" | "private") {
  server.use(
    http.get("http://localhost:3000/public/verify/rec-1", () => HttpResponse.json({ verdict: "VALID", mode })),
  );
}

describe("ServerVerification (ADR-017)", () => {
  it("offers to upload the file of a full record", async () => {
    stubMode("full");
    render(await ServerVerification({ id: "rec-1" }));
    expect(screen.getByText("UPLOAD_VERDICT_PANEL")).toBeInTheDocument();
  });

  it("never offers to upload the file of a private record", async () => {
    stubMode("private");
    const { container } = render(await ServerVerification({ id: "rec-1" }));
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when the record cannot be read: the card above reports it", async () => {
    server.use(
      http.get("http://localhost:3000/public/verify/rec-1", () => HttpResponse.json({}, { status: 500 })),
    );
    const { container } = render(await ServerVerification({ id: "rec-1" }));
    expect(container).toBeEmptyDOMElement();
  });
});
