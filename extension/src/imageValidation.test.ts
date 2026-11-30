import { describe, expect, it } from "vitest";

import { validateImageValue } from "./imageValidation";

describe("validateImageValue", () => {
  it("accepts a valid PNG data URI", () => {
    expect(validateImageValue(
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==",
    )).not.toBeNull();
  });

  it("rejects SVG and malformed data URIs", () => {
    expect(validateImageValue("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(validateImageValue("data:image/png;base64,%%%")).toBeNull();
  });

  it("accepts only public HTTP image URLs", () => {
    expect(validateImageValue("https://example.com/image.png")).toBe(
      "https://example.com/image.png",
    );
    expect(validateImageValue("javascript:alert(1)")).toBeNull();
  });

  it("rejects PNG bytes declared as JPEG", () => {
    expect(validateImageValue(
      "data:image/jpeg;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==",
    )).toBeNull();
  });
});
