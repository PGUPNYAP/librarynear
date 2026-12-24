import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { newOutreachToken, OPT_OUT_WORDS, toIndianMobile, validMetaSignature, WRONG_NUMBER_WORDS } from "../src/lib/whatsapp";

describe("toIndianMobile", () => {
  it("keeps mobile numbers in any common format", () => {
    expect(toIndianMobile("070113 80826")).toBe("+917011380826");
    expect(toIndianMobile("+91 98765 43210")).toBe("+919876543210");
    expect(toIndianMobile("919876543210")).toBe("+919876543210");
    expect(toIndianMobile("00919876543210")).toBe("+919876543210");
    expect(toIndianMobile("9876543210")).toBe("+919876543210");
  });
  it("drops landlines and junk", () => {
    expect(toIndianMobile("011 2686 3759")).toBeNull();
    expect(toIndianMobile("044 4203 8296")).toBeNull();
    expect(toIndianMobile("12345")).toBeNull();
    expect(toIndianMobile(null)).toBeNull();
  });
});

describe("validMetaSignature", () => {
  const body = '{"entry":[]}';
  const sign = (secret: string) => `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
  it("accepts Meta's signature and rejects others", () => {
    expect(validMetaSignature(body, sign("s3cret"), "s3cret")).toBe(true);
    expect(validMetaSignature(body, sign("other"), "s3cret")).toBe(false);
    expect(validMetaSignature(body, null, "s3cret")).toBe(false);
    expect(validMetaSignature(body, "sha256=abc", "s3cret")).toBe(false);
  });
});

describe("owner replies", () => {
  it("tokens survive the lowercase redirect", () => {
    const token = newOutreachToken();
    expect(token).toMatch(/^[a-f0-9]{40}$/);
    expect(token).toBe(token.toLowerCase());
  });
  it("understands stop and wrong-number replies", () => {
    expect(OPT_OUT_WORDS.test("STOP")).toBe(true);
    expect(OPT_OUT_WORDS.test("Stop messages")).toBe(true);
    expect(OPT_OUT_WORDS.test("band karo")).toBe(true);
    expect(OPT_OUT_WORDS.test("1200 per month")).toBe(false);
    expect(WRONG_NUMBER_WORDS.test("Not my library")).toBe(true);
    expect(WRONG_NUMBER_WORDS.test("galat number hai")).toBe(true);
  });
});
