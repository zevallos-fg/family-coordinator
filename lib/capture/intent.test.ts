import { describe, expect, it } from "vitest";
import { captureIntent } from "./intent";

describe("captureIntent", () => {
  it("a shared link goes to the queue, without trailing punctuation", () => {
    expect(captureIntent("look at this https://www.instagram.com/reel/abc/?igsh=1.")).toEqual({
      kind: "link",
      source_url: "https://www.instagram.com/reel/abc/?igsh=1",
    });
  });
  it("a real question goes to the queue; a short reminder stays a note", () => {
    expect(captureIntent("What time does the Aventura library story hour start?").kind).toBe("question");
    expect(captureIntent("milk?").kind).toBe("note");
    expect(captureIntent("Buy diapers size 4").kind).toBe("note");
  });
});
